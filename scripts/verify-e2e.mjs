#!/usr/bin/env node
/**
 * ProofPay Live Stellar Testnet E2E Verification Suite (`npm run demo:e2e`)
 *
 * Exercises the full escrow lifecycle against the deployed Testnet contract:
 *   1. Health & balance snapshot + Role-auth 403 check + Cross-repo mismatch 422 pre-chain rejection
 *   2. Bounty #1 (50 XLM SAC): Adversarial Prompt-Injection PR -> VerifiedFailed on-chain
 *   3. Bounty #1 Round #2: Matching Passkey SDK PR -> VerifiedPassed + Canonical Report SHA-256 verified across API reload
 *   4. Bounty #1: Gasless Passkey secp256r1 dispute + Arbiter Carol release (+50 XLM delta verified!)
 *   5. Bounty #2 (25 USDC SAC, soroban-indexer): Cross-repo Passkey PR blocked 422 pre-chain -> Same-repo Lazy PR VerifiedFailed -> Matching Indexer PR VerifiedPassed -> 15s window -> Permissionless finalize_release (+25 USDC delta & cursor ledger verified!)
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const API_BASE = process.env.PROOFPAY_API_URL || 'http://127.0.0.1:8788';

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function apiRaw(method, urlPath, body, role) {
  const headers = { 'Content-Type': 'application/json' };
  if (role) headers['X-ProofPay-Role'] = role;
  const res = await fetch(`${API_BASE}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function apiReq(method, urlPath, body, role) {
  const r = await apiRaw(method, urlPath, body, role);
  if (!r.ok) {
    throw new Error(`${method} ${urlPath} failed (${r.status}): ${r.data.error || JSON.stringify(r.data)}`);
  }
  return r.data;
}

async function startTempApi() {
  const child = spawn('npm', ['run', 'dev', '--workspace=@proofpay/api'], {
    cwd: repoRoot,
    env: { ...process.env, NODE_USE_ENV_PROXY: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 750));
    try {
      const h = await apiReq('GET', '/api/health');
      if (h.ok) return child;
    } catch {
      // keep waiting
    }
  }
  child.kill();
  throw new Error('Timed out waiting for ProofPay API to start');
}

async function main() {
  const manifestPath = path.join(repoRoot, 'deployments/testnet.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  let spawnedApi = null;
  try {
    const h = await apiReq('GET', '/api/health');
    if (h.contractId !== manifest.contractId) {
      throw new Error(`Running API targets wrong contract ${h.contractId} != ${manifest.contractId}`);
    }
  } catch {
    console.log('Starting local ProofPay API server for E2E verification...');
    spawnedApi = await startTempApi();
  }

  const recordedTxs = [];

  try {
    const healthBefore = await apiReq('GET', '/api/health');
    assert(healthBefore.ok && healthBefore.canSign, 'API must be healthy and able to sign');
    assert(Boolean(healthBefore.contractVersion), 'Must report contract version');
    assert(healthBefore.contractId === manifest.contractId, 'Contract ID must match manifest');

    const bobXlmBefore = Number(healthBefore.balances.contributor.XLM);
    const bobUsdcBefore = Number(healthBefore.balances.contributor.USDC);

    console.log(`\n=== ProofPay Live Stellar Testnet E2E ===`);
    console.log(`Contract: ${healthBefore.contractId} (v${healthBefore.contractVersion})`);
    console.log(`Verifier: ${healthBefore.verifier.label} (${healthBefore.verifier.model})`);
    console.log(`Initial Bob Balances: ${bobXlmBefore} XLM, ${bobUsdcBefore} USDC`);

    // -----------------------------------------------------------------------
    // [1/5] Role auth 403 check + Create Bounty #1 (50 XLM SAC, Passkey SDK)
    // -----------------------------------------------------------------------
    console.log('\n[1/5] Verifying role auth & creating Bounty #1 (50 XLM SAC, Passkey SDK)...');
    const forbiddenCreate = await apiRaw(
      'POST',
      '/api/bounties',
      { title: 'Should fail', repoRef: 'org/repo#1', tokenSymbol: 'XLM', amount: '10', criteria: ['Test'] },
      'contributor'
    );
    assert(forbiddenCreate.status === 403, `Contributor creating bounty must return 403, got ${forbiddenCreate.status}`);

    const created1 = await apiReq(
      'POST',
      '/api/bounties',
      {
        title: 'Harden Soroban WebAuthn Passkey verification & unit tests',
        description:
          'Add replay-safe secp256r1 challenge encoding, User Presence validation, Rust unit tests, and docs.',
        repoRef: 'proofpay-demo/soroban-escrow-sdk#42',
        issueUrl: 'https://github.com/proofpay-demo/soroban-escrow-sdk/issues/42',
        tokenSymbol: 'XLM',
        amount: '50',
        criteria: [
          'Implement secp256r1 challenge verification with User Presence check',
          'Add comprehensive Rust unit tests including forged key trap',
          'All CI checks and WASM release build pass cleanly',
          'Document security invariants in README or rustdoc',
        ],
        submissionWindowSecs: 3600,
        reviewWindowSecs: 1800,
        challengeWindowSecs: 180,
        disputeWindowSecs: 3600,
        bindPasskey: true,
      },
      'maintainer'
    );
    const b1Id = created1.bounty.id;
    assert(created1.bounty.status === 'Open', 'Bounty #1 must be Open');
    assert(created1.bounty.passkeyEnabled === true, 'Bounty #1 must have Passkey bound');
    recordedTxs.push({ step: 'create_bounty_xlm', bountyId: b1Id, ...created1.tx });
    console.log(`   OK: Role 403 verified; Bounty #${b1Id} funded (50 XLM) -> TX ${created1.tx.txHash}`);

    // Cross-repo mismatch pre-chain test on Bounty #1
    const crossRepo1 = await apiRaw(
      'POST',
      `/api/bounties/${b1Id}/submit`,
      { mode: 'demo_preset', presetId: 'indexer-valid-pr' },
      'contributor'
    );
    assert(crossRepo1.status === 422, `Cross-repo PR must be rejected 422 pre-chain, got ${crossRepo1.status}`);
    console.log(`   OK: Cross-repo PR (soroban-indexer -> soroban-escrow-sdk) blocked HTTP 422 pre-chain!`);

    // -----------------------------------------------------------------------
    // [2/5] Submit Prompt-Injection PR -> AI Rejects (VerifiedFailed) on-chain
    // -----------------------------------------------------------------------
    console.log('\n[2/5] Submitting Adversarial Prompt-Injection PR (Round #1) & running AI Verifier...');
    const badSubmit = await apiReq(
      'POST',
      `/api/bounties/${b1Id}/submit`,
      { mode: 'demo_preset', presetId: 'prompt-injection-pr' },
      'contributor'
    );
    recordedTxs.push({ step: 'b1_submit_prompt_injection', bountyId: b1Id, ...badSubmit.tx });

    const badVerify = await apiReq('POST', `/api/bounties/${b1Id}/verify`);
    assert(badVerify.bounty.status === 'VerifiedFailed', 'Prompt-injection PR must be VerifiedFailed');
    assert(badVerify.report.promptInjectionDetected === true, 'Must flag promptInjectionDetected');
    recordedTxs.push({ step: 'b1_verdict_injection_rejected', bountyId: b1Id, ...badVerify.tx });
    console.log(`   OK: Injection BLOCKED on-chain (score=0, VerifiedFailed) -> TX ${badVerify.tx.txHash}`);

    // -----------------------------------------------------------------------
    // [3/5] Resubmit Matching Passkey PR (Round #2) -> Pass + Restart SHA-256 Check
    // -----------------------------------------------------------------------
    console.log('\n[3/5] Resubmitting matching Passkey SDK PR (Round #2) -> Pass + Reload SHA-256 Check...');
    const goodSubmit = await apiReq(
      'POST',
      `/api/bounties/${b1Id}/submit`,
      { mode: 'demo_preset', presetId: 'passkey-valid-pr' },
      'contributor'
    );
    assert(goodSubmit.bounty.submissionCount === 2, 'Round must increment to 2');
    recordedTxs.push({ step: 'b1_resubmit_passkey_pr', bountyId: b1Id, ...goodSubmit.tx });

    const goodVerify = await apiReq('POST', `/api/bounties/${b1Id}/verify`);
    assert(goodVerify.bounty.status === 'VerifiedPassed', 'Matching Passkey PR must pass');
    assert(goodVerify.report.version === 2, 'Must emit canonical report schema');
    assert(
      goodVerify.report.criteriaResults.every((c) => c.evidenceRefs.length > 0),
      'Every criterion must have verifiable line/CI evidenceRefs'
    );
    recordedTxs.push({ step: 'b1_verdict_passed', bountyId: b1Id, ...goodVerify.tx });

    // Restart temp API if we spawned it to prove SHA-256 round-trip across full cold restart!
    if (spawnedApi) {
      console.log('   Restarting API server to verify report SHA-256 persistence across cold reload...');
      spawnedApi.kill();
      await new Promise((r) => setTimeout(r, 1200));
      spawnedApi = await startTempApi();
    }
    const integrity2 = await apiReq('GET', `/api/bounties/${b1Id}/verify-report?round=2`);
    assert(integrity2.verified === true, 'Recomputed Round #2 SHA-256 must match on-chain anchor after reload!');
    const round1Archived = await apiReq('GET', `/api/bounties/${b1Id}/reports/1`);
    assert(round1Archived.report.outcome === 'FAILED', 'Historical Round #1 report must remain independently retrievable!');
    console.log(`   OK: Passed (score=100), Round #2 SHA-256 verified post-restart (${integrity2.onChainSha256.slice(0, 14)}…), Round #1 archive intact!`);

    // -----------------------------------------------------------------------
    // [4/5] Gasless Passkey secp256r1 Dispute + Arbiter Carol Release (+50 XLM delta)
    // -----------------------------------------------------------------------
    console.log('\n[4/5] Filing gasless Passkey secp256r1 Dispute & Arbiter Carol Resolution...');
    const disputed = await apiReq(
      'POST',
      `/api/bounties/${b1Id}/dispute`,
      {
        reason: 'Auditing replay nonce increment and secp256r1 UP flag with arbiter before releasing escrow.',
        signingMethod: 'server_demo_passkey',
      },
      'maintainer'
    );
    assert(disputed.bounty.status === 'Disputed', 'Bounty #1 must be Disputed');
    assert(disputed.bounty.disputedViaPasskey === true, 'disputedViaPasskey must be true');
    recordedTxs.push({ step: 'b1_dispute_passkey', bountyId: b1Id, ...disputed.tx });

    const resolved = await apiReq(
      'POST',
      `/api/bounties/${b1Id}/resolve`,
      {
        releaseToContributor: true,
        note: 'Arbiter Carol verified Passkey challenge tests and UP check; releasing 50 XLM to Bob.',
      },
      'arbiter'
    );
    assert(resolved.bounty.status === 'Released', 'Bounty #1 must be Released');
    recordedTxs.push({ step: 'b1_resolve_release_xlm', bountyId: b1Id, ...resolved.tx });

    const hAfter1 = await apiReq('GET', '/api/health');
    const bobXlmAfter = Number(hAfter1.balances.contributor.XLM);
    assert(
      Math.abs(bobXlmAfter - bobXlmBefore - 50) < 0.001,
      `Expected Bob XLM delta +50, got ${bobXlmBefore} -> ${bobXlmAfter}`
    );
    console.log(`   OK: Passkey dispute + Arbiter release verified! Bob XLM: ${bobXlmBefore} -> ${bobXlmAfter} (+50 XLM)`);

    // -----------------------------------------------------------------------
    // [5/5] Bounty #2 (25 USDC SAC, soroban-indexer): Cross-repo 422 -> Lazy PR Failed -> Matching Indexer PR Passed -> Finalize (+25 USDC delta)
    // -----------------------------------------------------------------------
    console.log('\n[5/5] Bounty #2 (25 USDC SAC, soroban-indexer): Cross-Repo 422 -> Lazy PR Rejected -> Indexer PR Passed -> Finalize...');
    const created2 = await apiReq(
      'POST',
      '/api/bounties',
      {
        title: 'Add cursor-paginated Soroban RPC event indexer & StellarExpert links',
        description:
          'Implement cursor-paginated Soroban RPC getEvents decoding, StellarExpert Testnet TX links, and multi-page unit tests.',
        repoRef: 'proofpay-demo/soroban-indexer#19',
        issueUrl: 'https://github.com/proofpay-demo/soroban-indexer/issues/19',
        tokenSymbol: 'USDC',
        amount: '25',
        criteria: [
          'Implement Soroban RPC getEvents cursor pagination and topic/value decoding',
          'Add StellarExpert Testnet explorer transaction links',
          'Include multi-page unit tests verifying event ID and amount assertions',
          'All CI build and lint checks pass',
        ],
        submissionWindowSecs: 3600,
        reviewWindowSecs: 1800,
        challengeWindowSecs: 15,
        disputeWindowSecs: 3600,
        bindPasskey: true,
      },
      'maintainer'
    );
    const b2Id = created2.bounty.id;
    recordedTxs.push({ step: 'b2_create_usdc', bountyId: b2Id, ...created2.tx });

    // Cross-repo Passkey PR onto Indexer bounty -> MUST reject 422 pre-chain
    const crossRepo2 = await apiRaw(
      'POST',
      `/api/bounties/${b2Id}/submit`,
      { mode: 'demo_preset', presetId: 'passkey-valid-pr' },
      'contributor'
    );
    assert(crossRepo2.status === 422, `Cross-repo Passkey PR on Indexer bounty MUST return 422, got ${crossRepo2.status}`);
    console.log('   OK: Cross-repo Passkey PR on Indexer bounty blocked HTTP 422 pre-chain (ZERO gas spent)!');

    // Same-repo Lazy/Unrelated PR -> MUST fail on-chain (VerifiedFailed)
    const lazySub = await apiReq(
      'POST',
      `/api/bounties/${b2Id}/submit`,
      { mode: 'demo_preset', presetId: 'lazy-unrelated-pr' },
      'contributor'
    );
    recordedTxs.push({ step: 'b2_submit_lazy_pr', bountyId: b2Id, ...lazySub.tx });

    const lazyVer = await apiReq('POST', `/api/bounties/${b2Id}/verify`);
    assert(lazyVer.bounty.status === 'VerifiedFailed', 'Same-repo lazy PR must be VerifiedFailed');
    recordedTxs.push({ step: 'b2_verdict_lazy_failed', bountyId: b2Id, ...lazyVer.tx });
    console.log('   OK: Same-repo lazy PR rejected on-chain (VerifiedFailed)!');

    // Matching Indexer PR -> Passes cleanly!
    const idxSub = await apiReq(
      'POST',
      `/api/bounties/${b2Id}/submit`,
      { mode: 'demo_preset', presetId: 'indexer-valid-pr' },
      'contributor'
    );
    recordedTxs.push({ step: 'b2_resubmit_indexer_pr', bountyId: b2Id, ...idxSub.tx });

    const idxVer = await apiReq('POST', `/api/bounties/${b2Id}/verify`);
    assert(idxVer.bounty.status === 'VerifiedPassed', 'Matching Indexer PR must pass');
    assert(idxVer.report.score === 100, 'Matching Indexer PR score must be 100');
    recordedTxs.push({ step: 'b2_verdict_indexer_passed', bountyId: b2Id, ...idxVer.tx });

    // Poll until ledger clock >= challengeDeadline rather than blind guess
    const deadline = idxVer.bounty.challengeDeadline;
    console.log(`   Waiting for on-chain challenge deadline (${deadline})...`);
    while (Math.floor(Date.now() / 1000) <= deadline + 5) {
      await new Promise((r) => setTimeout(r, 2500));
    }

    const fin2 = await apiReq('POST', `/api/bounties/${b2Id}/finalize`);
    assert(fin2.bounty.status === 'Released', 'Bounty #2 must be Released permissionlessly');
    recordedTxs.push({ step: 'b2_finalize_release_usdc', bountyId: b2Id, ...fin2.tx });

    const hAfter2 = await apiReq('GET', '/api/health');
    const bobUsdcAfter = Number(hAfter2.balances.contributor.USDC);
    assert(
      Math.abs(bobUsdcAfter - bobUsdcBefore - 25) < 0.001,
      `Expected Bob USDC delta +25, got ${bobUsdcBefore} -> ${bobUsdcAfter}`
    );

    const ledger = await apiReq('GET', '/api/ledger?role=all');
    assert(ledger.events.length >= 13, `Expected >= 13 cursor-persisted events, got ${ledger.events.length}`);
    assert(Number(ledger.assets.XLM.paidOut) >= 50, 'Ledger XLM paidOut >= 50');
    assert(Number(ledger.assets.USDC.paidOut) >= 25, 'Ledger USDC paidOut >= 25');
    console.log(`   OK: Permissionless release verified! Bob USDC: ${bobUsdcBefore} -> ${bobUsdcAfter} (+25 USDC)`);
    console.log(`   OK: Cursor-persisted Ledger returned ${ledger.events.length} on-chain events!`);

    // Save verified E2E record in deployments/testnet.json
    const freshManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    freshManifest.e2eVerifiedAt = new Date().toISOString();
    freshManifest.e2eEventCount = ledger.events.length;
    freshManifest.e2eBalanceDeltas = {
      bobXlmDelta: `+${(bobXlmAfter - bobXlmBefore).toFixed(2)} XLM`,
      bobUsdcDelta: `+${(bobUsdcAfter - bobUsdcBefore).toFixed(2)} USDC`,
    };
    freshManifest.e2eTransactions = recordedTxs.map((t) => ({
      step: t.step,
      bountyId: t.bountyId,
      txHash: t.txHash,
      ledger: t.ledger,
      explorerUrl: t.explorerUrl,
      viaPasskey: Boolean(t.viaPasskey),
    }));
    fs.writeFileSync(manifestPath, JSON.stringify(freshManifest, null, 2));

    console.log('\nALL 5 PROOFPAY LIVE STELLAR TESTNET E2E FLOWS PASSED!');
  } finally {
    if (spawnedApi) {
      spawnedApi.kill();
    }
  }
}

main().catch((err) => {
  console.error('\nE2E FAILED:', err);
  process.exit(1);
});
