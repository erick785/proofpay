export type RoleId = 'maintainer' | 'contributor' | 'arbiter';

export type BountyStatus =
  | 'Open'
  | 'Submitted'
  | 'VerifiedPassed'
  | 'VerifiedFailed'
  | 'Disputed'
  | 'Released'
  | 'Refunded'
  | 'Cancelled'
  | 'Unknown';

export type CiState = 'passing' | 'failing' | 'pending' | 'no_checks' | 'unknown';
export type VerificationOutcome = 'PASSED' | 'FAILED' | 'NEEDS_REVIEW';
export type SigningMethod =
  | 'webauthn_browser'
  | 'webcrypto_demo'
  | 'server_demo_passkey'
  | 'stellar_local_demo'
  | 'permissionless_sponsor'
  | 'verifier_oracle';

export interface DiffLine {
  lineNumber: number | null;
  oldLineNumber: number | null;
  type: 'add' | 'del' | 'ctx' | 'hunk';
  text: string;
}

export interface PrFileChange {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
  patchMissing?: boolean;
  isBinary?: boolean;
  lines: DiffLine[];
}

export interface PrCheckRun {
  id: string;
  name: string;
  status: string;
  conclusion: string;
  source: 'check_run' | 'commit_status' | 'demo_preset';
  url?: string;
}

export interface PullRequestSnapshot {
  source: 'github_live' | 'demo_preset';
  presetId?: string;
  prUrl: string;
  baseRepo: string;
  baseRepoId?: number;
  headRepo: string;
  isFork: boolean;
  prNumber: number;
  title: string;
  body: string;
  author: string;
  commitSha: string;
  state: string;
  changedFilesTotal: number;
  changedFilesFetched: number;
  truncated: boolean;
  truncationReasons: string[];
  additions: number;
  deletions: number;
  files: PrFileChange[];
  checks: PrCheckRun[];
  ciState: CiState;
  ciPassing: boolean;
  snapshotHash: string;
  fetchedAt: string;
}

export interface EvidenceRef {
  evidenceId: string;
  kind: 'diff' | 'ci';
  file?: string;
  lineStart?: number;
  lineEnd?: number;
  snippet?: string;
  checkName?: string;
  checkConclusion?: string;
  checkUrl?: string;
}

export interface CriterionEvaluation {
  id: string;
  criterion: string;
  passed: boolean;
  status: 'passed' | 'failed' | 'needs_review';
  evidence: string;
  evidenceRefs: EvidenceRef[];
}

export interface VerificationReport {
  version: 2;
  schemaVersion: 'proofpay.report.v2';
  network: string;
  contractId: string;
  bountyId: number;
  round: number;
  repo: string;
  prUrl: string;
  prSource: 'github_live' | 'demo_preset';
  commitSha: string;
  recipient: string;
  criteriaHash: string;
  snapshotHash: string;
  engineMode: 'live_llm' | 'deterministic';
  engineLabel: 'LIVE LLM' | 'DETERMINISTIC DEMO';
  model: string;
  fallbackReason?: string;
  outcome: VerificationOutcome;
  passed: boolean;
  score: number;
  summary: string;
  promptInjectionDetected: boolean;
  injectionFindings: string[];
  ciStatus: CiState;
  criteriaResults: CriterionEvaluation[];
  evaluatedAt: string;
}

export interface RoundSummary {
  round: number;
  prUrl: string;
  commitSha: string;
  outcome: string;
  score: number | null;
  reportSha256Hex: string | null;
  submittedAt: string;
  verifiedAt?: string;
}

export interface TxReceipt {
  action: string;
  txHash: string;
  innerTxHash?: string;
  ledger: number;
  explorerUrl: string;
  sponsoredBy?: string;
  signingMethod?: SigningMethod;
  viaPasskey?: boolean;
  feeChargedStroops?: string;
  timestamp: string;
}

export interface BountyItem {
  id: number;
  title: string;
  description: string;
  repoRef: string;
  repoId?: number;
  issueUrl: string;
  importedFromGitHub?: boolean;
  tokenSymbol: 'XLM' | 'USDC' | 'UNKNOWN';
  tokenAddress: string;
  amountDisplay: string;
  amountStroops: string;
  status: BountyStatus;
  needsReviewReason?: string;
  maintainer: string;
  contributor: string | null;
  arbiter: string;
  criteria: string[];
  criteriaMissingLocal?: boolean;
  criteriaHashHex: string;
  submissionDeadline: number;
  reviewDeadline: number;
  challengeWindowSecs: number;
  challengeDeadline: number;
  disputeWindowSecs: number;
  disputeDeadline: number;
  prRef: string;
  commitSha: string;
  submissionCount: number;
  verdictScore: number;
  reportSha256Hex: string | null;
  reportRef: string;
  passkeyEnabled: boolean;
  passkeyPubKeyHex: string | null;
  passkeyFingerprint?: string;
  passkeySource?: 'webauthn_browser' | 'webcrypto_demo' | 'server_demo_passkey';
  passkeyNonce: number;
  disputeReason?: string;
  disputeReasonHashHex: string | null;
  disputedViaPasskey: boolean;
  disputeSigningMethod?: SigningMethod;
  resolutionNote?: string;
  resolutionHashHex: string | null;
  latestPr?: PullRequestSnapshot;
  latestReport?: VerificationReport;
  roundsSummary?: RoundSummary[];
  txHistory: TxReceipt[];
  createdAt: number;
  verifiedAt: number;
  settledAt: number;
}

export interface OnChainEventItem {
  id: string;
  type: string;
  bountyId: number | null;
  txHash: string;
  ledger: number;
  ledgerClosedAt: string;
  explorerUrl: string;
  data: Record<string, unknown>;
}

export interface HealthData {
  ok: boolean;
  contractVersion: string;
  network: string;
  rpcUrl: string | null;
  rpcReachable: boolean;
  latestLedger: number | null;
  chainTimeSecs: number;
  canSign: boolean;
  contractId: string | null;
  contractExplorerUrl: string | null;
  wasmSha256: string | null;
  ttl: {
    checkedAtLedger: number;
    instanceLiveUntilLedger: number | null;
    wasmLiveUntilLedger: number | null;
    estimatedDaysRemaining: number | null;
  } | null;
  stellarRegistry: {
    packageName: string;
    contractAlias?: string;
    channel: string;
    channelDisclosure?: string;
    version: string;
    verifiedContractId: string;
    verifiedWasmHash: string;
    publishHashTx: { txHash: string; ledger: number; explorerUrl: string } | null;
    registerContractTx: { txHash: string; ledger: number; explorerUrl: string } | null;
  } | null;
  tokens: Record<'XLM' | 'USDC', { symbol: 'XLM' | 'USDC'; name: string; contractId: string; explorerUrl: string }> | null;
  accounts: {
    maintainer: {
      name: string;
      publicKey: string;
      explorerUrl: string;
      defaultPasskeyPubKeyHex?: string;
      defaultPasskeyFingerprint?: string;
    };
    contributor: { name: string; publicKey: string; explorerUrl: string };
    verifier: { name: string; publicKey: string; explorerUrl: string };
    arbiter: { name: string; publicKey: string; explorerUrl: string };
    sponsor: { name: string; publicKey: string; explorerUrl: string };
  } | null;
  balances: Record<string, { XLM: string | null; USDC: string | null }>;
  verifier: {
    mode: 'live_llm' | 'deterministic';
    label: 'LIVE LLM' | 'DETERMINISTIC DEMO';
    model: string;
    misconfigured?: boolean;
    honestDisclosure: string;
  };
}

export interface ImportedGitHubIssue {
  source: 'github_live';
  issueUrl: string;
  repoFullName: string;
  repoRef: string;
  repoId: number;
  issueNumber: number;
  title: string;
  body: string;
  labels: string[];
  author: string;
  suggestedCriteria: string[];
  extractedFromChecklist: boolean;
  fetchedAt: string;
}

export interface ReportIntegrityResult {
  bountyId: number;
  round: number;
  status: 'MATCH_VERIFIED' | 'MISMATCH' | 'MISSING_LOCAL_REPORT';
  verified: boolean;
  offChainSha256?: string;
  onChainSha256: string | null;
  comparedAgainst?: string;
  contractId?: string;
  reportRef?: string;
  checkedAt?: string;
  error?: string;
}

export interface LedgerData {
  filter: 'all' | 'maintainer' | 'contributor';
  count: number;
  assets: Record<string, { locked: string; paidOut: string; received: string; refunded: string }>;
  rows: Array<{
    bountyId: number;
    title: string;
    repoRef: string;
    tokenSymbol: string;
    amountDisplay: string;
    status: BountyStatus;
    maintainer: string;
    contributor: string | null;
    latestTx: { action: string; txHash: string; explorerUrl: string; timestamp: string } | null;
  }>;
  events: OnChainEventItem[];
  lastSyncedLedger?: number;
  lastSyncedAt?: string;
  retentionGapDetected?: boolean;
}

export interface WebAuthnAssertionPayload {
  authenticatorDataHex: string;
  clientDataJsonHex: string;
  signatureHex: string;
}
