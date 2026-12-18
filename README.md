# ProofPay — AI-Verified Bounty Escrow on Stellar

**Built for Stellar Hacks: Full Orbit (Protocol 30 · Soroban SDK 30.0.0)**

ProofPay is an open-source bounty escrow built on Stellar Protocol 30 that lets maintainers lock `XLM` or `USDC` against an immutable SHA-256 hash of acceptance criteria. When a contributor submits a GitHub Pull Request, ProofPay checks that it targets the right repository, evaluates each criterion against fixed-SHA code diff lines and CI status, and anchors the verification report's SHA-256 hash on-chain. Passing submissions open a challenge window where maintainers can pause payout with a sponsored, gasless P-256 Passkey signature (`env.crypto().secp256r1_verify`); otherwise anyone can trigger payout automatically, and explicit timeout exits guarantee funds can never be stuck.

---

## Live Stellar Testnet Deployment

| Resource | Value |
|---|---|
| **Network** | Stellar Testnet (Protocol 30 · `Test SDF Network ; September 2015`) |
| **Contract ID** | [`CBIDSSPR2AWORSQ6V6EWWPMNWTTKFMGTCI222V2H5UK4TJFWYKCW4IAI`](https://stellar.expert/explorer/testnet/contract/CBIDSSPR2AWORSQ6V6EWWPMNWTTKFMGTCI222V2H5UK4TJFWYKCW4IAI) |
| **WASM SHA-256** | `d3ef63bf4b72b4c4163c21dc4c00f5add0a52ac547dfeff6593ad264e7d1c9af` (26,133 bytes, `wasm32v1-none`) |
| **Storage TTL** | Instance & WASM live until **Ledger `#6,814,310`** (~31 days from deploy) |
| **Stellar Registry** | `unverified/proofpay_escrow` on [`CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S`](https://stellar.expert/explorer/testnet/contract/CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S) |
| **Escrow Assets** | [XLM Native SAC](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) · [Self-Issued Testnet USDC SAC](https://stellar.expert/explorer/testnet/contract/CDUKPZJK5JRKGH7C4ACX6XW5YOURSLXTPAGAN7WG4VN6KPKED57RDXI5) |

All verified StellarExpert Testnet transaction hashes (WASM upload, atomic `__constructor` deploy, TTL extension, Registry publish, Passkey dispute, arbiter release, permissionless release, and timeout refund) are recorded in [`deployments/testnet.json`](./deployments/testnet.json).

---

## How to run

Requires **Node.js `>= 22.12.0`** (Rust `1.100.1` + Stellar CLI `30.0.1` are only needed to rebuild the contract).

```bash
npm install && npm run dev   # API http://127.0.0.1:8788 · Web http://localhost:5174
```

Out of the box, `npm run dev` connects directly to the live Testnet contract above in read-only mode (auto-seeded from `deployments/testnet-seed.json` so all bounties, diffs, AI reports, events, and `Verify On-Chain SHA-256` work immediately). Run `npm run deploy:testnet` first (Node.js only — reuses the live Testnet WASM) to generate fresh Friendbot-funded accounts for full write actions.

```bash
npm test                     # 20 API, verifier, GitHub & SHA-256 tests
cargo test --workspace       # 23 Soroban Rust contract unit tests
npm run build                # Typecheck & build @proofpay/api + @proofpay/web
npm run demo:e2e             # Live Stellar Testnet E2E suite (requires local keys)
```

---

## Honest Scope

- **Deterministic Demo vs. Live LLM**: With zero API keys, ProofPay runs a deterministic verifier for the Passkey/Indexer/EURC templates and holds arbitrary public PRs safely in `NEEDS_REVIEW`. Setting `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `MODEL_NAME` in `.env` enables Live LLM auditing; upstream errors, invalid JSON, or ungrounded evidence citations always hold in `NEEDS_REVIEW` and never auto-pass.
- **Testnet Assets & Registry**: `XLM` uses Stellar Testnet's native SAC; `USDC` uses a self-issued Testnet Classic Asset SAC for faucet-free multi-asset settlement. Registry publication uses the permissionless `unverified` Testnet namespace (not an SDF audit endorsement).
- **Local Demo Signers & Browser Passkeys**: The header role switcher (`Alice`, `Bob`, `Carol`) signs with gitignored local Testnet keys (`.stellar-local/keys.json`) on `127.0.0.1`. Browser Passkey disputes support hardware **Real WebAuthn** (no fallback on cancel) and opt-in non-extractable in-memory **Demo P-256 (RAM)** keys (never stored in `localStorage`), both verified on-chain via Soroban `secp256r1_verify`.

---

## Product Walkthrough

### 1. Bounties Home — Live Summary, Onboarding & Next-Step Cards
Single-row header with role-colored signer switcher, live Testnet metrics strip, dismissible 3-step guide (`Try Guided Demo`), status filters, search, and per-card next-step badges.
![Bounties Home](./docs/screenshots/01-bounty-board.png)

### 2. Create Bounty Drawer — GitHub Issue Import & Escrowed Funding
Import any open public GitHub Issue or choose a demo preset, lock `XLM` or `USDC` SAC rewards against immutable SHA-256 criteria, and configure timeout windows (`T/V/D/R`) and Passkey binding.
![Create Bounty Drawer](./docs/screenshots/02-create-bounty-drawer.png)

### 3. Split Audit Workbench — Criteria & Line-Anchored Code Diff
Branching lifecycle stepper, interactive `Criteria & AI Audit` card with round selector (`Round 2` / `Round 1`), and 2-row diff viewer with CI status — clicking any criterion highlights its cited diff line.
![Split Workbench Code Diff](./docs/screenshots/03-workbench-code-diff.png)

### 4. Split Audit Workbench — On-Chain Proof & Events
Recompute canonical report SHA-256 against Soroban Testnet storage (`MATCH VERIFIED`) alongside decoded contract events and clickable StellarExpert transaction links.
![Split Workbench On-Chain Proof and Events](./docs/screenshots/04-workbench-onchain-proof.png)

### 5. My Ledger — Role-Synced Per-Asset Accounting & Audit Log
Syncs to the active role (`Posted by Alice`, `Submitted by Bob`, `All Activity`) with separate `XLM` and `USDC` locked/paid/received/refunded totals and a collapsible event log.
![My Ledger](./docs/screenshots/05-my-ledger.png)

### 6. Live Stellar Transaction Toast & Guided Role Handoff
Collapsible 3-stage transaction toast (`Signing → Confirming → Confirmed on Ledger #N`) with elapsed timer, StellarExpert link, and 1-click role handoff for the next step.
![Live Transaction Progress Toast and Guided Flow](./docs/screenshots/06-tx-progress-and-guided-flow.png)

---

## License
Released under the [MIT License](./LICENSE).
