/**
 * Witness implementation for the ProofGate contract.
 *
 * secretsFound is the private input: the number of secrets a security scan
 * (e.g. Gitleaks) found. It lives only in local private state and is never
 * passed as a transaction argument or written to the ledger — the contract
 * only ever learns whether it equals zero, via the checkPolicy circuit's
 * assert.
 */
import type { WitnessContext } from '@midnight-ntwrk/compact-runtime';
import type { Ledger } from '../contracts/managed/proof-gate/contract/index.js';

export type ProofGatePrivateState = {
  readonly secretsFound: bigint;
};

export const createProofGatePrivateState = (secretsFound: bigint): ProofGatePrivateState => ({
  secretsFound,
});

export const witnesses = {
  secretsFound: ({
    privateState,
  }: WitnessContext<Ledger, ProofGatePrivateState>): [ProofGatePrivateState, bigint] => [
    privateState,
    privateState.secretsFound,
  ],
};
