import type {
  BountyItem,
  HealthData,
  ImportedGitHubIssue,
  LedgerData,
  OnChainEventItem,
  PullRequestSnapshot,
  ReportIntegrityResult,
  RoleId,
  SigningMethod,
  VerificationReport,
  WebAuthnAssertionPayload,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export interface ApiTxReceipt {
  txHash: string;
  ledger?: number;
  explorerUrl: string;
  sponsoredBy?: string;
  viaPasskey?: boolean;
}

async function request<T>(path: string, init?: RequestInit, role?: RoleId): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init?.headers as Record<string, string>) || {}),
  };
  if (role) {
    headers['X-ProofPay-Role'] = role;
  }

  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  getHealth: () => request<HealthData>('/api/health'),
  listBounties: () => request<{ bounties: BountyItem[] }>('/api/bounties'),
  getBounty: (id: number) =>
    request<{
      bounty: BountyItem;
      events: OnChainEventItem[];
      claimedPresets?: Record<string, boolean>;
      eventMeta?: { lastSyncedLedger?: number; lastSyncedAt?: string; retentionGapDetected?: boolean };
    }>(`/api/bounties/${id}`),
  listEvents: () =>
    request<{
      events: OnChainEventItem[];
      lastSyncedLedger?: number;
      lastSyncedAt?: string;
      retentionGapDetected?: boolean;
      warning?: string;
    }>('/api/events'),
  getLedger: (roleFilter: 'all' | 'maintainer' | 'contributor') =>
    request<LedgerData>(`/api/ledger?role=${roleFilter}`),

  importGitHubIssue: (issueUrl: string) =>
    request<{ issue: ImportedGitHubIssue }>('/api/github/import-issue', {
      method: 'POST',
      body: JSON.stringify({ issueUrl }),
    }),

  createBounty: (
    role: RoleId,
    payload: {
      title: string;
      description: string;
      repoRef: string;
      repoId?: number;
      issueUrl: string;
      importedFromGitHub?: boolean;
      tokenSymbol: 'XLM' | 'USDC';
      amount: string;
      criteria: string[];
      submissionWindowSecs: number;
      reviewWindowSecs: number;
      challengeWindowSecs: number;
      disputeWindowSecs: number;
      bindPasskey: boolean;
      passkeyPubKeyHex?: string;
      passkeySource?: 'webauthn_browser' | 'webcrypto_demo' | 'server_demo_passkey';
    }
  ) =>
    request<{
      bounty: BountyItem;
      tx: ApiTxReceipt;
    }>('/api/bounties', { method: 'POST', body: JSON.stringify(payload) }, role),

  rotatePasskey: (
    role: RoleId,
    id: number,
    passkeyPubKeyHex: string,
    passkeySource: 'webauthn_browser' | 'webcrypto_demo'
  ) =>
    request<{ bounty: BountyItem; tx: ApiTxReceipt }>(
      `/api/bounties/${id}/rotate-passkey`,
      { method: 'POST', body: JSON.stringify({ passkeyPubKeyHex, passkeySource }) },
      role
    ),

  submitWork: (
    role: RoleId,
    id: number,
    payload:
      | { mode: 'github_live'; prUrl: string }
      | {
          mode: 'demo_preset';
          presetId:
            | 'eurc-valid-pr'
            | 'passkey-valid-pr'
            | 'indexer-valid-pr'
            | 'prompt-injection-pr'
            | 'lazy-unrelated-pr';
          freshDemoVariant?: boolean;
        }
  ) =>
    request<{ bounty: BountyItem; tx: ApiTxReceipt }>(
      `/api/bounties/${id}/submit`,
      { method: 'POST', body: JSON.stringify(payload) },
      role
    ),

  runVerification: (id: number) =>
    request<{
      bounty: BountyItem;
      report: VerificationReport;
      reportSha256Hex: string;
      heldForReview: boolean;
      tx: ApiTxReceipt | null;
    }>(`/api/bounties/${id}/verify`, { method: 'POST' }),

  getRoundReport: (id: number, round: number) =>
    request<{
      bountyId: number;
      round: number;
      pr?: PullRequestSnapshot;
      report: VerificationReport;
      reportSha256Hex: string;
      verdictTxHash?: string;
    }>(`/api/bounties/${id}/reports/${round}`),

  verifyReportIntegrity: async (id: number, round?: number): Promise<ReportIntegrityResult> => {
    const res = await fetch(`/api/bounties/${id}/verify-report${round ? `?round=${round}` : ''}`, {
      headers: { 'Content-Type': 'application/json' },
    });
    const data = (await res.json().catch(() => ({}))) as ReportIntegrityResult & { error?: string };
    if (res.status === 404 && data?.status === 'MISSING_LOCAL_REPORT') {
      return data;
    }
    if (!res.ok) {
      throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
    }
    return data;
  },

  getDisputeChallenge: (role: RoleId, id: number, reason: string) =>
    request<{
      bountyId: number;
      reasonHashHex: string;
      challengeHex: string;
      challengeBase64Url: string;
    }>(`/api/bounties/${id}/dispute/challenge`, { method: 'POST', body: JSON.stringify({ reason }) }, role),

  disputeBounty: (
    role: RoleId,
    id: number,
    payload: {
      reason: string;
      signingMethod: Extract<
        SigningMethod,
        'webauthn_browser' | 'webcrypto_demo' | 'server_demo_passkey' | 'stellar_local_demo'
      >;
      assertion?: WebAuthnAssertionPayload;
    }
  ) =>
    request<{
      bounty: BountyItem;
      tx: ApiTxReceipt;
    }>(`/api/bounties/${id}/dispute`, { method: 'POST', body: JSON.stringify(payload) }, role),

  resolveDispute: (
    role: RoleId,
    id: number,
    payload: { releaseToContributor: boolean; note: string }
  ) =>
    request<{ bounty: BountyItem; tx: ApiTxReceipt }>(
      `/api/bounties/${id}/resolve`,
      { method: 'POST', body: JSON.stringify(payload) },
      role
    ),

  finalizeRelease: (id: number) =>
    request<{ bounty: BountyItem; tx: ApiTxReceipt }>(
      `/api/bounties/${id}/finalize`,
      { method: 'POST' }
    ),

  claimTimeout: (id: number) =>
    request<{ bounty: BountyItem; tx: ApiTxReceipt }>(
      `/api/bounties/${id}/claim-timeout`,
      { method: 'POST' }
    ),

  cancelBounty: (role: RoleId, id: number) =>
    request<{ bounty: BountyItem; tx: ApiTxReceipt }>(
      `/api/bounties/${id}/cancel`,
      { method: 'POST' },
      role
    ),
};
