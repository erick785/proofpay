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
| **Storage TTL** | Instance & WASM live until **Ledger `#6,814,310`** (~31 days from ledger `#6,279,310`) |
| **Stellar Registry** | `unverified/proofpay_escrow` on [`CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S`](https://stellar.expert/explorer/testnet/contract/CDBL7MNO7UI5OAAIC67UIWKQ4P3S6RVQSFCQXUHUW6TOFCXSYRPNHY4S) |
| **XLM SAC** | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) (Testnet Native SAC) |
| **USDC SAC** | [`CDUKPZJK5JRKGH7C4ACX6XW5YOURSLXTPAGAN7WG4VN6KPKED57RDXI5`](https://stellar.expert/explorer/testnet/contract/CDUKPZJK5JRKGH7C4ACX6XW5YOURSLXTPAGAN7WG4VN6KPKED57RDXI5) (Self-Issued Testnet SAC) |

### Verified On-Chain Transactions (StellarExpert Testnet)

| Step | Ledger | Transaction Hash |
|---|---:|---|
| WASM Upload | 6279280 | [`b92582dc79…7024e12`](https://stellar.expert/explorer/testnet/tx/b92582dc79ace7b8b71796c15588c1cf3bcd6da8d140d943cedda54da7024e12) |
| Atomic `__constructor` Deploy | 6279281 | [`7b648c27a0…7d6d5a9`](https://stellar.expert/explorer/testnet/tx/7b648c27a0fe588fb0371c6c24ac4bb1c6b7e3e09290cbae998fac3d97d6d5a9) |
| TTL Extension (`extendFootprintTtl` → `#6,814,310`) | 6279310 | [`8d5356f945…4c3cc4b4`](https://stellar.expert/explorer/testnet/tx/8d5356f9453002f6e5c96eb966f2c47fd02f9badd139ec651d89f7944c3cc4b4) |
| Registry `publish_hash` (`unverified/proofpay_escrow`) | 6279312 | [`1fc6e6617c…61ed3da`](https://stellar.expert/explorer/testnet/tx/1fc6e6617cb7c97a015a92a839028eab15cc0823fb7e93729ac36d84361ed3da) |
| Registry `register_contract` | 6279313 | [`643b5414de…d24610b`](https://stellar.expert/explorer/testnet/tx/643b5414de61d32518451f8d57e5bd057db5bce0639bdc89cd9cd8e76d24610b) |
| Bounty #1 Create (`50 XLM`, `soroban-escrow-sdk#42`) | 6279457 | [`9e3d61f790…b74850`](https://stellar.expert/explorer/testnet/tx/9e3d61f79047669193140f552f1df82e51001a06fd300355832b38e90db74850) |
| Bounty #1 Round 1 Prompt-Injection PR Rejected (`VerifiedFailed`) | 6279460 | [`da5a9aeab2…8ed508`](https://stellar.expert/explorer/testnet/tx/da5a9aeab2ebd67d564f531e59aaad8a9d8c5a30d48d7e02ace6068dcb8ed508) |
| Bounty #1 Round 2 Matching Passkey PR Passed (`100/100`) | 6279463 | [`434c04dc24…745d1a`](https://stellar.expert/explorer/testnet/tx/434c04dc240aa1f041e0e1391035eb8fd6bfe353cb13fe974c8b14f916745d1a) |
| Bounty #1 Gasless Passkey Dispute (`secp256r1_verify`) | 6279466 | [`478b215df5…220c48`](https://stellar.expert/explorer/testnet/tx/478b215df5ca780c2b137f5c59919252f50e1155abd5a61e0723dbe99b220c48) |
| Bounty #1 Arbiter Release (`+50.00 XLM` → Bob) | 6279467 | [`49dc7e02e1…84bcbd`](https://stellar.expert/explorer/testnet/tx/49dc7e02e11079ccf45d7f59bb2ca5c82cf1e628de26254e0f9c48e1d084bcbd) |
| Bounty #2 Create (`25 USDC`, `soroban-indexer#19`) | 6279469 | [`b5e91ba8a8…05fd67`](https://stellar.expert/explorer/testnet/tx/b5e91ba8a84302923fd44228c161ae8cbb678df6443dd647cc93e78d1105fd67) |
| Bounty #2 Round 1 Same-Repo Lazy PR Rejected (`VerifiedFailed`) | 6279472 | [`682cc52ae5…f4f24d`](https://stellar.expert/explorer/testnet/tx/682cc52ae558ba509a43bead6a18912ab5b25944188576d556975cedbcf4f24d) |
| Bounty #2 Round 2 Matching Indexer PR Passed (`100/100`) | 6279475 | [`a4230e8a95…f8e217`](https://stellar.expert/explorer/testnet/tx/a4230e8a9514c56146a957aab588011407d8236ce756fe0cad5dbc2204f8e217) |
| Bounty #2 Permissionless `finalize_release` (`+25.00 USDC` → Bob) | 6279480 | [`fd7994cf37…a1f276`](https://stellar.expert/explorer/testnet/tx/fd7994cf3737f4fe15baf9393066add895d8a1290b7579809b61feb2cda1f276) |
| Bounty #3 Permissionless `claim_timeout_refund` (`+50.00 XLM` → Alice) | 6295795 | [`941785f538…11a0c`](https://stellar.expert/explorer/testnet/tx/941785f538970a7d7e3eda956483d04afeea75e9213fe50d4d0f87eff6d11a0c) |

Full deployment metadata: [`deployments/testnet.json`](./deployments/testnet.json).

---

## How to run

Requires **Node.js `>= 22.12.0`** (tested on `v24.23.0`). Rust `1.100.1` (`wasm32v1-none`) and Stellar CLI `30.0.1` are only needed to rebuild or redeploy the contract.

```bash
npm install
npm run dev               # API on http://127.0.0.1:8788, Web on http://localhost:5174
```

Out of the box, `npm run dev` connects directly to the live Testnet deployment above in read-only mode (auto-seeded from `deployments/testnet-seed.json` so all 4 bounties, code diffs, AI reports, events, and `Verify On-Chain SHA-256` work immediately). To enable full write actions with fresh Friendbot-funded Testnet accounts using Node.js alone (reusing the already-uploaded Testnet WASM — no Rust or Stellar CLI required), run `npm run deploy:testnet` first.

Optional verification commands:

```bash
npm test                  # 20 offline API, verifier, GitHub, SHA-256 & ledger tests
cargo test --workspace    # 23 Soroban Rust unit tests
npm run build             # Typecheck & build @proofpay/api + @proofpay/web
npm run demo:e2e          # Full live Stellar Testnet E2E suite (requires local Testnet keys)
```

---

## Honest Scope

- **Deterministic Demo vs. Live LLM Verifier**: With zero API keys, ProofPay runs a deterministic demo verifier scoped to the Passkey SDK and Indexer demo templates while holding arbitrary public PRs safely in `NEEDS_REVIEW`. Setting `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `MODEL_NAME` in `.env` enables Live LLM evaluation; any upstream error, malformed JSON, or ungrounded evidence citation holds in `NEEDS_REVIEW` and never auto-passes.
- **Testnet Assets & Registry**: `XLM` uses Stellar Testnet's native SAC, while `USDC` uses a self-issued Testnet Classic Asset wrapped as a SAC so multi-asset escrow settlement works without external faucets. The contract is published in the permissionless `unverified` Stellar Testnet Registry namespace (public publication channel, not an SDF security audit endorsement).
- **Local Demo Signers & Browser Passkeys**: The navbar role switcher (`Alice`, `Bob`, `Carol`) signs with local Testnet keys stored in gitignored `.stellar-local/keys.json` behind `127.0.0.1` loopback binding. Browser Passkey disputes support both hardware **Real WebAuthn** (fails cleanly on cancel with no fallback) and opt-in non-extractable in-memory **Demo P-256 (RAM)** keys (never written to `localStorage`); both produce real secp256r1 signatures verified on-chain by Soroban.

---

## Product Walkthrough

### 1. Bounties Home — Summary Strip, 3-Step Onboarding & Next-Step Cards
Single-row header with role-colored demo signer switcher (`Maintainer · Alice`, `Contributor · Bob`, `Arbiter · Carol`), live Testnet summary strip, dismissible 3-step onboarding bar with `Try Guided Demo`, status filters, inline search, and bounty cards showing a live `"Next: ..."` / settlement indicator on every card.
![Bounties Home](./docs/screenshots/01-bounty-board.png)

### 2. Create Bounty Drawer — GitHub Issue Import & Escrowed Funding
Import any open public GitHub Issue or choose a demo preset, set reward (`XLM` or `USDC` SAC) and immutable SHA-256 acceptance criteria, and expand `Advanced Escrow & Passkey Settings` for repo binding, timeout windows (`T/V/D/R`), and Passkey configuration.
![Create Bounty Drawer](./docs/screenshots/02-create-bounty-drawer.png)

### 3. Split Audit Workbench — Criteria & Slim 2-Row Line-Anchored Code Diff
Truthful branching lifecycle stepper (`Arbiter Resolved` / `Paid Out`), unified `Criteria & AI Audit` card with round selector (`Round 2` / `Round 1`), and slim 2-row diff viewer with compact `3/3 CI Passed` badge — clicking any criterion expands its reasoning inline and highlights the cited code line (`lib.rs:211`).
![Split Workbench Code Diff](./docs/screenshots/03-workbench-code-diff.png)

### 4. Split Audit Workbench — On-Chain Proof & Events
Switch to `On-Chain Proof & Events` to recompute canonical report SHA-256 against Soroban Testnet storage (`MATCH VERIFIED`) alongside human-readable contract events and clickable StellarExpert TX links.
![Split Workbench On-Chain Proof and Events](./docs/screenshots/04-workbench-onchain-proof.png)

### 5. My Ledger — Role-Synced Per-Asset SAC Accounting & Audit Log
Automatically syncs to the active navbar role (`Posted by Alice`, `Submitted by Bob`, or `All Activity`) with manual override tabs, strictly separated `XLM` and `USDC` balances (including live refunded escrow accounting), and a compact audit log showing the 5 latest events with a `Show all N events` toggle.
![My Ledger](./docs/screenshots/05-my-ledger.png)

### 6. Live Stellar Transaction Progress Toast & Guided Next-Step Flow
Collapsible 3-stage live transaction toast (`Signing → Confirming → Confirmed on Ledger #N`, auto-compacting after 6s) with elapsed timer, StellarExpert link, truthful `Awaiting PR` stepper, and one-click guided role handoff for the next workflow step.
![Live Transaction Progress Toast and Guided Flow](./docs/screenshots/06-tx-progress-and-guided-flow.png)

---

## License
Released under the [MIT License](./LICENSE).
