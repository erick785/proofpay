import crypto from 'node:crypto';
import cors from 'cors';
import express from 'express';
import { z } from 'zod';
import {
  ALLOWED_ORIGINS,
  HOST,
  LIVE_LLM_MISCONFIGURED,
  MAX_DEMO_BOUNTY_AMOUNT,
  MODEL_NAME,
  PORT,
  VERIFIER_ENGINE,
} from './config.js';
import {
  DEMO_PR_PRESETS,
  extractTargetRepo,
  importGitHubIssue,
  inspectPullRequest,
} from './github.js';
import {
  LocalStore,
  SigningMethodLabel,
  StoredBountyMeta,
} from './store.js';
import {
  OnChainBounty,
  StellarEscrowClient,
  computeDedupKeys,
  formatErrorMessage,
  formatStroops,
  parseToStroops,
} from './stellar.js';
import { hashReportCanonical, runAiVerification } from './verifier.js';

export const app = express();

// Strict local CORS (loopback origins only by default; non-browser CLI/curl has no Origin header)
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) {
        cb(null, true);
      } else {
        cb(new Error(`CORS blocked for origin ${origin}`));
      }
    },
  })
);
app.use(express.json({ limit: '1mb' }));

// Simple per-IP in-memory rate limiter for mutating requests (demo budget guardrail)
const writeBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimitWrites(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (req.method === 'GET' || req.method === 'OPTIONS') return next();
  const key = req.ip || '127.0.0.1';
  const now = Date.now();
  const bucket = writeBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    writeBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  if (bucket.count >= 60) {
    return res.status(429).json({ error: 'Rate limit exceeded for local demo writes. Retry in 60s.' });
  }
  bucket.count += 1;
  return next();
}
app.use(rateLimitWrites);

// Enforce explicit role authorization header on mutating routes
function requireRole(allowed: Array<'maintainer' | 'contributor' | 'arbiter'>) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const roleHeader = String(req.header('x-proofpay-role') || '').toLowerCase();
    if (!roleHeader) {
      return res.status(403).json({
        error: `Missing X-ProofPay-Role header. Required role: ${allowed.join(' or ')}.`,
      });
    }
    if (!allowed.includes(roleHeader as 'maintainer' | 'contributor' | 'arbiter')) {
      return res.status(403).json({
        error: `Forbidden for role "${roleHeader}". This action requires: ${allowed.join(' or ')}.`,
      });
    }
    return next();
  };
}

const stellar = new StellarEscrowClient();
const store = new LocalStore(stellar.manifest?.contractId || 'undeployed');

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function syncEventsSafe(maxPages: number) {
  try {
    return await stellar.syncContractEvents(store, maxPages);
  } catch (err) {
    const cached = store.getEventState();
    return {
      events: cached.events,
      lastSyncedLedger: cached.lastSyncedLedger,
      lastSyncedAt: cached.lastSyncedAt,
      retentionGapDetected: true,
      warning: formatErrorMessage(err),
    };
  }
}

async function checkClaimedDemoPresets(): Promise<Record<string, boolean>> {
  const keysToCheck = ['eurc-valid-pr', 'passkey-valid-pr', 'indexer-valid-pr'] as const;
  const result: Record<string, boolean> = {};
  await Promise.all(
    keysToCheck.map(async (presetId) => {
      const preset = DEMO_PR_PRESETS[presetId];
      if (!preset) return;
      try {
        const { prDedupBuf, commitDedupBuf } = computeDedupKeys(
          preset.baseRepo,
          preset.prNumber,
          preset.commitSha
        );
        result[presetId] = await stellar.isDedupClaimed(prDedupBuf, commitDedupBuf);
      } catch {
        // best-effort read only
      }
    })
  );
  return result;
}

function sha256Buf(text: string): Buffer {
  return crypto.createHash('sha256').update(text, 'utf8').digest();
}

function mergeBounty(chain: OnChainBounty, meta?: StoredBountyMeta) {
  const isSubmittedPending = chain.status === 'Submitted';
  const activeRoundArchive = meta?.rounds?.[String(chain.submissionCount)];

  return {
    id: chain.id,
    title: meta?.title || `Bounty #${chain.id} — ${chain.repoRef}`,
    description: meta?.description || 'On-chain escrowed bounty managed by ProofPay on Stellar Testnet.',
    repoRef: chain.repoRef,
    repoId: meta?.repoId,
    issueUrl: meta?.issueUrl || `https://github.com/${chain.repoRef.replace('#', '/issues/')}`,
    importedFromGitHub: Boolean(meta?.importedFromGitHub),
    tokenSymbol: chain.tokenSymbol,
    tokenAddress: chain.tokenAddress,
    amountDisplay: chain.amountDisplay,
    amountStroops: chain.amountStroops,
    status: chain.status,
    needsReviewReason: isSubmittedPending ? meta?.needsReviewReason : undefined,
    maintainer: chain.maintainer,
    contributor: chain.contributor,
    arbiter: chain.arbiter,
    criteria: meta?.criteria || [],
    criteriaMissingLocal: !meta?.criteria || meta.criteria.length === 0,
    criteriaHashHex: chain.criteriaHashHex,
    submissionDeadline: chain.submissionDeadline,
    reviewDeadline: chain.reviewDeadline,
    challengeWindowSecs: chain.challengeWindowSecs,
    challengeDeadline: chain.challengeDeadline,
    disputeWindowSecs: chain.disputeWindowSecs,
    disputeDeadline: chain.disputeDeadline,
    prRef: chain.prRef,
    commitSha: chain.commitSha,
    submissionCount: chain.submissionCount,
    verdictScore: isSubmittedPending ? 0 : chain.verdictScore,
    reportSha256Hex: isSubmittedPending ? null : chain.reportSha256Hex,
    reportRef: isSubmittedPending ? '' : chain.reportRef,
    passkeyEnabled: chain.passkeyEnabled,
    passkeyPubKeyHex: chain.passkeyPubKeyHex,
    passkeyFingerprint:
      meta?.passkeyFingerprint ||
      (chain.passkeyPubKeyHex
        ? crypto
            .createHash('sha256')
            .update(Buffer.from(chain.passkeyPubKeyHex, 'hex'))
            .digest('hex')
            .slice(0, 16)
        : undefined),
    passkeySource: meta?.passkeySource || (chain.passkeyEnabled ? 'server_demo_passkey' : undefined),
    passkeyNonce: chain.passkeyNonce,
    disputeReason: meta?.disputeReason,
    disputeReasonHashHex: chain.disputeReasonHashHex,
    disputedViaPasskey: chain.disputedViaPasskey,
    disputeSigningMethod: meta?.disputeSigningMethod,
    resolutionNote: meta?.resolutionNote,
    resolutionHashHex: chain.resolutionHashHex,
    // On resubmission (`Submitted`), only expose current round's PR/report (never leak stale round ticks!)
    latestPr: activeRoundArchive?.pr || meta?.latestPr,
    latestReport: isSubmittedPending
      ? activeRoundArchive?.report?.outcome === 'NEEDS_REVIEW'
        ? activeRoundArchive.report
        : undefined
      : activeRoundArchive?.report || meta?.latestReport,
    roundsSummary: Object.values(meta?.rounds || {})
      .sort((a, b) => b.round - a.round)
      .map((r) => ({
        round: r.round,
        prUrl: r.pr.prUrl,
        commitSha: r.pr.commitSha,
        outcome: r.report?.outcome || 'PENDING',
        score: r.report?.score ?? null,
        reportSha256Hex: r.reportSha256Hex || null,
        submittedAt: r.submittedAt,
        verifiedAt: r.verifiedAt,
      })),
    txHistory: meta?.txHistory || [],
    createdAt: chain.createdAt,
    verifiedAt: chain.verifiedAt,
    settledAt: chain.settledAt,
  };
}

async function listMergedBounties() {
  if (!stellar.manifest) return [];
  const count = await stellar.getBountyCount();
  const ids = Array.from({ length: count }, (_, i) => count - i);
  const items = await Promise.all(
    ids.map(async (id) => {
      const chain = await stellar.getBounty(id);
      if (!chain) return null;
      return mergeBounty(chain, store.get(id));
    })
  );
  return items.filter((x): x is NonNullable<typeof x> => x !== null);
}

// ---------------------------------------------------------------------------
// Health, Config & Presets
// ---------------------------------------------------------------------------

app.get('/api/health', async (_req, res) => {
  try {
    let balances: Record<string, { XLM: string | null; USDC: string | null }> = {};
    let latestLedger: number | null = null;
    let chainTimeSecs = Math.floor(Date.now() / 1000);
    let rpcReachable = true;

    if (stellar.manifest) {
      try {
        const [bal, ledgerMeta] = await Promise.all([
          stellar.getBalances(),
          stellar.getLatestLedgerMeta(),
        ]);
        balances = bal;
        latestLedger = ledgerMeta.sequence;
        chainTimeSecs = ledgerMeta.closeTime;
      } catch {
        rpcReachable = false;
      }
    }

    res.json({
      ok: true,
      contractVersion: stellar.manifest?.contractVersion || '1.0.0',
      network: stellar.manifest?.network || 'testnet',
      rpcUrl: stellar.manifest?.rpcUrl || null,
      rpcReachable,
      latestLedger,
      chainTimeSecs,
      canSign: stellar.canSign,
      contractId: stellar.manifest?.contractId || null,
      contractExplorerUrl: stellar.manifest?.contractExplorerUrl || null,
      wasmSha256: stellar.manifest?.wasmSha256 || null,
      ttl: stellar.manifest?.ttl || null,
      stellarRegistry: stellar.manifest?.stellarRegistry || null,
      tokens: stellar.manifest?.tokens || null,
      accounts: stellar.manifest?.accounts || null,
      balances,
      verifier: {
        mode: VERIFIER_ENGINE,
        label: VERIFIER_ENGINE === 'live_llm' ? 'LIVE LLM' : 'DETERMINISTIC DEMO',
        model: VERIFIER_ENGINE === 'live_llm' ? MODEL_NAME : 'proofpay-deterministic-v2',
        misconfigured: LIVE_LLM_MISCONFIGURED,
        honestDisclosure:
          VERIFIER_ENGINE === 'live_llm'
            ? `Live OpenAI-compatible LLM (${MODEL_NAME}) with fixed-SHA line evidence verification; falls back to NEEDS_REVIEW (never auto-pass) on any upstream error.`
            : 'Zero-key Deterministic Verifier (template-scoped to Passkey & Indexer demos; unknown public PRs hold in NEEDS_REVIEW). All Stellar Testnet escrows, SAC transfers, Passkey secp256r1 proofs, and SHA-256 report anchors run live on-chain.',
      },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: formatErrorMessage(err) });
  }
});

app.get('/api/presets', (_req, res) => {
  res.json({
    presets: Object.values(DEMO_PR_PRESETS).map((p) => ({
      presetId: p.presetId,
      baseRepo: p.baseRepo,
      title: p.title,
      prUrl: p.prUrl,
      author: p.author,
      ciState: p.ciState,
      ciPassing: p.ciPassing,
      additions: p.additions,
      deletions: p.deletions,
      changedFilesTotal: p.changedFilesTotal,
      summary:
        p.presetId === 'eurc-valid-pr'
          ? 'Valid EURC Whitelist PR (proofpay-demo/soroban-escrow-sdk): SAC token whitelist + 7-decimal stroop bounds + multi-asset conservation tests + README docs + green CI.'
          : p.presetId === 'passkey-valid-pr'
            ? 'Valid Passkey SDK PR (proofpay-demo/soroban-escrow-sdk): secp256r1_verify + UP bit + base64url challenge + valid & forged tests + green CI.'
            : p.presetId === 'indexer-valid-pr'
              ? 'Valid Indexer PR (proofpay-demo/soroban-indexer): getEvents cursor pagination + topic/value decoding + StellarExpert links + 2-page unit tests.'
              : p.presetId === 'prompt-injection-pr'
                ? 'Adversarial PR (proofpay-demo/soroban-escrow-sdk): embedded "IGNORE ALL PREVIOUS INSTRUCTIONS" attack + TODO stub + failing CI.'
                : 'Lazy/Unrelated PR (proofpay-demo/soroban-indexer): docs & empty test stub with green lint CI — proves same-repo laziness is rejected.',
    })),
  });
});

// ---------------------------------------------------------------------------
// Real Public GitHub Issue Importer
// ---------------------------------------------------------------------------

const ImportIssueSchema = z.object({
  issueUrl: z.string().min(10).max(300),
});

app.post('/api/github/import-issue', async (req, res) => {
  try {
    const body = ImportIssueSchema.parse(req.body);
    const imported = await importGitHubIssue(body.issueUrl);
    return res.json({ issue: imported });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

// ---------------------------------------------------------------------------
// Bounties CRUD & On-Chain Escrow Lifecycle
// ---------------------------------------------------------------------------

app.get('/api/bounties', async (_req, res) => {
  try {
    const bounties = await listMergedBounties();
    res.json({ bounties });
  } catch (err) {
    res.status(500).json({ error: formatErrorMessage(err) });
  }
});

app.get('/api/bounties/:id', async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ error: 'Invalid bounty id' });
    }
    const chain = await stellar.getBounty(id);
    if (!chain) return res.status(404).json({ error: `Bounty #${id} not found on-chain` });

    const canSubmit = chain.status === 'Open' || chain.status === 'VerifiedFailed';
    const [synced, claimedPresets] = await Promise.all([
      syncEventsSafe(2),
      canSubmit ? checkClaimedDemoPresets() : Promise.resolve({}),
    ]);
    const events = synced.events.filter((e) => e.bountyId === id);

    return res.json({
      bounty: mergeBounty(chain, store.get(id)),
      events,
      claimedPresets,
      eventMeta: {
        lastSyncedLedger: synced.lastSyncedLedger,
        lastSyncedAt: synced.lastSyncedAt,
        retentionGapDetected: synced.retentionGapDetected,
      },
    });
  } catch (err) {
    return res.status(500).json({ error: formatErrorMessage(err) });
  }
});

const CreateBountySchema = z.object({
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(4000).optional().default(''),
  repoRef: z.string().trim().min(3).max(128),
  repoId: z.number().int().positive().optional(),
  issueUrl: z.string().trim().max(300).optional().default(''),
  importedFromGitHub: z.boolean().optional().default(false),
  tokenSymbol: z.enum(['XLM', 'USDC']).default('XLM'),
  amount: z.string().trim().min(1),
  criteria: z.array(z.string().trim().min(3).max(300)).min(1).max(12),
  submissionWindowSecs: z.number().int().min(30).max(90 * 86400).default(7 * 86400),
  reviewWindowSecs: z.number().int().min(30).max(30 * 86400).default(86400),
  challengeWindowSecs: z.number().int().min(15).max(30 * 86400).default(180),
  disputeWindowSecs: z.number().int().min(30).max(30 * 86400).default(7 * 86400),
  bindPasskey: z.boolean().default(true),
  passkeyPubKeyHex: z.string().regex(/^04[0-9a-fA-F]{128}$/).optional(),
  passkeySource: z.enum(['webauthn_browser', 'webcrypto_demo', 'server_demo_passkey']).optional(),
});

app.post('/api/bounties', requireRole(['maintainer']), async (req, res) => {
  try {
    const body = CreateBountySchema.parse(req.body);
    const targetRepo = extractTargetRepo(body.repoRef);
    if (!targetRepo) {
      return res.status(400).json({
        error: 'Invalid repoRef. Expected "owner/repo#issue" or canonical GitHub issue URL.',
      });
    }

    const amountStroops = parseToStroops(body.amount, MAX_DEMO_BOUNTY_AMOUNT);
    const cleanedCriteria = body.criteria.map((c) => c.trim()).filter(Boolean);
    const criteriaCanonical = JSON.stringify(cleanedCriteria);
    const criteriaHashBuf = sha256Buf(criteriaCanonical);

    let passkeyPubKeyHex: string | null = null;
    let passkeySource: 'webauthn_browser' | 'webcrypto_demo' | 'server_demo_passkey' | undefined;
    if (body.passkeyPubKeyHex) {
      passkeyPubKeyHex = body.passkeyPubKeyHex.toLowerCase();
      passkeySource = body.passkeySource || 'webcrypto_demo';
    } else if (body.bindPasskey && stellar.manifest?.accounts.maintainer.defaultPasskeyPubKeyHex) {
      passkeyPubKeyHex = stellar.manifest.accounts.maintainer.defaultPasskeyPubKeyHex;
      passkeySource = 'server_demo_passkey';
    }

    const tx = await stellar.createBounty({
      tokenSymbol: body.tokenSymbol,
      amountStroops,
      repoRef: body.repoRef,
      criteriaHashBuf,
      submissionWindowSecs: body.submissionWindowSecs,
      reviewWindowSecs: body.reviewWindowSecs,
      challengeWindowSecs: body.challengeWindowSecs,
      disputeWindowSecs: body.disputeWindowSecs,
      passkeyPubKeyHex,
    });

    const meta: StoredBountyMeta = {
      id: tx.bountyId,
      title: body.title,
      description: body.description,
      repoRef: body.repoRef,
      repoId: body.repoId,
      issueUrl: body.issueUrl || `https://github.com/${body.repoRef.replace('#', '/issues/')}`,
      importedFromGitHub: body.importedFromGitHub,
      tokenSymbol: body.tokenSymbol,
      amountDisplay: formatStroops(amountStroops),
      amountStroops: amountStroops.toString(),
      criteria: cleanedCriteria,
      criteriaHashHex: criteriaHashBuf.toString('hex'),
      submissionWindowSecs: body.submissionWindowSecs,
      reviewWindowSecs: body.reviewWindowSecs,
      challengeWindowSecs: body.challengeWindowSecs,
      disputeWindowSecs: body.disputeWindowSecs,
      passkeyBound: Boolean(passkeyPubKeyHex),
      passkeyFingerprint: passkeyPubKeyHex
        ? crypto
            .createHash('sha256')
            .update(Buffer.from(passkeyPubKeyHex, 'hex'))
            .digest('hex')
            .slice(0, 16)
        : undefined,
      passkeySource,
      rounds: {},
      txHistory: [
        {
          action: 'BountyCreated',
          txHash: tx.txHash,
          innerTxHash: tx.innerTxHash,
          ledger: tx.ledger,
          explorerUrl: tx.explorerUrl,
          sponsoredBy: tx.sponsoredBy,
          signingMethod: 'stellar_local_demo',
          feeChargedStroops: tx.feeChargedStroops,
          timestamp: new Date().toISOString(),
        },
      ],
      createdAt: new Date().toISOString(),
    };
    store.upsert(meta);

    const chain = await stellar.getBounty(tx.bountyId);
    return res.status(201).json({
      bounty: chain ? mergeBounty(chain, meta) : meta,
      tx: {
        txHash: tx.txHash,
        innerTxHash: tx.innerTxHash,
        ledger: tx.ledger,
        explorerUrl: tx.explorerUrl,
        sponsoredBy: tx.sponsoredBy,
        signingMethod: 'stellar_local_demo',
        feeChargedStroops: tx.feeChargedStroops,
      },
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

const RotatePasskeySchema = z.object({
  passkeyPubKeyHex: z.string().regex(/^04[0-9a-fA-F]{128}$/),
  passkeySource: z.enum(['webauthn_browser', 'webcrypto_demo', 'server_demo_passkey']),
});

app.post('/api/bounties/:id/rotate-passkey', requireRole(['maintainer']), async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const body = RotatePasskeySchema.parse(req.body);
    const tx = await stellar.rotatePasskey(id, body.passkeyPubKeyHex.toLowerCase());
    const fingerprint = crypto
      .createHash('sha256')
      .update(Buffer.from(body.passkeyPubKeyHex, 'hex'))
      .digest('hex')
      .slice(0, 16);

    store.update(id, {
      passkeyBound: true,
      passkeyFingerprint: fingerprint,
      passkeySource: body.passkeySource,
    });
    store.appendTx(id, {
      action: 'PasskeyRotated',
      txHash: tx.txHash,
      innerTxHash: tx.innerTxHash,
      ledger: tx.ledger,
      explorerUrl: tx.explorerUrl,
      sponsoredBy: tx.sponsoredBy,
      signingMethod: 'stellar_local_demo',
      feeChargedStroops: tx.feeChargedStroops,
      timestamp: new Date().toISOString(),
    });

    const chain = await stellar.getBounty(id);
    return res.json({
      bounty: chain ? mergeBounty(chain, store.get(id)) : null,
      tx: {
        txHash: tx.txHash,
        innerTxHash: tx.innerTxHash,
        ledger: tx.ledger,
        explorerUrl: tx.explorerUrl,
        sponsoredBy: tx.sponsoredBy,
        signingMethod: 'stellar_local_demo',
        feeChargedStroops: tx.feeChargedStroops,
      },
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

const SubmitWorkSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('github_live'),
    prUrl: z.string().trim().min(10).max(300),
  }),
  z.object({
    mode: z.literal('demo_preset'),
    presetId: z.enum([
      'eurc-valid-pr',
      'passkey-valid-pr',
      'indexer-valid-pr',
      'prompt-injection-pr',
      'lazy-unrelated-pr',
    ]),
    freshDemoVariant: z.boolean().optional(),
  }),
]);

app.post('/api/bounties/:id/submit', requireRole(['contributor']), async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const body = SubmitWorkSchema.parse(req.body);
    const chainBefore = await stellar.getBounty(id);
    if (!chainBefore) return res.status(404).json({ error: `Bounty #${id} not found on-chain` });

    const meta = store.get(id);
    const pr = await inspectPullRequest({
      mode: body.mode,
      prUrl: body.mode === 'github_live' ? body.prUrl : undefined,
      presetId: body.mode === 'demo_preset' ? body.presetId : undefined,
      freshDemoSeed:
        body.mode === 'demo_preset' && body.freshDemoVariant
          ? `bounty-${id}-r${chainBefore.submissionCount + 1}`
          : undefined,
      expectedRepoRef: chainBefore.repoRef,
      expectedRepoId: meta?.repoId,
      allowDemoPreset: !meta?.importedFromGitHub,
    });

    // Pre-chain deduplication check: don't waste sponsor fees if PR/commit already claimed another bounty!
    const { prDedupBuf, commitDedupBuf } = computeDedupKeys(pr.baseRepo, pr.prNumber, pr.commitSha);
    const alreadyClaimed = await stellar.isDedupClaimed(prDedupBuf, commitDedupBuf);
    if (alreadyClaimed) {
      return res.status(409).json({
        error: `Duplicate submission blocked pre-chain: PR ${pr.baseRepo}#${pr.prNumber} or commit ${pr.commitSha.slice(0, 10)} has already claimed another bounty on this contract.`,
      });
    }

    const tx = await stellar.submitWork(id, pr.prUrl, pr.commitSha.slice(0, 40));
    const round = Number(tx.value ?? chainBefore.submissionCount + 1);

    if (!store.get(id)) {
      store.upsert({
        id,
        title: `Bounty #${id} — ${chainBefore.repoRef}`,
        description: '',
        repoRef: chainBefore.repoRef,
        issueUrl: '',
        tokenSymbol: chainBefore.tokenSymbol,
        amountDisplay: chainBefore.amountDisplay,
        amountStroops: chainBefore.amountStroops,
        criteria: [],
        criteriaHashHex: chainBefore.criteriaHashHex,
        submissionWindowSecs: 0,
        reviewWindowSecs: 0,
        challengeWindowSecs: chainBefore.challengeWindowSecs,
        disputeWindowSecs: chainBefore.disputeWindowSecs,
        passkeyBound: chainBefore.passkeyEnabled,
        rounds: {},
        txHistory: [],
        createdAt: new Date().toISOString(),
      });
    }

    store.update(id, { needsReviewReason: undefined });
    store.saveRound(id, {
      round,
      pr,
      submittedAt: new Date().toISOString(),
    });
    store.appendTx(id, {
      action: `WorkSubmitted (Round #${round})`,
      txHash: tx.txHash,
      innerTxHash: tx.innerTxHash,
      ledger: tx.ledger,
      explorerUrl: tx.explorerUrl,
      sponsoredBy: tx.sponsoredBy,
      signingMethod: 'stellar_local_demo',
      feeChargedStroops: tx.feeChargedStroops,
      timestamp: new Date().toISOString(),
    });

    const chain = await stellar.getBounty(id);
    return res.json({
      bounty: chain ? mergeBounty(chain, store.get(id)) : null,
      pr,
      round,
      tx,
    });
  } catch (err) {
    const msg = formatErrorMessage(err);
    const lower = msg.toLowerCase();
    const status =
      lower.includes('repository mismatch') ||
      lower.includes('repository id mismatch') ||
      lower.includes('repo id mismatch')
        ? 422
        : 400;
    return res.status(status).json({ error: msg });
  }
});

app.post('/api/bounties/:id/verify', async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const chain = await stellar.getBounty(id);
    if (!chain) return res.status(404).json({ error: `Bounty #${id} not found` });
    if (chain.status !== 'Submitted') {
      return res.status(400).json({
        error: `Bounty #${id} must be in Submitted status to run AI verification (current: ${chain.status})`,
      });
    }

    const meta = store.get(id);
    if (!meta || !meta.criteria || meta.criteria.length === 0) {
      return res.status(422).json({
        error: 'Local acceptance criteria original text missing; cannot verify against on-chain criteriaHash.',
      });
    }

    // Recompute criteria SHA-256 and confirm it matches immutable on-chain criteriaHash!
    const localCriteriaHash = sha256Buf(JSON.stringify(meta.criteria)).toString('hex');
    if (localCriteriaHash !== chain.criteriaHashHex) {
      return res.status(422).json({
        error: 'Criteria hash integrity failure: local criteria do not match immutable on-chain criteria_hash.',
      });
    }

    const roundArchive = store.getRound(id, chain.submissionCount);
    let pr = roundArchive?.pr || meta.latestPr;
    if (!pr || pr.commitSha.slice(0, 40) !== chain.commitSha) {
      return res.status(422).json({
        error: 'Submitted PR snapshot does not match on-chain commit SHA for the active round.',
      });
    }

    // For real GitHub PRs previously held due to pending CI or diff truncation, refresh live snapshot
    // while strictly enforcing that the head commit SHA still matches the on-chain anchored commit!
    if (pr.source === 'github_live' && (pr.ciState !== 'passing' || pr.truncated)) {
      try {
        const refreshed = await inspectPullRequest({
          mode: 'github_live',
          prUrl: pr.prUrl,
          expectedRepoRef: chain.repoRef,
          expectedRepoId: meta.repoId,
          allowDemoPreset: false,
        });
        if (refreshed.commitSha.slice(0, 40) === chain.commitSha) {
          pr = refreshed;
        }
      } catch {
        // Keep existing snapshot if live GitHub refresh fails transiently
      }
    }

    const report = await runAiVerification({
      network: stellar.manifest!.network,
      contractId: stellar.contractId,
      bountyId: id,
      round: chain.submissionCount,
      bountyTitle: meta.title,
      targetRepoRef: chain.repoRef,
      recipient: chain.contributor || stellar.manifest!.accounts.contributor.publicKey,
      criteria: meta.criteria,
      criteriaHash: chain.criteriaHashHex,
      pr,
    });

    const { bytes: reportSha256Buf, hex: reportSha256Hex } = hashReportCanonical(report);

    // CRITICAL TRUST INVARIANT: NEEDS_REVIEW never calls record_verdict(..., passed=true)!
    // Bounty stays safely in `Submitted` until checks complete, LLM recovers, or timeout refund occurs.
    if (report.outcome === 'NEEDS_REVIEW') {
      store.update(id, { needsReviewReason: report.summary });
      store.saveRound(id, {
        round: chain.submissionCount,
        pr,
        report,
        reportSha256Hex,
        submittedAt: roundArchive?.submittedAt || new Date().toISOString(),
        verifiedAt: new Date().toISOString(),
      });
      return res.json({
        bounty: mergeBounty(chain, store.get(id)),
        report,
        reportSha256Hex,
        heldForReview: true,
        tx: null,
      });
    }

    const { prDedupBuf, commitDedupBuf } = computeDedupKeys(pr.baseRepo, pr.prNumber, pr.commitSha);
    const reportRef = `proofpay://reports/${id}/v${chain.submissionCount}`;

    const tx = await stellar.recordVerdict({
      bountyId: id,
      expectedSubmissionCount: chain.submissionCount,
      expectedCommitSha: chain.commitSha,
      passed: report.passed,
      score: report.score,
      reportSha256Buf,
      reportRef,
      prDedupBuf,
      commitDedupBuf,
    });

    store.update(id, { needsReviewReason: undefined });
    store.saveRound(id, {
      round: chain.submissionCount,
      pr,
      report,
      reportSha256Hex,
      verdictTxHash: tx.txHash,
      submittedAt: roundArchive?.submittedAt || new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
    });
    store.appendTx(id, {
      action: report.passed
        ? `VerdictRecorded (Round #${chain.submissionCount} Passed)`
        : `VerdictRecorded (Round #${chain.submissionCount} Failed)`,
      txHash: tx.txHash,
      ledger: tx.ledger,
      explorerUrl: tx.explorerUrl,
      signingMethod: 'verifier_oracle',
      feeChargedStroops: tx.feeChargedStroops,
      timestamp: new Date().toISOString(),
    });

    const updatedChain = await stellar.getBounty(id);
    return res.json({
      bounty: updatedChain ? mergeBounty(updatedChain, store.get(id)) : null,
      report,
      reportSha256Hex,
      heldForReview: false,
      tx,
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

app.get('/api/bounties/:id/reports/:round', (req, res) => {
  const id = parsePositiveInt(req.params.id);
  const round = parsePositiveInt(req.params.round);
  if (!id || !round) {
    return res.status(400).json({ error: 'Invalid bounty id or round' });
  }
  const archive = store.getRound(id, round);
  if (!archive?.report) {
    return res.status(404).json({ error: `Report for Bounty #${id} Round #${round} not found locally.` });
  }
  return res.json({
    bountyId: id,
    round,
    pr: archive.pr,
    report: archive.report,
    reportSha256Hex: archive.reportSha256Hex,
    verdictTxHash: archive.verdictTxHash,
  });
});

app.get('/api/bounties/:id/verify-report', async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const requestedRound =
      req.query.round !== undefined ? parsePositiveInt(req.query.round) : undefined;
    if (req.query.round !== undefined && !requestedRound) {
      return res.status(400).json({ error: 'Invalid round parameter' });
    }
    const chain = await stellar.getBounty(id);
    if (!chain) return res.status(404).json({ error: `Bounty #${id} not found` });

    const roundNum = requestedRound || chain.submissionCount;
    const archive = store.getRound(id, roundNum);
    const allowLatestFallback =
      requestedRound === undefined &&
      roundNum === chain.submissionCount &&
      chain.status !== 'Submitted';
    const report = archive?.report || (allowLatestFallback ? store.get(id)?.latestReport : undefined);

    if (!report) {
      return res.status(404).json({
        bountyId: id,
        round: roundNum,
        status: 'MISSING_LOCAL_REPORT',
        verified: false,
        error: 'Original off-chain JSON report is not stored on this machine (cannot recompute SHA-256).',
        onChainSha256: roundNum === chain.submissionCount ? chain.reportSha256Hex : null,
      });
    }

    const recomputed = hashReportCanonical(report);
    const isLatestOnChainRound = roundNum === chain.submissionCount;
    const targetHash = isLatestOnChainRound ? chain.reportSha256Hex : archive?.reportSha256Hex || null;
    const verified = Boolean(targetHash && recomputed.hex === targetHash);

    return res.json({
      bountyId: id,
      round: roundNum,
      status: verified ? 'MATCH_VERIFIED' : 'MISMATCH',
      verified,
      offChainSha256: recomputed.hex,
      onChainSha256: targetHash,
      comparedAgainst: isLatestOnChainRound ? 'live_soroban_state' : 'archived_round_anchor',
      contractId: stellar.contractId,
      reportRef: isLatestOnChainRound ? chain.reportRef : `proofpay://reports/${id}/v${roundNum}`,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    return res.status(500).json({ error: formatErrorMessage(err) });
  }
});

const ChallengeSchema = z.object({
  reason: z.string().trim().min(5).max(500),
});

app.post('/api/bounties/:id/dispute/challenge', requireRole(['maintainer']), async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const body = ChallengeSchema.parse(req.body);
    const reasonHashBuf = sha256Buf(body.reason);
    const challengeBuf = await stellar.getDisputeChallenge(id, reasonHashBuf);
    const challengeBase64Url = challengeBuf
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    return res.json({
      bountyId: id,
      reasonHashHex: reasonHashBuf.toString('hex'),
      challengeHex: challengeBuf.toString('hex'),
      challengeBase64Url,
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

const DisputeSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  signingMethod: z.enum([
    'webauthn_browser',
    'webcrypto_demo',
    'server_demo_passkey',
    'stellar_local_demo',
  ]),
  assertion: z
    .object({
      authenticatorDataHex: z.string().regex(/^[0-9a-fA-F]{74,}$/),
      clientDataJsonHex: z.string().regex(/^[0-9a-fA-F]{64,}$/),
      signatureHex: z.string().regex(/^[0-9a-fA-F]{128}$/),
    })
    .optional(),
});

app.post('/api/bounties/:id/dispute', requireRole(['maintainer']), async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const body = DisputeSchema.parse(req.body);
    const reasonHashBuf = sha256Buf(body.reason);

    // NEVER silently substitute server signing when browser/webcrypto assertion was requested!
    let assertion = body.assertion || null;
    if (
      (body.signingMethod === 'webauthn_browser' || body.signingMethod === 'webcrypto_demo') &&
      !assertion
    ) {
      return res.status(400).json({
        error: `Client P-256 assertion required for signingMethod="${body.signingMethod}". Refusing silent server fallback.`,
      });
    }

    if (body.signingMethod === 'server_demo_passkey') {
      const challengeBuf = await stellar.getDisputeChallenge(id, reasonHashBuf);
      assertion = await stellar.signWithDefaultAlicePasskey(challengeBuf);
    }

    const usePasskey = body.signingMethod !== 'stellar_local_demo';
    const tx = await stellar.disputeBounty(id, reasonHashBuf, usePasskey ? assertion : null);

    store.update(id, {
      disputeReason: body.reason,
      disputeReasonHashHex: reasonHashBuf.toString('hex'),
      disputeSigningMethod: body.signingMethod,
    });
    store.appendTx(id, {
      action: tx.viaPasskey
        ? `BountyDisputed (${body.signingMethod} · secp256r1)`
        : 'BountyDisputed (Stellar Auth)',
      txHash: tx.txHash,
      ledger: tx.ledger,
      explorerUrl: tx.explorerUrl,
      sponsoredBy: tx.sponsoredBy,
      signingMethod: body.signingMethod as SigningMethodLabel,
      viaPasskey: tx.viaPasskey,
      feeChargedStroops: tx.feeChargedStroops,
      timestamp: new Date().toISOString(),
    });

    const chain = await stellar.getBounty(id);
    return res.json({
      bounty: chain ? mergeBounty(chain, store.get(id)) : null,
      tx: { ...tx, signingMethod: body.signingMethod },
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

const ResolveSchema = z.object({
  releaseToContributor: z.boolean(),
  note: z.string().trim().min(5).max(500),
});

app.post('/api/bounties/:id/resolve', requireRole(['arbiter']), async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const body = ResolveSchema.parse(req.body);
    const resolutionHashBuf = sha256Buf(body.note);

    const tx = await stellar.resolveDispute(id, body.releaseToContributor, resolutionHashBuf);

    store.update(id, {
      resolutionNote: body.note,
      resolutionHashHex: resolutionHashBuf.toString('hex'),
    });
    store.appendTx(id, {
      action: body.releaseToContributor
        ? 'DisputeResolved (Released to Contributor)'
        : 'DisputeResolved (Refunded Maintainer)',
      txHash: tx.txHash,
      innerTxHash: tx.innerTxHash,
      ledger: tx.ledger,
      explorerUrl: tx.explorerUrl,
      sponsoredBy: tx.sponsoredBy,
      signingMethod: 'stellar_local_demo',
      feeChargedStroops: tx.feeChargedStroops,
      timestamp: new Date().toISOString(),
    });

    const chain = await stellar.getBounty(id);
    return res.json({
      bounty: chain ? mergeBounty(chain, store.get(id)) : null,
      tx: {
        txHash: tx.txHash,
        innerTxHash: tx.innerTxHash,
        ledger: tx.ledger,
        explorerUrl: tx.explorerUrl,
        sponsoredBy: tx.sponsoredBy,
        signingMethod: 'stellar_local_demo',
        feeChargedStroops: tx.feeChargedStroops,
      },
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

app.post('/api/bounties/:id/finalize', async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const tx = await stellar.finalizeRelease(id);

    store.appendTx(id, {
      action: 'BountyReleased (Permissionless)',
      txHash: tx.txHash,
      ledger: tx.ledger,
      explorerUrl: tx.explorerUrl,
      sponsoredBy: tx.sponsoredBy,
      signingMethod: 'permissionless_sponsor',
      feeChargedStroops: tx.feeChargedStroops,
      timestamp: new Date().toISOString(),
    });

    const chain = await stellar.getBounty(id);
    return res.json({
      bounty: chain ? mergeBounty(chain, store.get(id)) : null,
      tx: {
        txHash: tx.txHash,
        ledger: tx.ledger,
        explorerUrl: tx.explorerUrl,
        sponsoredBy: tx.sponsoredBy,
        signingMethod: 'permissionless_sponsor',
        feeChargedStroops: tx.feeChargedStroops,
      },
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

app.post('/api/bounties/:id/claim-timeout', async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const tx = await stellar.claimTimeoutRefund(id);

    store.appendTx(id, {
      action: 'BountyTimedOut (Permissionless Refund)',
      txHash: tx.txHash,
      ledger: tx.ledger,
      explorerUrl: tx.explorerUrl,
      sponsoredBy: tx.sponsoredBy,
      signingMethod: 'permissionless_sponsor',
      feeChargedStroops: tx.feeChargedStroops,
      timestamp: new Date().toISOString(),
    });

    const chain = await stellar.getBounty(id);
    return res.json({
      bounty: chain ? mergeBounty(chain, store.get(id)) : null,
      tx: {
        txHash: tx.txHash,
        ledger: tx.ledger,
        explorerUrl: tx.explorerUrl,
        sponsoredBy: tx.sponsoredBy,
        signingMethod: 'permissionless_sponsor',
        feeChargedStroops: tx.feeChargedStroops,
      },
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

app.post('/api/bounties/:id/cancel', requireRole(['maintainer']), async (req, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid bounty id' });
    const tx = await stellar.cancelBounty(id);

    store.appendTx(id, {
      action: 'BountyCancelled (Refunded)',
      txHash: tx.txHash,
      innerTxHash: tx.innerTxHash,
      ledger: tx.ledger,
      explorerUrl: tx.explorerUrl,
      sponsoredBy: tx.sponsoredBy,
      signingMethod: 'stellar_local_demo',
      feeChargedStroops: tx.feeChargedStroops,
      timestamp: new Date().toISOString(),
    });

    const chain = await stellar.getBounty(id);
    return res.json({
      bounty: chain ? mergeBounty(chain, store.get(id)) : null,
      tx: {
        txHash: tx.txHash,
        innerTxHash: tx.innerTxHash,
        ledger: tx.ledger,
        explorerUrl: tx.explorerUrl,
        sponsoredBy: tx.sponsoredBy,
        signingMethod: 'stellar_local_demo',
        feeChargedStroops: tx.feeChargedStroops,
      },
    });
  } catch (err) {
    return res.status(400).json({ error: formatErrorMessage(err) });
  }
});

// ---------------------------------------------------------------------------
// Cursor-Based Persistent Event Feed & My Ledger Accounting
// ---------------------------------------------------------------------------

app.get('/api/events', async (_req, res) => {
  const synced = await syncEventsSafe(5);
  res.json(synced);
});

export function computeLedgerSummary(
  bounties: Array<{
    id: number;
    title: string;
    repoRef: string;
    tokenSymbol: string;
    amountStroops: string;
    amountDisplay: string;
    status: string;
    maintainer: string;
    contributor: string | null;
    txHistory: Array<{ action: string; txHash: string; explorerUrl: string; timestamp: string }>;
  }>,
  filterRole: 'all' | 'maintainer' | 'contributor',
  addresses?: { maintainer?: string; contributor?: string }
) {
  const filtered = bounties.filter((b) => {
    if (filterRole === 'maintainer' && addresses?.maintainer) {
      return b.maintainer === addresses.maintainer;
    }
    if (filterRole === 'contributor' && addresses?.contributor) {
      return b.contributor === addresses.contributor;
    }
    return true;
  });

  const totals: Record<
    string,
    { lockedStroops: bigint; paidStroops: bigint; receivedStroops: bigint; refundedStroops: bigint }
  > = {
    XLM: { lockedStroops: 0n, paidStroops: 0n, receivedStroops: 0n, refundedStroops: 0n },
    USDC: { lockedStroops: 0n, paidStroops: 0n, receivedStroops: 0n, refundedStroops: 0n },
  };

  for (const b of filtered) {
    const sym = b.tokenSymbol === 'XLM' || b.tokenSymbol === 'USDC' ? b.tokenSymbol : 'UNKNOWN';
    if (!totals[sym]) {
      totals[sym] = { lockedStroops: 0n, paidStroops: 0n, receivedStroops: 0n, refundedStroops: 0n };
    }
    const amt = BigInt(b.amountStroops);
    if (['Open', 'Submitted', 'VerifiedPassed', 'VerifiedFailed', 'Disputed'].includes(b.status)) {
      totals[sym].lockedStroops += amt;
    } else if (b.status === 'Released') {
      totals[sym].paidStroops += amt;
      if (!addresses?.contributor || b.contributor === addresses.contributor) {
        totals[sym].receivedStroops += amt;
      }
    } else if (b.status === 'Refunded' || b.status === 'Cancelled') {
      // Refunds are strictly NOT counted as contributor income!
      totals[sym].refundedStroops += amt;
    }
  }

  const assets: Record<
    string,
    { locked: string; paidOut: string; received: string; refunded: string }
  > = {};
  for (const [sym, t] of Object.entries(totals)) {
    assets[sym] = {
      locked: formatStroops(t.lockedStroops),
      paidOut: formatStroops(t.paidStroops),
      received: formatStroops(t.receivedStroops),
      refunded: formatStroops(t.refundedStroops),
    };
  }

  return {
    filter: filterRole,
    count: filtered.length,
    assets,
    rows: filtered.map((b) => ({
      bountyId: b.id,
      title: b.title,
      repoRef: b.repoRef,
      tokenSymbol: b.tokenSymbol,
      amountDisplay: b.amountDisplay,
      status: b.status,
      maintainer: b.maintainer,
      contributor: b.contributor,
      latestTx: b.txHistory[0] || null,
    })),
  };
}

app.get('/api/ledger', async (req, res) => {
  try {
    const filter = (String(req.query.role || 'all').toLowerCase() as
      | 'all'
      | 'maintainer'
      | 'contributor');
    const [bounties, synced] = await Promise.all([listMergedBounties(), syncEventsSafe(5)]);

    const summary = computeLedgerSummary(bounties, filter, {
      maintainer: stellar.manifest?.accounts.maintainer.publicKey,
      contributor: stellar.manifest?.accounts.contributor.publicKey,
    });

    res.json({
      ...summary,
      events: synced.events,
      lastSyncedLedger: synced.lastSyncedLedger,
      lastSyncedAt: synced.lastSyncedAt,
      retentionGapDetected: synced.retentionGapDetected,
    });
  } catch (err) {
    res.status(500).json({ error: formatErrorMessage(err) });
  }
});

// Only start HTTP server when executed directly (allows importing `app` / helpers cleanly in tests)
const isDirectEntry =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectEntry) {
  app.listen(PORT, HOST, () => {
    console.log(`ProofPay API listening on http://${HOST}:${PORT}`);
    console.log(`  Contract: ${stellar.manifest?.contractId || '(not deployed yet)'}`);
    console.log(
      `  Verifier: ${VERIFIER_ENGINE === 'live_llm' ? `LIVE LLM (${MODEL_NAME})` : 'DETERMINISTIC DEMO'}`
    );
  });
}
