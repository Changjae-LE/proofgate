/**
 * Minimal Gitleaks wrapper for ProofGate.
 *
 * Runs Gitleaks against a target directory, counts the findings, and
 * returns only that count. The JSON report (which contains the actual
 * secret values Gitleaks matched) is written to a gitignored temp path,
 * read once to compute the count, and deleted immediately after — its
 * contents are never logged, returned, or passed anywhere else, and the
 * count is the only thing that ever becomes ProofGate's secretsFound
 * private input.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TMP_DIR = path.resolve(process.cwd(), '.gitleaks-tmp');

// Project-local rule config: inherits Gitleaks' full default ruleset
// (`useDefault = true`) and adds one extra rule for a ProofGate-specific
// synthetic test marker used by fixtures/leaky/. Real scans are unaffected
// beyond gaining that one additional, harmless rule.
const GITLEAKS_CONFIG_PATH = path.resolve(__dirname, '..', '.gitleaks.toml');

interface ScanResult {
  /** Number of findings. This is the only value that leaves this module. */
  count: number;
}

/**
 * Scans `targetDir` with Gitleaks and returns the number of findings.
 * Never returns or logs the findings themselves.
 */
export async function scanForSecrets(targetDir: string): Promise<ScanResult> {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const reportPath = path.join(TMP_DIR, `report-${process.pid}-${Date.now()}.json`);

  try {
    const args = [
      'detect',
      '--source', targetDir,
      '--no-git',
      '--report-format', 'json',
      '--report-path', reportPath,
      // Gitleaks findings are an expected outcome, not a wrapper failure —
      // force exit 0 so we always determine pass/fail from the count below,
      // not from gitleaks' own "leaks found" exit code.
      '--exit-code', '0',
    ];
    if (fs.existsSync(GITLEAKS_CONFIG_PATH)) {
      args.push('--config', GITLEAKS_CONFIG_PATH);
    }

    const result = spawnSync('gitleaks', args, { stdio: ['ignore', 'ignore', 'pipe'] });

    if (result.error) {
      throw new Error(
        `Failed to run gitleaks (is it installed and on PATH?): ${result.error.message}`,
      );
    }
    if (result.status !== 0) {
      const stderr = result.stderr?.toString().trim();
      throw new Error(`gitleaks exited with status ${result.status}${stderr ? `: ${stderr}` : ''}`);
    }

    if (!fs.existsSync(reportPath)) {
      // No findings: gitleaks does not write a report file at all in this case.
      return { count: 0 };
    }

    const raw = fs.readFileSync(reportPath, 'utf-8');
    const parsed: unknown = raw.trim() ? JSON.parse(raw) : [];
    const count = Array.isArray(parsed) ? parsed.length : 0;
    return { count };
  } finally {
    // Always remove the report — it contains real secret values and must
    // not linger on disk once we have the count.
    fs.rmSync(reportPath, { force: true });
  }
}
