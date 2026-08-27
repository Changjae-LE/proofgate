[![ProofGate](https://github.com/Changjae-LE/proofgate/actions/workflows/proofgate.yml/badge.svg)](https://github.com/Changjae-LE/proofgate/actions/workflows/proofgate.yml)

# ProofGate

A privacy-preserving CI/CD security gate on Midnight. A security scan
(Gitleaks) runs against a repository while the number of secrets found
remains private. A Compact circuit enforces the policy secretsFound == 0.

The CI workflow evaluates this policy locally to PASS or BLOCK a build,
while an optional live flow generates a real zero-knowledge proof and
submits it to Midnight Preprod without revealing the secret count.

## Two separate flows

ProofGate has **two distinct, separately-invoked paths**. They share the
same scanner and the same contract, but they are not the same thing, and
one does not imply the other:

### 1. CI gate — what actually runs on every PR/push

```mermaid
flowchart LR
    A["Source code (PR / push)"] --> B["Gitleaks scan"]
    B --> C["secretsFound count<br/>(PRIVATE, local only)"]
    C --> D["Compact witness"]
    D --> E["checkPolicy circuit<br/>executed locally<br/>assert secretsFound == 0"]
    E -->|assert holds| F["PASS<br/>job exits 0"]
    E -->|assert fails| G["BLOCK<br/>job exits 1, CI fails"]
```

This is `.github/workflows/proofgate.yml`, running `scripts/check-policy.ts`.
It executes the compiled circuit **locally** via `@midnight-ntwrk/compact-runtime`
— no proof server, no deployed contract, no transaction, no network at all.
This is intentional, not a shortcut taken carelessly: if the `assert` fails
locally, no valid ZK proof could ever be generated for that input either, so
the local result is decision-equivalent to a real proof for gating purposes.

**The current GitHub Actions workflow does not submit a Preprod transaction
and does not invoke the live proof flow below.** A passing CI gate is the
signal a real deployment pipeline would gate a `deploy` step on — wiring
that up is a natural next step, not something this repo does today.

### 2. Optional live ZK proof demo — real proof, real transaction

```mermaid
flowchart LR
    A2["fixtures/clean or fixtures/leaky"] --> B2["Gitleaks scan"]
    B2 --> C2["secretsFound count<br/>(PRIVATE, local only)"]
    C2 --> D2["Compact witness"]
    D2 --> E2["Deployed ProofGate contract"]
    E2 --> F2["Proof server<br/>real ZK proof"]
    F2 --> G2["Midnight transaction"]
    G2 --> H2[("Midnight ledger")]
    H2 --> I2["policyPassed = true<br/>(PUBLIC)"]
```

This is `scripts/check-policy-live.ts`, run manually (`npm run
proofgate:check:live`) against an already-deployed contract — local devnet
or Preprod. It reconnects to the real contract, requests a real proof from
the real proof server, and (on PASS) submits a real transaction, then reads
`policyPassed` back from public chain state to confirm it. This is a
demonstration of the full pipeline, deliberately kept separate from CI
because it's slower and network-dependent.

## Privacy model — exactly what's private, exactly what's public

| | Private (never leaves the local machine / never on-chain) | Public (on-chain / in CI logs) |
|---|---|---|
| The count | `secretsFound` — the number of Gitleaks findings | — |
| The findings | File paths, matched secret values, rule IDs | — |
| The Gitleaks JSON report | Written to a gitignored temp path, deleted immediately after use | — |
| The circuit's private input | Read locally by the `secretsFound` witness | — |
| The policy result | — | `policyPassed: boolean` (the only ledger field) |
| The gate outcome | — | CI job exit code (0 or 1); the live demo's transaction success/failure |
| Chain metadata | — | contract address, transaction ID, block height |

Mechanically: `assert(secretsFound() == 0, ...)` is a ZK constraint, not a
disclosure — it doesn't require Compact's `disclose()`, and it doesn't
appear in the public transcript. This was verified directly (not assumed):
compiling a variant that *does* write the witness value to the ledger is
rejected by the compiler's disclosure checker, proving the checker is
active; the clean compile of the real circuit is a real signal. A local
run's raw `publicTranscript` was inspected byte-for-byte and contains only
the boolean write — never the count. The one inherent, expected leak: a
*passing* proof publicly demonstrates `secretsFound == 0` occurred (one
bit) — that's the entire point of the gate, not a defect.

## Demo

```bash
npm run demo            # CI-gate only: clean -> PASS, leaky -> BLOCK. Fast, no network.
npm run demo -- --live  # also runs the real proof demo against Preprod (needs a funded wallet)
```

`scripts/demo.ts` is pure orchestration — it narrates and shells out to
`scripts/check-policy.ts` / `scripts/check-policy-live.ts`, which are
already the only things that ever touch the scan result. It never prints
the finding count, finding contents, wallet state, or mnemonic.

## Live Preprod demo evidence

From a real, already-completed run (kept here as public demo evidence —
none of this is sensitive: contract addresses and transaction IDs are
public by design):

| | Value |
|---|---|
| Network | Preprod |
| Contract address | `b9179102c13dfc210cec72f0e10764550079d1b2a213433a2ae94e2ba8a76ba9` |
| Successful PASS transaction ID | `002a059811c4a78effdc190f5415c4582f6e9a584c4418000c8afbdd2763fc641b` |
| Public `policyPassed` after that transaction | `true` |

## Fixtures

- `fixtures/clean/` — no secrets. Expected: `secretsFound == 0` → PASS.
- `fixtures/leaky/` — contains a single synthetic marker matched only by a
  project-local Gitleaks rule (`.gitleaks.toml`), not shaped like any real
  vendor credential (no AWS/GCP/GitHub/SSH-key format). Expected: BLOCK.

## Quick start

Requirements: Node 22, Docker (with Compose v2), the Compact compiler
(pinned to 0.31.1 for this project — see below), and `gitleaks` on `PATH`.

```bash
npm install
npm run setup          # start local devnet, compile, deploy
npm run demo           # clean -> PASS, leaky -> BLOCK (CI-gate check)
npm run test:e2e       # smoke + read-back check against the deployed contract
```

## Contract

`contracts/proof-gate.compact` — small by design:

```compact
witness secretsFound(): Uint<16>;
export ledger policyPassed: Boolean;
export circuit checkPolicy(): [] {
    assert(secretsFound() == 0, "policy failed: secrets found");
    policyPassed = true;
}
```

## Available scripts

| Script | Description |
|---|---|
| `npm run setup` | One-shot: start devnet, compile, deploy. |
| `npm run compile` | Compile the Compact contract. |
| `npm run deploy` | Deploy the compiled contract. |
| `npm run cli` | Interactive CLI: run a real policy check, read `policyPassed`, check balance. |
| `npm run demo` | Narrated CI-gate demo (clean -> PASS, leaky -> BLOCK). Add `-- --live` for the real proof demo. |
| `npm run proofgate:check` | The CI gate itself — local circuit execution, no network. What GitHub Actions runs. |
| `npm run proofgate:check:live` | Real proof + real transaction against an already-deployed contract. |
| `npm run check-balance` | Print the active wallet's NIGHT and DUST balances. |
| `npm run test:e2e` | Smoke + read-back check against the deployed contract. |
| `npm run clean` | Remove `contracts/managed/`, `.midnight-state.json`, and wallet/state caches. |
| `npm run proof-server:start` / `:stop` | Compose lifecycle for just the proof-server service. |

## Networks

Supports `undeployed` (local devnet, genesis-seed wallet, default),
`preview`, and `preprod` (public testnets, mnemonic-based wallets stored in
`.midnight-state.json`, gitignored). The active network is sticky — set
with `--network <name>` or `npm run network <name>`.

```sh
npm run deploy -- --network preprod
npm run proofgate:check:live -- --network preprod --source fixtures/clean
```

Public-network wallets fund via faucet (see the faucet URL printed on
first use); `MIDNIGHT_FAUCET_TIMEOUT_MS` overrides the poll budget.
`npm run network undeployed` switches back to local devnet at any time.

## Compact compiler version

This project is pinned to compiler **0.31.1** (`pragma language_version >=
0.23;`), matching the `@midnight-ntwrk/compact-runtime` version (0.16.0)
declared in `package.json`. To install/select it:

```bash
compact update 0.31.1
```

## Project structure

```
proofgate-practice/
├── contracts/
│   └── proof-gate.compact         # the policy contract
├── fixtures/
│   ├── clean/                     # 0 findings -> PASS
│   └── leaky/                     # synthetic marker -> BLOCK
├── scripts/
│   ├── check-policy.ts            # CI gate: local circuit execution
│   ├── check-policy-live.ts       # real proof + real transaction
│   ├── demo.ts                    # narrates the two flows above
│   └── e2e-check.ts               # smoke + read-back
├── src/
│   ├── network.ts                 # network selection + state file management
│   ├── wallet.ts                  # wallet construction + sync-state cache
│   ├── scanner.ts                 # Gitleaks wrapper — returns a count, nothing else
│   ├── witnesses.ts                # secretsFound witness + private-state shape
│   ├── setup.ts / deploy.ts / cli.ts / check-balance.ts
├── .github/workflows/proofgate.yml # CI gate — see "Two separate flows" above
├── .gitleaks.toml                  # default rules + one synthetic-marker rule
├── docker-compose.yml               # node + indexer + proof-server (local devnet)
└── package.json
```
