# AGENTS.md — ProofPay Engineering Guide

## Project Structure
- `contracts/proofpay_escrow/`: Soroban smart contract (`soroban-sdk = "30.0.0"`, `wasm32v1-none`) with atomic `__constructor`, `T/V/D/R` timeout exits (`claim_timeout_refund`), round- and commit-bound `record_verdict`, on-chain PR/commit deduplication, SAC token whitelist, native WebAuthn P-256 Passkey verification (`secp256r1_verify`), and `rotate_passkey`.
- `apps/api/`: Express + TypeScript + Zod backend (`@proofpay/api`) bound to `127.0.0.1` by default, strict GitHub PR/Issue inspector with Link pagination and pre-chain repo matching, unified verifier (`LIVE LLM` or `DETERMINISTIC DEMO` with `NEEDS_REVIEW` hold), atomic per-contract report persistence, cursor-based event indexer, and per-account serialized Fee-Bump sponsor.
- `apps/web/`: React 18 + Vite + Tailwind CSS UI (`@proofpay/web`) with single-row header, On-Chain Proof drawer, Split Criteria + PR Diff Workbench, GitHub Issue import, URL routing (`?bounty=<id>`, `?view=ledger`), My Ledger view, live transaction progress toast, and zero-`localStorage` WebAuthn / in-memory non-extractable Demo P-256 Passkey signing.
- `scripts/`: Atomic Testnet deploy (`deploy-testnet.mjs`), pure-SDK TTL extension (`extend-ttl.mjs`), Stellar Registry publisher (`publish-registry.mjs`), and live Testnet E2E suite (`verify-e2e.mjs`).
- `deployments/testnet.json`: Public on-chain deployment, TTL, Stellar Registry, and E2E manifest (public keys ONLY; never store secrets here).

## Commands
- Rust contract tests (23 tests): `cargo test --workspace` (or `npm run test:contracts`)
- Build release WASM: `stellar contract build` (or `npm run build:contracts`)
- Backend regression tests (20 tests): `npm test`
- Typecheck & build TS/React: `npm run build`
- Deploy to Stellar Testnet + extend TTL: `npm run deploy:testnet`
- Extend instance + WASM TTL: `npm run extend:ttl`
- Publish to Stellar Testnet Registry: `npm run publish:registry`
- Run live Testnet E2E suite: `npm run demo:e2e`
- Run full local stack (API `127.0.0.1:8788` + Web `localhost:5174`): `npm run dev`

## Critical Invariants & Security Rules
- Never commit `.env`, `.stellar-local/keys.json`, or `apps/api/data/` (all gitignored). Never pass Stellar secret keys on CLI argv.
- Do not change the on-chain Passkey dispute challenge wire domain prefix (`PROOFPAY:DISPUTE:V2:`) or stored report JSON bytes for deployed contracts — live SHA-256 verification and on-chain Passkey assertions depend on byte-exact compatibility.
- Canonical JSON hashing (`canonicalJson` in `apps/api/src/verifier.ts`) MUST filter out `undefined` object keys and reject non-finite numbers / `undefined` array items so report SHA-256 hashes remain byte-for-byte identical across atomic disk persistence and server restarts.
- Cross-repo PRs MUST be hard-rejected pre-chain (`422`) and also fail inside the verifier if called directly. Missing/pending CI, truncated diffs, custom zero-key PRs, or Live LLM errors (HTTP 503/timeout/bad JSON/fabricated `evidenceId`) MUST hold in `NEEDS_REVIEW` and NEVER auto-pass.
- `dispute_bounty` verifies the canonical Passkey challenge (network + contract + bounty + round + nonce + reportHash + deadline + reasonHash) via native `secp256r1_verify` (64-byte low-S `r || s`, UP `0x01`, `"type":"webauthn.get"`, unique `"challenge"`). Private keys must NEVER be written to `localStorage`, and cancelled WebAuthn prompts must NEVER silently fall back to server signing.
- Any demo/fallback component (`Deterministic Demo`, `DEMO PRESET`, `DEMO SIGNER`, `unverified` Registry channel, self-issued Testnet `USDC` SAC, `Demo P-256 (RAM)`) MUST remain explicitly labeled in API payloads, UI components, and README.
