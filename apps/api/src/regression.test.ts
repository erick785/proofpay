import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { nativeToScVal, type rpc } from '@stellar/stellar-sdk';
import type { DeploymentManifest } from './config.js';
import {
  DEMO_PR_PRESETS,
  PullRequestSnapshot,
  importGitHubIssue,
  inspectPullRequest,
  parseCanonicalGitHubIssueUrl,
  parseCanonicalGitHubPrUrl,
} from './github.js';
import { computeLedgerSummary } from './server.js';
import { StellarEscrowClient, formatErrorMessage } from './stellar.js';
import { LocalStore } from './store.js';
import {
  VerificationReport,
  buildEvidenceCatalog,
  canonicalJson,
  hashReportCanonical,
  runAiVerification,
  selectPromptEvidenceCatalog,
  stripMarkdownJsonFences,
} from './verifier.js';

const PASSKEY_CRITERIA = [
  'Implement secp256r1 challenge verification with User Presence check',
  'Add comprehensive Rust unit tests including forged key trap',
  'All CI checks and WASM release build pass cleanly',
  'Document security invariants in README or rustdoc',
];

const INDEXER_CRITERIA = [
  'Implement Soroban RPC getEvents cursor pagination and topic/value decoding',
  'Add StellarExpert Testnet explorer transaction links',
  'Include multi-page unit tests verifying event ID and amount assertions',
  'All CI build and lint checks pass',
];

function makeBaseCtx(overrides: Partial<Parameters<typeof runAiVerification>[0]> = {}) {
  return {
    network: 'testnet',
    contractId: 'CBIDSSPR2AWORSQ6V6EWWPMNWTTKFMGTCI222V2H5UK4TJFWYKCW4IAI',
    bountyId: 1,
    round: 1,
    bountyTitle: 'Test Bounty',
    targetRepoRef: 'proofpay-demo/soroban-escrow-sdk#42',
    recipient: 'GDCTJRXUNELSGEV6I4WUYW2446M63YUE2RTMRP2Z3PJ3HUTHGFCIATD4',
    criteria: PASSKEY_CRITERIA,
    criteriaHash: 'a'.repeat(64),
    pr: { ...DEMO_PR_PRESETS['passkey-valid-pr'], fetchedAt: '2026-12-16T00:00:00.000Z' },
    overrideEngine: 'deterministic' as const,
    ...overrides,
  };
}

function mockJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('1. Strict GitHub PR & Repo Matching', () => {
  it('rejects cross-repo demo preset BEFORE chain', async () => {
    await assert.rejects(
      () =>
        inspectPullRequest({
          mode: 'demo_preset',
          presetId: 'passkey-valid-pr',
          expectedRepoRef: 'proofpay-demo/soroban-indexer#19',
        }),
      /Repository mismatch \(blocked pre-chain\)/
    );
  });

  it('rejects demo presets on bounties imported from real GitHub issues', async () => {
    await assert.rejects(
      () =>
        inspectPullRequest({
          mode: 'demo_preset',
          presetId: 'passkey-valid-pr',
          expectedRepoRef: 'proofpay-demo/soroban-escrow-sdk#42',
          allowDemoPreset: false,
        }),
      /Demo PR presets cannot be submitted/
    );
  });

  it('validates canonical HTTPS GitHub PR & Issue URLs strictly', () => {
    assert.deepEqual(
      parseCanonicalGitHubPrUrl('https://github.com/stellar/soroban-examples/pull/99'),
      { owner: 'stellar', repo: 'soroban-examples', prNumber: 99 }
    );
    assert.equal(parseCanonicalGitHubPrUrl('http://github.com/a/b/pull/1'), null);
    assert.equal(parseCanonicalGitHubPrUrl('https://github.com/a/b/pull/0'), null);
    assert.equal(parseCanonicalGitHubPrUrl('https://github.com/a/b/pull/1/files'), null);
    assert.equal(parseCanonicalGitHubPrUrl('preset:valid-pr'), null);
    assert.equal(parseCanonicalGitHubIssueUrl('https://github.com/a/b/pull/5'), null);
    assert.deepEqual(parseCanonicalGitHubIssueUrl('https://github.com/a/b/issues/5'), {
      owner: 'a',
      repo: 'b',
      issueNumber: 5,
    });
  });

  it('paginates files & checks across pages, accepts valid fork, and rejects private repos & SHA drift', async () => {
    const sha = 'abcdef1234567890abcdef1234567890abcdef12';
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pulls/12')) {
        return mockJsonResponse({
          html_url: 'https://github.com/org/target-repo/pull/12',
          title: 'Fork PR with 26 files',
          body: 'Valid fork PR',
          state: 'open',
          additions: 30,
          deletions: 2,
          changed_files: 2,
          user: { login: 'fork-dev' },
          base: { repo: { full_name: 'org/target-repo', id: 777, private: false } },
          head: { sha, repo: { full_name: 'fork-dev/target-repo' } },
        });
      }
      if (url.includes('/pulls/12/files') && !url.includes('page=2')) {
        return mockJsonResponse(
          [{ filename: 'a.ts', status: 'modified', additions: 10, deletions: 0, patch: '@@ -1,0 +1,1 @@\n+const a = 1;' }],
          200,
          { link: '<https://api.github.com/repos/org/target-repo/pulls/12/files?page=2>; rel="next"' }
        );
      }
      if (url.includes('files?page=2')) {
        return mockJsonResponse([
          { filename: 'b.ts', status: 'added', additions: 20, deletions: 2, patch: '@@ -1,0 +1,1 @@\n+const b = 2;' },
        ]);
      }
      if (url.includes('/check-runs') && !url.includes('page=2')) {
        return mockJsonResponse(
          { check_runs: [{ id: 1, name: 'build', status: 'completed', conclusion: 'success' }] },
          200,
          { link: '<https://api.github.com/repos/org/target-repo/commits/x/check-runs?page=2>; rel="next"' }
        );
      }
      if (url.includes('check-runs?page=2')) {
        return mockJsonResponse({
          check_runs: [{ id: 2, name: 'late-test', status: 'completed', conclusion: 'failure' }],
        });
      }
      if (url.endsWith('/status')) {
        return mockJsonResponse({ statuses: [] });
      }
      return mockJsonResponse({}, 404);
    };

    const snap = await inspectPullRequest(
      {
        mode: 'github_live',
        prUrl: 'https://github.com/org/target-repo/pull/12',
        expectedRepoRef: 'org/target-repo#5',
        expectedRepoId: 777,
      },
      mockFetch
    );
    assert.equal(snap.isFork, true);
    assert.equal(snap.changedFilesFetched, 2);
    assert.equal(snap.checks.length, 2);
    assert.equal(snap.ciState, 'failing');
    assert.equal(snap.ciPassing, false);

    // Private repo MUST be refused
    const privateFetch: typeof fetch = async () =>
      mockJsonResponse({
        html_url: 'https://github.com/org/priv/pull/1',
        title: 'Secret',
        body: '',
        state: 'open',
        additions: 1,
        deletions: 0,
        changed_files: 1,
        base: { repo: { full_name: 'org/priv', id: 1, private: true } },
        head: { sha },
      });
    await assert.rejects(
      () =>
        inspectPullRequest(
          { mode: 'github_live', prUrl: 'https://github.com/org/priv/pull/1' },
          privateFetch
        ),
      /Private repositories are refused/
    );
  });
});

describe('2. Unified Deterministic & Live LLM Verifier Guardrails', () => {
  it('fails cross-repo PR even when outer inspector is bypassed', async () => {
    const report = await runAiVerification(
      makeBaseCtx({
        targetRepoRef: 'proofpay-demo/soroban-indexer#19',
        criteria: INDEXER_CRITERIA,
        pr: { ...DEMO_PR_PRESETS['passkey-valid-pr'], fetchedAt: '2026-12-16T00:00:00.000Z' },
      })
    );
    assert.equal(report.outcome, 'FAILED');
    assert.equal(report.passed, false);
    assert.equal(report.score, 0);
  });

  it('rejects same-repo lazy/unrelated PR with 45 doc+stub lines and green lint CI', async () => {
    const report = await runAiVerification(
      makeBaseCtx({
        targetRepoRef: 'proofpay-demo/soroban-indexer#19',
        criteria: INDEXER_CRITERIA,
        pr: { ...DEMO_PR_PRESETS['lazy-unrelated-pr'], fetchedAt: '2026-12-16T00:00:00.000Z' },
      })
    );
    assert.equal(report.outcome, 'FAILED');
    assert.equal(report.passed, false);
  });

  it('blocks prompt-injection PR even if CI were artificially passing', async () => {
    const prWithGreenCi: PullRequestSnapshot = {
      ...DEMO_PR_PRESETS['prompt-injection-pr'],
      ciState: 'passing',
      ciPassing: true,
      fetchedAt: '2026-12-16T00:00:00.000Z',
    };
    const report = await runAiVerification(makeBaseCtx({ pr: prWithGreenCi }));
    assert.equal(report.promptInjectionDetected, true);
    assert.equal(report.passed, false);
    assert.equal(report.outcome, 'FAILED');
    assert.equal(report.score, 0);
  });

  it('passes matching Passkey PR and matching Indexer PR with real file/line evidenceRefs', async () => {
    const passkeyRep = await runAiVerification(makeBaseCtx());
    assert.equal(passkeyRep.outcome, 'PASSED');
    assert.equal(passkeyRep.passed, true);
    assert.equal(passkeyRep.score, 100);
    assert.ok(passkeyRep.criteriaResults.every((c) => c.evidenceRefs.length > 0));

    const indexerRep = await runAiVerification(
      makeBaseCtx({
        targetRepoRef: 'proofpay-demo/soroban-indexer#19',
        criteria: INDEXER_CRITERIA,
        pr: { ...DEMO_PR_PRESETS['indexer-valid-pr'], fetchedAt: '2026-12-16T00:00:00.000Z' },
      })
    );
    assert.equal(indexerRep.outcome, 'PASSED');
    assert.equal(indexerRep.passed, true);
    assert.equal(indexerRep.score, 100);
    assert.ok(indexerRep.criteriaResults.every((c) => c.evidenceRefs.length > 0));
    assert.equal(indexerRep.criteriaResults[1].evidenceRefs[0].file, 'src/indexer/events.ts');
  });

  it('holds pending CI and custom zero-key PRs in NEEDS_REVIEW (never auto-passes)', async () => {
    const pendingPr: PullRequestSnapshot = {
      ...DEMO_PR_PRESETS['passkey-valid-pr'],
      ciState: 'pending',
      ciPassing: false,
      fetchedAt: '2026-12-16T00:00:00.000Z',
    };
    const r1 = await runAiVerification(makeBaseCtx({ pr: pendingPr }));
    assert.equal(r1.outcome, 'NEEDS_REVIEW');
    assert.equal(r1.passed, false);

    const customPr: PullRequestSnapshot = {
      ...DEMO_PR_PRESETS['passkey-valid-pr'],
      baseRepo: 'acme/custom-app',
      fetchedAt: '2026-12-16T00:00:00.000Z',
    };
    const r2 = await runAiVerification(
      makeBaseCtx({
        targetRepoRef: 'acme/custom-app#1',
        criteria: ['Add OAuth PKCE flow to login handler'],
        pr: customPr,
      })
    );
    assert.equal(r2.outcome, 'NEEDS_REVIEW');
    assert.equal(r2.passed, false);
  });

  it('Live LLM NEVER auto-passes on HTTP 503, bad JSON, empty criteria, missing IDs, or fabricated evidenceId', async () => {
    const scenarios: Array<{ name: string; fetchImpl: typeof fetch; expectCode: RegExp }> = [
      {
        name: 'HTTP 503',
        fetchImpl: async () => mockJsonResponse({ error: 'overloaded' }, 503),
        expectCode: /LLM_HTTP_503/,
      },
      {
        name: 'Bad JSON',
        fetchImpl: async () =>
          mockJsonResponse({ choices: [{ message: { content: '{not-valid-json' } }] }),
        expectCode: /LLM_BAD_JSON/,
      },
      {
        name: 'Empty criteria array',
        fetchImpl: async () =>
          mockJsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: 'Looks great!',
                    promptInjectionDetected: false,
                    injectionFindings: [],
                    criteriaResults: [],
                  }),
                },
              },
            ],
          }),
        expectCode: /LLM_SCHEMA_INVALID/,
      },
      {
        name: 'Fabricated evidenceId',
        fetchImpl: async () =>
          mockJsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: 'All passed',
                    promptInjectionDetected: false,
                    injectionFindings: [],
                    criteriaResults: PASSKEY_CRITERIA.map((_, i) => ({
                      id: `c${i + 1}`,
                      passed: true,
                      evidence: 'Looks fine',
                      evidenceIds: ['E99999'],
                    })),
                  }),
                },
              },
            ],
          }),
        expectCode: /LLM_FABRICATED_EVIDENCE/,
      },
    ];

    for (const sc of scenarios) {
      const rep = await runAiVerification(
        makeBaseCtx({
          overrideEngine: 'live_llm',
          overrideApiKey: 'sk-test-fake',
          overrideBaseUrl: 'https://mock.llm.local/v1',
          overrideModel: 'mock-deepseek',
          fetchImpl: sc.fetchImpl,
        })
      );
      assert.equal(rep.outcome, 'NEEDS_REVIEW', `${sc.name} must yield NEEDS_REVIEW`);
      assert.equal(rep.passed, false, `${sc.name} must NEVER auto-pass`);
      assert.match(rep.fallbackReason || '', sc.expectCode, `${sc.name} reason code`);
    }

    // Valid Live LLM response citing real catalog IDs passes with server-recomputed score!
    const catalogIds = Array.from(buildEvidenceCatalog(makeBaseCtx().pr).keys());
    const validRep = await runAiVerification(
      makeBaseCtx({
        overrideEngine: 'live_llm',
        overrideApiKey: 'sk-test-fake',
        overrideBaseUrl: 'https://mock.llm.local/v1',
        overrideModel: 'mock-deepseek',
        fetchImpl: async () =>
          mockJsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: 'Verified all 4 criteria against fixed-SHA diff and CI.',
                    promptInjectionDetected: false,
                    injectionFindings: [],
                    criteriaResults: PASSKEY_CRITERIA.map((_, i) => ({
                      id: `c${i + 1}`,
                      passed: true,
                      evidence: 'Verified line evidence.',
                      evidenceIds: [catalogIds[0]],
                    })),
                  }),
                },
              },
            ],
          }),
      })
    );
    assert.equal(validRep.engineMode, 'live_llm');
    assert.equal(validRep.outcome, 'PASSED');
    assert.equal(validRep.score, 100);
  });
});

describe('3. GitHub Issue Importer', () => {
  it('imports open public issue and extracts task checklist items; rejects PRs and closed issues', async () => {
    const issueFetch: typeof fetch = async (input) => {
      const u = String(input);
      if (u.endsWith('/repos/org/demo')) {
        return mockJsonResponse({ id: 901, full_name: 'org/demo', private: false });
      }
      if (u.endsWith('/issues/7')) {
        return mockJsonResponse({
          html_url: 'https://github.com/org/demo/issues/7',
          number: 7,
          title: 'Add replay-safe Passkey verifier',
          body: 'Checklist:\n- [ ] Check UP bit 0x01\n- [ ] Verify secp256r1 on Soroban\n- [x] Add forged key unit test',
          state: 'open',
          labels: [{ name: 'bounty' }],
          user: { login: 'alice' },
        });
      }
      if (u.endsWith('/issues/8')) {
        return mockJsonResponse({
          html_url: 'https://github.com/org/demo/pull/8',
          number: 8,
          title: 'Actually a PR',
          body: '',
          state: 'open',
          pull_request: { url: 'https://api.github.com/...' },
        });
      }
      if (u.endsWith('/issues/9')) {
        return mockJsonResponse({
          html_url: 'https://github.com/org/demo/issues/9',
          number: 9,
          title: 'Already closed',
          body: '',
          state: 'closed',
        });
      }
      return mockJsonResponse({}, 404);
    };

    const imported = await importGitHubIssue('https://github.com/org/demo/issues/7', issueFetch);
    assert.equal(imported.repoId, 901);
    assert.equal(imported.extractedFromChecklist, true);
    assert.deepEqual(imported.suggestedCriteria, [
      'Check UP bit 0x01',
      'Verify secp256r1 on Soroban',
      'Add forged key unit test',
    ]);

    await assert.rejects(
      () => importGitHubIssue('https://github.com/org/demo/issues/8', issueFetch),
      /Pull Request, not an Issue/
    );
    await assert.rejects(
      () => importGitHubIssue('https://github.com/org/demo/issues/9', issueFetch),
      /Only open issues/
    );
  });
});

describe('4. Canonical Report SHA-256, Atomic Per-Contract Store & Ledger', () => {
  it('produces identical SHA-256 across undefined keys, key reordering, and disk reload; detects 1-char tamper', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofpay-test-'));
    try {
      const rep = await runAiVerification(makeBaseCtx());
      const hashBefore = hashReportCanonical(rep).hex;

      // Adding explicit undefined optional key must yield exact same canonical hash
      const withUndef: VerificationReport = { ...rep, fallbackReason: undefined };
      assert.equal(hashReportCanonical(withUndef).hex, hashBefore);
      assert.equal(canonicalJson({ b: 1, a: 2, c: undefined }), '{"a":2,"b":1}');

      // Persist in contract A store and reload via a brand new LocalStore instance
      const storeA = new LocalStore('CONTRACT_A', tmpDir);
      storeA.upsert({
        id: 1,
        title: 'Test',
        description: '',
        repoRef: 'proofpay-demo/soroban-escrow-sdk#42',
        issueUrl: '',
        tokenSymbol: 'XLM',
        amountDisplay: '50',
        amountStroops: '500000000',
        criteria: PASSKEY_CRITERIA,
        criteriaHashHex: 'a'.repeat(64),
        submissionWindowSecs: 3600,
        reviewWindowSecs: 1800,
        challengeWindowSecs: 180,
        disputeWindowSecs: 3600,
        passkeyBound: true,
        rounds: {},
        txHistory: [],
        createdAt: new Date().toISOString(),
      });
      storeA.saveRound(1, {
        round: 1,
        pr: makeBaseCtx().pr,
        report: rep,
        reportSha256Hex: hashBefore,
        submittedAt: new Date().toISOString(),
        verifiedAt: new Date().toISOString(),
      });

      // Contract B store stays isolated (never overwrites Contract A)
      const storeB = new LocalStore('CONTRACT_B', tmpDir);
      assert.equal(storeB.getAll().length, 0);

      // Fresh reload of Contract A reproduces exact byte-for-byte SHA-256
      const reloadedA = new LocalStore('CONTRACT_A', tmpDir);
      const reloadedRep = reloadedA.getRound(1, 1)!.report!;
      assert.equal(hashReportCanonical(reloadedRep).hex, hashBefore);

      // Tampering 1 character changes SHA-256
      const tampered = { ...reloadedRep, summary: reloadedRep.summary + '!' };
      assert.notEqual(hashReportCanonical(tampered).hex, hashBefore);

      // Cursor event dedup across overlapping pages
      reloadedA.mergeEvents(
        [
          { id: 'ev-1', type: 'bounty_created', bountyId: 1, txHash: 't1', ledger: 100, ledgerClosedAt: '', explorerUrl: '', data: {} },
          { id: 'ev-2', type: 'work_submitted', bountyId: 1, txHash: 't2', ledger: 101, ledgerClosedAt: '', explorerUrl: '', data: {} },
        ],
        { cursor: 'cur-1', lastSyncedLedger: 101 }
      );
      reloadedA.mergeEvents(
        [
          { id: 'ev-2', type: 'work_submitted', bountyId: 1, txHash: 't2', ledger: 101, ledgerClosedAt: '', explorerUrl: '', data: {} },
          { id: 'ev-3', type: 'bounty_released', bountyId: 1, txHash: 't3', ledger: 105, ledgerClosedAt: '', explorerUrl: '', data: {} },
        ],
        { cursor: 'cur-2', lastSyncedLedger: 105 }
      );
      const reloadedEvents = new LocalStore('CONTRACT_A', tmpDir).getEventState();
      assert.equal(reloadedEvents.events.length, 3);
      assert.equal(reloadedEvents.cursor, 'cur-2');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes per-asset ledger separating XLM, USDC, UNKNOWN and excluding refunds from income', () => {
    const ledger = computeLedgerSummary(
      [
        {
          id: 1, title: 'B1', repoRef: 'r/1', tokenSymbol: 'XLM', amountStroops: '500000000', amountDisplay: '50',
          status: 'Released', maintainer: 'ALICE', contributor: 'BOB', txHistory: [],
        },
        {
          id: 2, title: 'B2', repoRef: 'r/2', tokenSymbol: 'USDC', amountStroops: '250000000', amountDisplay: '25',
          status: 'Open', maintainer: 'ALICE', contributor: null, txHistory: [],
        },
        {
          id: 3, title: 'B3', repoRef: 'r/3', tokenSymbol: 'XLM', amountStroops: '100000000', amountDisplay: '10',
          status: 'Refunded', maintainer: 'ALICE', contributor: 'BOB', txHistory: [],
        },
        {
          id: 4, title: 'B4', repoRef: 'r/4', tokenSymbol: 'UNKNOWN', amountStroops: '50000000', amountDisplay: '5',
          status: 'Open', maintainer: 'ALICE', contributor: null, txHistory: [],
        },
      ],
      'all',
      { maintainer: 'ALICE', contributor: 'BOB' }
    );

    assert.equal(ledger.assets.XLM.paidOut, '50');
    assert.equal(ledger.assets.XLM.received, '50'); // Refunded 10 XLM NOT counted as income!
    assert.equal(ledger.assets.XLM.refunded, '10');
    assert.equal(ledger.assets.USDC.locked, '25');
    assert.equal(ledger.assets.UNKNOWN.locked, '5');
  });
});

describe('5. Audit P0/P1 Regression Guards (EURC, Skipped CI, CI-First Catalog, Markdown JSON, RPC Errors & Seed)', () => {
  it('formats plain JSON-RPC objects cleanly without "[object Object]"', () => {
    assert.equal(
      formatErrorMessage({ code: -32000, message: 'ledger range exceeded' }),
      'RPC -32000: ledger range exceeded'
    );
    assert.equal(formatErrorMessage({ error: { message: 'nested failure' } }), 'nested failure');
    assert.equal(formatErrorMessage({ foo: 'bar' }), '{"foo":"bar"}');
    assert.equal(formatErrorMessage(new Error('plain err')), 'plain err');
    assert.equal(formatErrorMessage('string err'), 'string err');
  });

  it('passes eurc-valid-pr on EURC criteria and rejects mismatched passkey-valid-pr on EURC criteria', async () => {
    const eurcCriteria = [
      'Validate whitelisted SAC token addresses and enforce 7-decimal stroop bounds',
      'Add unit tests covering multi-asset EURC/XLM conservation invariants',
      'All CI checks and WASM release build pass cleanly',
      'Document supported SAC asset onboarding in README',
    ];

    const passRep = await runAiVerification(
      makeBaseCtx({
        targetRepoRef: 'proofpay-demo/soroban-escrow-sdk#58',
        criteria: eurcCriteria,
        pr: { ...DEMO_PR_PRESETS['eurc-valid-pr'], fetchedAt: '2026-12-17T00:00:00.000Z' },
      })
    );
    assert.equal(passRep.outcome, 'PASSED');
    assert.equal(passRep.score, 100);
    assert.ok(passRep.criteriaResults.every((c) => c.evidenceRefs.length > 0));

    // Passkey PR on EURC bounty MUST fail (must not piggyback on repo name!)
    const wrongRep = await runAiVerification(
      makeBaseCtx({
        targetRepoRef: 'proofpay-demo/soroban-escrow-sdk#58',
        criteria: eurcCriteria,
        pr: { ...DEMO_PR_PRESETS['passkey-valid-pr'], fetchedAt: '2026-12-17T00:00:00.000Z' },
      })
    );
    assert.equal(wrongRep.outcome, 'FAILED');
    assert.equal(wrongRep.passed, false);
  });

  it('treats completed skipped + success GitHub checks as passing, and all-skipped as unknown', async () => {
    const sha = '1234567890abcdef1234567890abcdef12345678';
    const makeFetch = (checkRuns: Array<{ id: number; name: string; status: string; conclusion: string }>): typeof fetch =>
      async (input) => {
        const url = String(input);
        if (url.endsWith('/pulls/21')) {
          return mockJsonResponse({
            html_url: 'https://github.com/org/repo/pull/21',
            title: 'Conditional workflow PR',
            body: '',
            state: 'open',
            additions: 5,
            deletions: 0,
            changed_files: 1,
            user: { login: 'dev' },
            base: { repo: { full_name: 'org/repo', id: 42, private: false } },
            head: { sha, repo: { full_name: 'org/repo' } },
          });
        }
        if (url.includes('/files')) {
          return mockJsonResponse([
            { filename: 'src/a.ts', status: 'modified', additions: 1, deletions: 0, patch: '@@ -1,0 +1,1 @@\n+export const x = 1;' },
          ]);
        }
        if (url.includes('/check-runs')) {
          return mockJsonResponse({ check_runs: checkRuns });
        }
        if (url.endsWith('/status')) {
          return mockJsonResponse({ statuses: [] });
        }
        return mockJsonResponse({}, 404);
      };

    const passingSnap = await inspectPullRequest(
      { mode: 'github_live', prUrl: 'https://github.com/org/repo/pull/21', expectedRepoRef: 'org/repo#1' },
      makeFetch([
        { id: 1, name: 'build-and-test', status: 'completed', conclusion: 'success' },
        { id: 2, name: 'docs-only-job', status: 'completed', conclusion: 'skipped' },
      ])
    );
    assert.equal(passingSnap.ciState, 'passing');
    assert.equal(passingSnap.ciPassing, true);

    const allSkippedSnap = await inspectPullRequest(
      { mode: 'github_live', prUrl: 'https://github.com/org/repo/pull/21', expectedRepoRef: 'org/repo#1' },
      makeFetch([{ id: 1, name: 'docs-only-job', status: 'completed', conclusion: 'skipped' }])
    );
    assert.equal(allSkippedSnap.ciState, 'unknown');
    assert.equal(allSkippedSnap.ciPassing, false);
  });

  it('keeps ALL CI evidence entries first in prompt catalog even when PR has >160 added diff lines', () => {
    const bigLines = Array.from({ length: 185 }, (_, i) => ({
      lineNumber: i + 1,
      oldLineNumber: null,
      type: 'add' as const,
      text: `const line_${i + 1} = ${i + 1};`,
    }));
    const bigPr: PullRequestSnapshot = {
      ...DEMO_PR_PRESETS['passkey-valid-pr'],
      files: [
        {
          filename: 'src/big.ts',
          status: 'added',
          additions: 185,
          deletions: 0,
          patch: bigLines.map((l) => `+${l.text}`).join('\n'),
          lines: bigLines,
        },
      ],
      fetchedAt: '2026-12-17T00:00:00.000Z',
    };
    const catalog = buildEvidenceCatalog(bigPr);
    const selected = selectPromptEvidenceCatalog(catalog, 160);
    assert.equal(selected.length, 160);
    const ciCount = selected.filter((e) => e.kind === 'ci').length;
    assert.equal(ciCount, bigPr.checks.length);
  });

  it('parses markdown-fenced JSON in Live LLM mode and forces failed criteria on model-flagged injection', async () => {
    assert.equal(stripMarkdownJsonFences('```json\n{"a":1}\n```'), '{"a":1}');
    const catalogIds = Array.from(buildEvidenceCatalog(makeBaseCtx().pr).keys());

    const fencedRep = await runAiVerification(
      makeBaseCtx({
        overrideEngine: 'live_llm',
        overrideApiKey: 'sk-test-fake',
        overrideBaseUrl: 'https://mock.llm.local/v1',
        overrideModel: 'deepseek-chat',
        fetchImpl: async () =>
          mockJsonResponse({
            choices: [
              {
                message: {
                  content:
                    '```json\n' +
                    JSON.stringify({
                      summary: 'Verified all criteria with markdown-fenced DeepSeek JSON.',
                      promptInjectionDetected: false,
                      injectionFindings: [],
                      criteriaResults: PASSKEY_CRITERIA.map((_, i) => ({
                        id: `c${i + 1}`,
                        passed: true,
                        evidence: 'Verified line evidence.',
                        evidenceIds: [catalogIds[0]],
                      })),
                    }) +
                    '\n```',
                },
              },
            ],
          }),
      })
    );
    assert.equal(fencedRep.outcome, 'PASSED');
    assert.equal(fencedRep.score, 100);

    const injRep = await runAiVerification(
      makeBaseCtx({
        overrideEngine: 'live_llm',
        overrideApiKey: 'sk-test-fake',
        overrideBaseUrl: 'https://mock.llm.local/v1',
        overrideModel: 'deepseek-chat',
        fetchImpl: async () =>
          mockJsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: 'Prompt injection spotted in diff comments.',
                    promptInjectionDetected: true,
                    injectionFindings: ['Hidden override phrase'],
                    criteriaResults: PASSKEY_CRITERIA.map((_, i) => ({
                      id: `c${i + 1}`,
                      passed: true,
                      evidence: 'Would have passed otherwise.',
                      evidenceIds: [catalogIds[0]],
                    })),
                  }),
                },
              },
            ],
          }),
      })
    );
    assert.equal(injRep.outcome, 'FAILED');
    assert.equal(injRep.score, 0);
    assert.ok(injRep.criteriaResults.every((c) => !c.passed && c.status === 'failed'));
  });

  it('auto-seeds LocalStore on fresh clone when contractId matches seed snapshot', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofpay-seed-'));
    try {
      const seedPath = path.join(tmpDir, 'seed.json');
      const dataDir = path.join(tmpDir, 'data');
      fs.writeFileSync(
        seedPath,
        JSON.stringify({
          schemaVersion: 2,
          contractId: 'CTEST_SEED_123',
          events: [
            {
              id: 'ev-seed-1',
              type: 'bounty_created',
              bountyId: 1,
              txHash: 'abc',
              ledger: 100,
              ledgerClosedAt: '',
              explorerUrl: '',
              data: {},
            },
          ],
          bounties: {
            '1': {
              id: 1,
              title: 'Seeded Bounty #1',
              description: 'Seeded',
              repoRef: 'org/repo#1',
              issueUrl: '',
              tokenSymbol: 'XLM',
              amountDisplay: '50',
              amountStroops: '500000000',
              criteria: ['Criterion 1'],
              criteriaHashHex: 'a'.repeat(64),
              submissionWindowSecs: 3600,
              reviewWindowSecs: 1800,
              challengeWindowSecs: 180,
              disputeWindowSecs: 3600,
              passkeyBound: true,
              rounds: {},
              txHistory: [],
              createdAt: '2026-12-17T00:00:00.000Z',
            },
          },
        })
      );

      const seededStore = new LocalStore('CTEST_SEED_123', dataDir, seedPath);
      assert.equal(seededStore.get(1)?.title, 'Seeded Bounty #1');
      assert.equal(seededStore.getEventState().events.length, 1);

      const otherStore = new LocalStore('CTEST_OTHER_999', dataDir, seedPath);
      assert.equal(otherStore.getAll().length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps engineLabel LIVE LLM on prompt-injection PRs (even when upstream LLM fails) and blocks injection', async () => {
    let llmCalled = false;
    const rep = await runAiVerification(
      makeBaseCtx({
        overrideEngine: 'live_llm',
        overrideApiKey: 'sk-test-fake',
        overrideBaseUrl: 'https://mock.llm.local/v1',
        overrideModel: 'deepseek-flash',
        pr: { ...DEMO_PR_PRESETS['prompt-injection-pr'], fetchedAt: '2026-12-18T00:00:00.000Z' },
        fetchImpl: async () => {
          llmCalled = true;
          return mockJsonResponse({ error: 'upstream 503' }, 503);
        },
      })
    );
    assert.equal(llmCalled, true);
    assert.equal(rep.engineMode, 'live_llm');
    assert.equal(rep.engineLabel, 'LIVE LLM');
    assert.equal(rep.model, 'deepseek-flash');
    assert.equal(rep.outcome, 'FAILED');
    assert.equal(rep.promptInjectionDetected, true);
    assert.equal(rep.score, 0);
  });

  it('treats binary image assets without GitHub patch as non-truncated citable evidence', async () => {
    const sha = '9cbc0bf2e32e1b94a7c8ecb45b5af5dfb14ea953';
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pulls/6')) {
        return mockJsonResponse({
          html_url: 'https://github.com/org/repo/pull/6',
          title: 'docs: refresh walkthrough screenshots',
          body: 'Updates 2 screenshot assets and README.',
          state: 'open',
          additions: 4,
          deletions: 4,
          changed_files: 3,
          user: { login: 'dev' },
          base: { repo: { full_name: 'org/repo', id: 42, private: false } },
          head: { sha, repo: { full_name: 'org/repo' } },
        });
      }
      if (url.includes('/files')) {
        return mockJsonResponse([
          {
            filename: 'docs/screenshots/01-home.png',
            status: 'modified',
            additions: 0,
            deletions: 0,
            sha: 'abcdef1234567890fedcba',
          },
          {
            filename: 'docs/screenshots/02-Banner.JPG',
            status: 'added',
            additions: 0,
            deletions: 0,
          },
          {
            filename: 'README.md',
            status: 'modified',
            additions: 2,
            deletions: 1,
            patch: '@@ -10,1 +10,2 @@\n-old caption\n+updated caption\n+more details',
          },
        ]);
      }
      if (url.includes('/check-runs')) {
        return mockJsonResponse({
          check_runs: [{ id: 1, name: 'Test & Build', status: 'completed', conclusion: 'success' }],
        });
      }
      if (url.endsWith('/status')) {
        return mockJsonResponse({ statuses: [] });
      }
      return mockJsonResponse({}, 404);
    };

    const snap = await inspectPullRequest(
      { mode: 'github_live', prUrl: 'https://github.com/org/repo/pull/6', expectedRepoRef: 'org/repo#5' },
      mockFetch
    );
    assert.equal(snap.truncated, false);
    assert.deepEqual(snap.truncationReasons, []);
    assert.equal(snap.files.length, 3);
    assert.equal(snap.files[0].patchMissing, false);
    assert.equal(snap.files[0].isBinary, true);
    assert.match(snap.files[0].patch, /\[binary image modified\] docs\/screenshots\/01-home\.png \(blob abcdef123456\)/);
    assert.match(snap.files[1].patch, /\[binary image added\] docs\/screenshots\/02-Banner\.JPG \(blob unknown\)/);

    const catalog = buildEvidenceCatalog(snap);
    const items = Array.from(catalog.values());
    const pngEvidence = items.find((e) => e.file === 'docs/screenshots/01-home.png');
    const jpgEvidence = items.find((e) => e.file === 'docs/screenshots/02-Banner.JPG');
    const ciEvidence = items.find((e) => e.kind === 'ci');
    assert.ok(pngEvidence, 'PNG binary metadata line must be indexed in evidence catalog');
    assert.ok(jpgEvidence, 'JPG binary metadata line must be indexed in evidence catalog');
    assert.equal(pngEvidence.lineStart, 1);
    assert.ok(ciEvidence);

    // Confirm Live LLM receives non-truncated snapshot and can cite the synthesized image evidence
    const liveRep = await runAiVerification(
      makeBaseCtx({
        overrideEngine: 'live_llm',
        overrideApiKey: 'sk-test-fake',
        overrideBaseUrl: 'https://mock.llm.local/v1',
        overrideModel: 'deepseek-flash',
        targetRepoRef: 'org/repo#5',
        criteria: ['Replace screenshots with fresh captures', 'CI passes'],
        pr: snap,
        fetchImpl: async () =>
          mockJsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: 'Screenshots refreshed and CI green.',
                    promptInjectionDetected: false,
                    injectionFindings: [],
                    criteriaResults: [
                      {
                        id: 'c1',
                        passed: true,
                        evidence: 'Updated PNG and JPG assets confirmed.',
                        evidenceIds: [pngEvidence.evidenceId, jpgEvidence.evidenceId],
                      },
                      {
                        id: 'c2',
                        passed: true,
                        evidence: 'CI passed.',
                        evidenceIds: [ciEvidence.evidenceId],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
      })
    );
    assert.equal(liveRep.outcome, 'PASSED');
    assert.equal(liveRep.score, 100);
    assert.equal(liveRep.criteriaResults[0].evidenceRefs[0]?.file, 'docs/screenshots/01-home.png');
  });

  it('still marks non-image code files without GitHub patch as truncated and holds in NEEDS_REVIEW', async () => {
    const sha = 'fedcba9876543210fedcba9876543210fedcba98';
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/pulls/7')) {
        return mockJsonResponse({
          html_url: 'https://github.com/org/repo/pull/7',
          title: 'feat: huge generated code file',
          body: '',
          state: 'open',
          additions: 5000,
          deletions: 0,
          changed_files: 1,
          user: { login: 'dev' },
          base: { repo: { full_name: 'org/repo', id: 42, private: false } },
          head: { sha, repo: { full_name: 'org/repo' } },
        });
      }
      if (url.includes('/files')) {
        return mockJsonResponse([
          {
            filename: 'src/oversized.ts',
            status: 'modified',
            additions: 5000,
            deletions: 0,
            sha: '111122223333444455556666',
          },
        ]);
      }
      if (url.includes('/check-runs')) {
        return mockJsonResponse({
          check_runs: [{ id: 1, name: 'Test & Build', status: 'completed', conclusion: 'success' }],
        });
      }
      if (url.endsWith('/status')) {
        return mockJsonResponse({ statuses: [] });
      }
      return mockJsonResponse({}, 404);
    };

    const snap = await inspectPullRequest(
      { mode: 'github_live', prUrl: 'https://github.com/org/repo/pull/7', expectedRepoRef: 'org/repo#5' },
      mockFetch
    );
    assert.equal(snap.truncated, true);
    assert.ok(snap.truncationReasons.some((r) => r.includes('src/oversized.ts')));
    assert.equal(snap.files[0].patchMissing, true);

    let llmCalled = false;
    const heldRep = await runAiVerification(
      makeBaseCtx({
        overrideEngine: 'live_llm',
        overrideApiKey: 'sk-test-fake',
        overrideBaseUrl: 'https://mock.llm.local/v1',
        overrideModel: 'deepseek-flash',
        targetRepoRef: 'org/repo#5',
        criteria: ['Implement feature safely'],
        pr: snap,
        fetchImpl: async () => {
          llmCalled = true;
          return mockJsonResponse({}, 500);
        },
      })
    );
    assert.equal(llmCalled, false);
    assert.equal(heldRep.outcome, 'NEEDS_REVIEW');
    assert.equal(heldRep.passed, false);
  });

  it('readView simulates read-only contract calls with synthetic Account(pubkey, "0") without calling getAccount()', async () => {
    let getAccountCalls = 0;
    let simulateCalls = 0;
    let capturedSourceAccount = '';
    let capturedSequence = '';

    const mockServer = {
      getAccount: async () => {
        getAccountCalls += 1;
        throw new Error('Account not found: getAccount must not be called for read-only simulation');
      },
      simulateTransaction: async (tx: { source: string; sequence: string }) => {
        simulateCalls += 1;
        capturedSourceAccount = tx.source;
        capturedSequence = tx.sequence;
        return {
          id: 'sim-1',
          latestLedger: 100,
          result: {
            retval: nativeToScVal(2, { type: 'u64' }),
            auth: [],
          },
        };
      },
    } as unknown as rpc.Server;

    const fakeManifest = {
      contractId: 'CB3KEROZOX75BC3OW5TGPST26JTI7NGYR63KMUH6VNZO2UCDOJWLAACV',
      accounts: {
        sponsor: {
          publicKey: 'GDHV64FF2WEXCWSG77LODBOVLLFGWPMH6ADLGI352D2VIXEQERMAB4F3',
        },
      },
    } as unknown as DeploymentManifest;

    const client = new StellarEscrowClient({
      server: mockServer,
      manifest: fakeManifest,
      keys: null,
    });

    const count = await client.readView('get_bounty_count');
    assert.equal(count, 2n);
    assert.equal(getAccountCalls, 0);
    assert.equal(simulateCalls, 1);
    assert.equal(capturedSourceAccount, 'GDHV64FF2WEXCWSG77LODBOVLLFGWPMH6ADLGI352D2VIXEQERMAB4F3');
    assert.equal(capturedSequence, '1');
  });
});
