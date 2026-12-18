# ProofPay — AI-Verified Bounty Escrow on Stellar

**Built for Stellar Hacks: Full Orbit (Protocol 30 · Soroban SDK 30.0.0)**

> **Demo Video (50s):** [Watch the live 4-role Stellar Testnet walkthrough on X →](https://x.com/yerick785/status/2133886069188006298)

ProofPay is an open-source bounty escrow built on Stellar Protocol 30 that lets maintainers lock `XLM` or `USDC` against an immutable SHA-256 hash of acceptance criteria imported from any open public GitHub Issue. When a contributor submits a real public GitHub Pull Request, ProofPay verifies repository identity, evaluates each criterion against fixed-SHA code diff lines and GitHub Actions CI status, and anchors the verification report's SHA-256 hash on-chain. Passing submissions open a challenge window where maintainers can pause payout with a sponsored, gasless P-256 Passkey signature (`env.crypto().secp256r1_verify`); otherwise anyone can trigger payout automatically, and explicit timeout exits guarantee funds can never be stuck.

---

## Live Stellar Testnet Deployment

| Resource | Value |
|---|---|
| **Network** | Stellar Testnet (Protocol 30 · `Test SDF Network ; September 2015`) |
| **Contract ID** | [`CB3KEROZOX75BC3OW5TGPST26JTI7NGYR63KMUH6VNZO2UCDOJWLAACV`](https://stellar.expert/explorer/testnet/contract/CB3KEROZOX75BC3OW5TGPST26JTI7NGYR63KMUH6VNZO2UCDOJWLAACV) |
| **WASM SHA-256** | `d3ef63bf4b72b4c4163c21dc4c00f5add0a52ac547dfeff6593ad264e7d1c9af` (26,133 bytes, `wasm32v1-none`) |
| **Storage TTL** | Instance & WASM live until **Ledger `#6,847,526`** (~31 days from ledger `#6,312,527`) |
| **Escrow Assets** | [XLM Native SAC](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) · [Self-Issued Testnet USDC SAC](https://stellar.expert/explorer/testnet/contract/CDUKPZJK5JRKGH7C4ACX6XW5YOURSLXTPAGAN7WG4VN6KPKED57RDXI5) |

Full deployment metadata and StellarExpert transaction hashes: [`deployments/testnet.json`](./deployments/testnet.json).

---

## How to run

Requires **Node.js `>= 22.12.0`** (tested on `v24.23.0`). Rust `1.100.1` (`wasm32v1-none`) and Stellar CLI `30.0.1` are only needed to rebuild the contract.

```bash
npm install && npm run dev   # API http://127.0.0.1:8788 · Web http://localhost:5174
```

Out of the box, `npm run dev` connects directly to the live Testnet contract above in read-only mode. To enable full write actions with fresh Friendbot-funded Testnet accounts using Node.js alone (reusing the already-uploaded Testnet WASM — no Rust or Stellar CLI required), run `npm run deploy:testnet` first.

Optional verification commands:

```bash
npm test                     # 20 offline API, verifier, GitHub, SHA-256 & ledger tests
cargo test --workspace       # 23 Soroban Rust unit tests
npm run build                # Typecheck & build @proofpay/api + @proofpay/web
npm run demo:e2e             # Full live Stellar Testnet E2E suite (requires local Testnet keys)
```

---

## Honest Scope

- **Live LLM vs. Zero-Key Fallback**: Setting `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `MODEL_NAME` in `.env` enables Live LLM evaluation of real public GitHub PR diffs and CI checks; any upstream error, malformed JSON, or ungrounded evidence citation holds safely in `NEEDS_REVIEW` and never auto-passes. Without an LLM API key, arbitrary public PRs hold safely in `NEEDS_REVIEW`.
- **Testnet Assets**: `XLM` uses Stellar Testnet's native SAC, while `USDC` uses a self-issued Testnet Classic Asset wrapped as a SAC so multi-asset escrow settlement works without external faucets.
- **Local Testnet Signers & Browser Passkeys**: The header role switcher (`Alice`, `Bob`, `Carol`) signs with local Testnet keys stored in gitignored `.stellar-local/keys.json` behind `127.0.0.1` loopback binding. Browser Passkey disputes support both hardware **Real WebAuthn** (fails cleanly on cancel with no fallback) and opt-in non-extractable in-memory **Demo P-256 (RAM)** keys (never written to `localStorage`); both produce real secp256r1 signatures verified on-chain by Soroban.

---

## Product Walkthrough

### 1. Bounties Home — Live Testnet Escrow Board
Single-row header with live engine status (`Testnet · Live LLM`), role switcher (`Maintainer · Alice`, `Contributor · Bob`, `Arbiter · Carol`), live Testnet summary strip, dismissible quick-start guide with `Import GitHub Issue`, status filters, inline search, and real GitHub bounty cards with settlement indicators.
![Bounties Home](./docs/screenshots/01-bounty-board.png)

### 2. Create Bounty Drawer — GitHub Issue Import & Escrowed Funding
Paste a single `GitHub Issue URL` to import an open public issue and auto-derive its target repository, configure reward (`XLM` or `USDC` SAC) and immutable SHA-256 acceptance checklist, and expand `Advanced Escrow & Passkey Settings` for `Review Window`, `Safety Timeouts`, and `Passkey Dispute Shield` (gasless Touch ID / Face ID).
![Create Bounty Drawer](./docs/screenshots/02-create-bounty-drawer.png)

### 3. Split Audit Workbench — Criteria & Line-Anchored Code Diff
Clean bounty header (`Passkey Protected`, `Copy Link`), branching lifecycle stepper, unified `Criteria & AI Audit` card with plain-English summaries, and line-anchored `Code Diff` viewer with live GitHub Actions CI status — clicking any criterion expands its reasoning inline and highlights the cited diff line.
![Split Workbench Code Diff](./docs/screenshots/03-workbench-code-diff.png)

### 4. Split Audit Workbench — On-Chain Proof & Events
Switch to `On-Chain Proof & Events` to recompute canonical report SHA-256 against Soroban Testnet storage (`MATCH VERIFIED`) alongside human-readable contract events and clickable StellarExpert TX links.
![Split Workbench On-Chain Proof and Events](./docs/screenshots/04-workbench-onchain-proof.png)

### 5. My Ledger — Unified Per-Asset SAC Accounting & Audit Log
Clean unified escrow ledger with one-click `Refresh`, strictly separated `XLM` and `USDC` SAC balance cards, settlement positions table with StellarExpert TX links, and a collapsible on-chain audit log.
![My Ledger](./docs/screenshots/05-my-ledger.png)

### 6. Live Stellar Transaction Progress Toast & Guided Next-Step Flow
Collapsible 3-stage live transaction toast (`Signing → Confirming → Confirmed on Ledger #N`, auto-compacting after 6s) with elapsed timer, StellarExpert link, and one-click role handoff for the next workflow step.
![Live Transaction Progress Toast and Guided Flow](./docs/screenshots/06-tx-progress-and-guided-flow.png)

---

## License
Released under the [MIT License](./LICENSE).
