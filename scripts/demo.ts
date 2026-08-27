/**
 * ProofGate demo runner.
 *
 * Thin orchestration only — no policy/scan/proof logic lives here. It just
 * narrates and shells out to the existing, already count-safe entry points:
 *
 *   - scripts/check-policy.ts       (CI gate: local circuit execution)
 *   - scripts/check-policy-live.ts  (optional: real proof + real transaction)
 *
 * Default (no flags): runs the CI-gate check against both fixtures —
 * fixtures/clean (expect PASS) and fixtures/leaky (expect BLOCK). Fast, no
 * network, exactly what GitHub Actions runs on every PR/push.
 *
 * With --live: additionally runs the real end-to-end proof flow against an
 * already-deployed contract (defaults to --network preprod) for both
 * fixtures. This requires a funded wallet and a running proof server, and
 * is NOT part of the GitHub Actions workflow — it's a separate, on-demand
 * demonstration of the real ZK proof + real transaction path.
 *
 * Never prints the Gitleaks finding count, finding contents, wallet state,
 * or mnemonic — it only ever surfaces what the underlying scripts already
 * surface (generic PASS/BLOCK messages, transaction IDs, on-chain booleans).
 */
import { spawnSync } from 'node:child_process';

function run(label: string, cmd: string, args: string[]): number {
  console.log(`\n─── ${label} ───────────────────────────────────────────────`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: false });
  return r.status ?? 1;
}

function main() {
  const argv = process.argv.slice(2);
  const live = argv.includes('--live');
  const networkIdx = argv.findIndex((a) => a === '--network');
  const network = networkIdx !== -1 && argv[networkIdx + 1] ? argv[networkIdx + 1] : 'preprod';

  console.log('ProofGate demo');
  console.log('==============');
  console.log('Step 1/2 — CI gate (local circuit execution, no network, matches GitHub Actions):');

  const cleanCi = run(
    '1/2 CI gate: clean repository -> expect PASS',
    'npx',
    ['tsx', 'scripts/check-policy.ts', '--source', 'fixtures/clean'],
  );
  const leakyCi = run(
    '2/2 CI gate: synthetic leak -> expect BLOCK',
    'npx',
    ['tsx', 'scripts/check-policy.ts', '--source', 'fixtures/leaky'],
  );

  if (!live) {
    console.log('\n(Skipping the live proof demo — pass --live to also run it against a deployed contract.)');
  } else {
    console.log(`\nStep 2/2 — optional live ZK proof demo (network: ${network}, real proof server, real transaction):`);
    run(
      `1/2 live: clean repository -> expect PASS on ${network}`,
      'npx',
      ['tsx', 'scripts/check-policy-live.ts', '--network', network, '--source', 'fixtures/clean'],
    );
    run(
      `2/2 live: synthetic leak -> expect BLOCK on ${network}`,
      'npx',
      ['tsx', 'scripts/check-policy-live.ts', '--network', network, '--source', 'fixtures/leaky'],
    );
  }

  console.log('\nDone.');
  // Demo exit code reflects the CI-gate cases only (clean=PASS expected 0,
  // leaky=BLOCK expected 1) — a non-zero exit here means the *demo itself*
  // misbehaved, not that the policy correctly blocked something.
  process.exit(cleanCi === 0 && leakyCi === 1 ? 0 : 1);
}

main();
