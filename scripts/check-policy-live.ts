/**
 * Non-interactive ProofGate policy check against a REAL deployed contract.
 *
 * Unlike scripts/check-policy.ts (v3, local circuit execution only), this
 * reconnects to an already-deployed ProofGate contract on the local devnet
 * and calls checkPolicy() for real: a real ZK proof is requested from the
 * proof server, a real transaction is balanced and submitted, and the
 * result is read back from the indexer's public contract state.
 *
 * Reuses, unchanged: src/network.ts (resolveNetwork, getDeployment),
 * src/wallet.ts (createWallet, persistWalletState), src/witnesses.ts
 * (witnesses, createProofGatePrivateState), src/scanner.ts (scanForSecrets).
 * The provider wiring below mirrors src/deploy.ts / src/cli.ts exactly.
 *
 * Never logs the finding count or any finding content — only a generic
 * "policy passed" / "policy failed" message, matching v2/v3.
 *
 * Exit codes: 0 = policy passed, 1 = policy failed (BLOCK), 2 = setup error
 * (not deployed, contract not compiled, scanner tooling failure).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';

import { findDeployedContract } from '@midnight-ntwrk/midnight-js-contracts';
import { httpClientProofProvider } from '@midnight-ntwrk/midnight-js-http-client-proof-provider';
import { indexerPublicDataProvider } from '@midnight-ntwrk/midnight-js-indexer-public-data-provider';
import { levelPrivateStateProvider } from '@midnight-ntwrk/midnight-js-level-private-state-provider';
import { NodeZkConfigProvider } from '@midnight-ntwrk/midnight-js-node-zk-config-provider';
import { CompiledContract } from '@midnight-ntwrk/midnight-js-protocol/compact-js';

import { resolveNetwork, getOrCreateWallet, getDeployment } from '../src/network';
import { createWallet, persistWalletState, type WalletContext } from '../src/wallet';
import { witnesses, createProofGatePrivateState } from '../src/witnesses';
import { scanForSecrets } from '../src/scanner';

// @ts-expect-error Required for wallet sync
globalThis.WebSocket = WebSocket;

const PRIVATE_STATE_ID = 'proofGatePrivateState';

function parseSource(argv: string[]): string {
  const idx = argv.findIndex((a) => a === '--source' || a === '-s');
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return '.';
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function createProviders(walletCtx: WalletContext, networkConfig: ReturnType<typeof resolveNetwork>['config'], zkConfigPath: string) {
  const privateStatePassword = process.env.PRIVATE_STATE_PASSWORD?.trim() || 'Local-Devnet-Development-Placeholder-1';

  const walletProvider = {
    getCoinPublicKey: () => walletCtx.shieldedSecretKeys.coinPublicKey,
    getEncryptionPublicKey: () => walletCtx.shieldedSecretKeys.encryptionPublicKey,
    async balanceTx(tx: any, ttl?: Date) {
      const recipe = await walletCtx.wallet.balanceUnboundTransaction(
        tx,
        { shieldedSecretKeys: walletCtx.shieldedSecretKeys, dustSecretKey: walletCtx.dustSecretKey },
        { ttl: ttl ?? new Date(Date.now() + 30 * 60 * 1000) },
      );
      return walletCtx.wallet.finalizeRecipe(recipe);
    },
    submitTx: (tx: any) => walletCtx.wallet.submitTransaction(tx) as any,
  };

  const zkConfigProvider = new NodeZkConfigProvider(zkConfigPath);
  const accountId = walletCtx.unshieldedKeystore.getBech32Address().toString();

  return {
    privateStateProvider: levelPrivateStateProvider({
      privateStateStoreName: 'proof-gate-state',
      accountId,
      privateStoragePasswordProvider: () => privateStatePassword,
    }),
    publicDataProvider: indexerPublicDataProvider(networkConfig.indexer, networkConfig.indexerWS),
    zkConfigProvider,
    proofProvider: httpClientProofProvider(networkConfig.proofServer, zkConfigProvider),
    walletProvider,
    midnightProvider: walletProvider,
  };
}

async function main() {
  const source = parseSource(process.argv.slice(2));
  const { network, config: networkConfig } = resolveNetwork();

  const deployment = getDeployment(network);
  if (!deployment) {
    console.error(`No deployment on file for network ${network}. Run \`npm run deploy\` first.`);
    process.exit(2);
  }

  const zkConfigPath = path.resolve(__dirname, '..', 'contracts', 'managed', 'proof-gate');
  const contractPath = path.join(zkConfigPath, 'contract', 'index.js');
  if (!fs.existsSync(contractPath)) {
    console.error('Contract not compiled. Run: npm run compile');
    process.exit(2);
  }
  const ProofGate = await import(pathToFileURL(contractPath).href);
  const compiledContract = CompiledContract.make('proof-gate', ProofGate.Contract).pipe(
    CompiledContract.withWitnesses(witnesses as never),
    CompiledContract.withCompiledFileAssets(zkConfigPath),
  );

  const WALLET = getOrCreateWallet(network);
  const walletCtx = await createWallet({ network, networkConfig, seed: WALLET.seed });
  await walletCtx.wallet.waitForSyncedState();
  await persistWalletState(network, walletCtx);

  const providers = await createProviders(walletCtx, networkConfig, zkConfigPath);

  const deployed: any = await findDeployedContract(providers, {
    compiledContract: compiledContract as any,
    contractAddress: deployment.address,
    privateStateId: PRIVATE_STATE_ID,
    initialPrivateState: createProofGatePrivateState(0n),
  });

  console.log('Running private security policy check...');

  let count: number;
  try {
    ({ count } = await scanForSecrets(source));
  } catch (err) {
    console.error('Security scan could not run:', err instanceof Error ? err.message : err);
    await walletCtx.wallet.stop();
    process.exit(2);
    return;
  }
  const secretsFound = BigInt(count); // never logged from here on

  providers.privateStateProvider.setContractAddress(deployment.address);
  await providers.privateStateProvider.set(PRIVATE_STATE_ID, createProofGatePrivateState(secretsFound));

  let exitCode: number;
  try {
    const tx = await deployed.callTx.checkPolicy();
    console.log('✅ Security policy passed.');
    console.log(`Transaction ID: ${tx.public.txId}`);
    console.log(`Block height: ${tx.public.blockHeight}`);
    exitCode = 0;
  } catch (err) {
    console.log('❌ Security policy failed.');
    if (process.env.PROOFGATE_DEBUG) {
      console.error('[debug]', err instanceof Error ? err.stack : err);
    }
    exitCode = 1;
  }

  // Verify from public contract state, not just "the call didn't throw".
  const contractState = await providers.publicDataProvider.queryContractState(deployment.address);
  const policyPassed = contractState ? ProofGate.ledger(contractState.data).policyPassed : null;
  console.log(`On-chain policyPassed: ${policyPassed}`);

  await walletCtx.wallet.stop();
  process.exit(exitCode);
}

main();
