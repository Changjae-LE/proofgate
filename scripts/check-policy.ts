/**
 * Non-interactive ProofGate policy check — the CI entry point.
 *
 * Reuses the existing Gitleaks scanner (src/scanner.ts) and the existing
 * ProofGate witness/private-state shape (src/witnesses.ts's
 * ProofGatePrivateState). Unlike the interactive CLI, this does not deploy
 * or touch a wallet/network at all: it runs the compiled checkPolicy
 * circuit locally via @midnight-ntwrk/compact-runtime, exactly as done
 * throughout this project's own fixture verification. That is a correct
 * substitute for a real proof here — if the assert fails locally, no valid
 * proof could ever be generated either, so the local result is
 * authoritative for pass/fail gating.
 *
 * Never logs the finding count or any finding content — only a generic
 * "policy passed" / "policy failed" message.
 *
 * Exit codes: 0 = policy passed, 1 = policy failed (BLOCK), 2 = tooling/setup error.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createConstructorContext,
  createCircuitContext,
  emptyZswapLocalState,
} from '@midnight-ntwrk/compact-runtime';
import * as ocrt from '@midnight-ntwrk/onchain-runtime-v3';
import { scanForSecrets } from '../src/scanner';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COIN_PUBLIC_KEY = '00'.repeat(32);

function parseSource(argv: string[]): string {
  const idx = argv.findIndex((a) => a === '--source' || a === '-s');
  if (idx !== -1 && argv[idx + 1]) return argv[idx + 1];
  return '.';
}

async function main() {
  const source = parseSource(process.argv.slice(2));

  const zkConfigPath = path.resolve(__dirname, '..', 'contracts', 'managed', 'proof-gate');
  const contractPath = path.join(zkConfigPath, 'contract', 'index.js');
  if (!fs.existsSync(contractPath)) {
    console.error('Contract not compiled. Run: npm run compile');
    process.exit(2);
  }

  console.log('Running private security policy check...');

  let count: number;
  try {
    ({ count } = await scanForSecrets(source));
  } catch (err) {
    // Tooling/setup failure (e.g. gitleaks missing) — never a secret value.
    console.error('Security scan could not run:', err instanceof Error ? err.message : err);
    process.exit(2);
    return;
  }
  // `count` is intentionally never logged from here on — it is used only
  // as the private input to the Compact witness below.

  const ProofGate = await import(pathToFileURL(contractPath).href);
  const CONTRACT_ADDRESS = ocrt.sampleContractAddress();
  const secretsFound = BigInt(count);
  const witnesses = {
    secretsFound: ({ privateState }: any) => [privateState, secretsFound],
  };
  const contract = new ProofGate.Contract(witnesses as any);

  const constructorContext = createConstructorContext({ secretsFound }, COIN_PUBLIC_KEY);
  const initResult = contract.initialState(constructorContext as any);
  const circuitContext = createCircuitContext(
    CONTRACT_ADDRESS,
    emptyZswapLocalState(COIN_PUBLIC_KEY),
    initResult.currentContractState,
    { secretsFound } as any,
  );

  try {
    contract.impureCircuits.checkPolicy(circuitContext as any);
    console.log('✅ Security policy passed.');
    process.exit(0);
  } catch {
    console.log('❌ Security policy failed.');
    process.exit(1);
  }
}

main();
