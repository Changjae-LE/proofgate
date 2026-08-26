# Clean fixture

A harmless directory with no secrets in it, used to exercise ProofGate's
PASS path: scanning this directory should produce 0 Gitleaks findings, so
`secretsFound == 0` and `checkPolicy` should succeed.

This file intentionally contains no credentials, tokens, or keys of any kind.
