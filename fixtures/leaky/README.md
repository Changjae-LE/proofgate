# Leaky fixture

Used to exercise ProofGate's BLOCK path. `synthetic-marker.txt` contains a
single ProofGate-specific marker string
(`PROOFGATE_SYNTHETIC_TEST_MARKER_...`) — not a real credential, and not
shaped like any real vendor credential format (AWS, GCP, GitHub, SSH/PEM
keys, etc.), so it cannot trigger GitHub push protection or any other
vendor secret scanner.

It is detected only because of the project-local custom rule in
`.gitleaks.toml` (which also keeps Gitleaks' full default ruleset active
for real scans via `useDefault = true`). Scanning this directory should
produce ≥1 Gitleaks finding, so `secretsFound > 0` and `checkPolicy` should
fail (assert rejects the proof).
