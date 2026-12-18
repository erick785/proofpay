export type TxPhase = 'signing' | 'confirming' | 'confirmed' | 'held' | 'error';

export interface FriendlyTxError {
  badge: string;
  title: string;
  reason: string;
  action: string;
}

export interface TxNextAction {
  label: string;
  onClick: () => void;
}

export interface TxTrackerState {
  id: number;
  title: string;
  signerLabel: string;
  confirmingLabel: string;
  confirmingSubtext: string;
  phase: TxPhase;
  startedAtMs: number;
  finishedAtMs?: number;
  ledger?: number;
  txHash?: string;
  explorerUrl?: string;
  confirmedHeadline?: string;
  nextStepHint?: string;
  nextStepAction?: TxNextAction;
  errorInfo?: FriendlyTxError;
}

export interface StartTxOptions {
  title: string;
  signerLabel: string;
  confirmingLabel?: string;
  confirmingSubtext?: string;
  /** When true, caller invokes markConfirming() once an interactive prompt (e.g. WebAuthn) finishes. */
  manualConfirmingStep?: boolean;
}

export interface SucceedTxOptions {
  ledger?: number;
  txHash?: string;
  explorerUrl?: string;
  confirmedHeadline?: string;
  heldForReview?: boolean;
  nextStepHint?: string;
  nextStepAction?: TxNextAction;
}

export interface TxTrackerController {
  start: (opts: StartTxOptions) => number;
  markConfirming: (id: number, confirmingLabel?: string) => void;
  succeed: (id: number, opts?: SucceedTxOptions) => void;
  fail: (id: number, err: unknown) => void;
  dismiss: () => void;
}

function cleanRawMessage(err: unknown): { message: string; status?: number } {
  let message = '';
  let status: number | undefined;
  if (err && typeof err === 'object') {
    const rec = err as { message?: unknown; status?: unknown; name?: unknown };
    if (typeof rec.status === 'number') status = rec.status;
    if (typeof rec.message === 'string') message = rec.message;
    else if (typeof rec.name === 'string') message = rec.name;
  } else if (typeof err === 'string') {
    message = err;
  }

  // Strip accidental JSON wrappers or stack traces
  const trimmed = message.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: string; message?: string };
      if (parsed.error) message = parsed.error;
      else if (parsed.message) message = parsed.message;
    } catch {
      // keep trimmed string
    }
  }
  const firstLine = message.split('\n')[0].trim();
  return { message: firstLine || 'An unexpected error occurred.', status };
}

export function formatFriendlyTxError(err: unknown): FriendlyTxError {
  const { message, status } = cleanRawMessage(err);
  const lower = message.toLowerCase();

  if (
    status === 422 ||
    lower.includes('repository mismatch') ||
    lower.includes('repo id mismatch') ||
    lower.includes('cross-repo')
  ) {
    return {
      badge: 'Blocked Pre-Chain',
      title: 'PR belongs to a different repository',
      reason:
        'ProofPay verifies repository identity before touching Stellar so unrelated PRs cannot be submitted for this bounty.',
      action:
        'Paste a PR URL from this bounty’s target repository, or pick one of the matching demo presets.',
    };
  }

  if (
    lower.includes('notallowederror') ||
    lower.includes('aborterror') ||
    (lower.includes('passkey') && (lower.includes('cancel') || lower.includes('abort'))) ||
    (lower.includes('webauthn') && (lower.includes('cancel') || lower.includes('abort')))
  ) {
    return {
      badge: 'Cancelled',
      title: 'Passkey signature was cancelled',
      reason:
        'You dismissed the browser Passkey prompt. No signature was produced and ProofPay did not fall back to another key.',
      action: 'Click Dispute with Passkey again whenever you are ready to approve.',
    };
  }

  if (status === 403 || lower.includes('requires role') || lower.includes('x-proofpay-role')) {
    return {
      badge: 'Wrong Role',
      title: 'Action requires a different demo role',
      reason: 'Each escrow step is restricted to the matching role (Alice, Bob, or Carol).',
      action: 'Use the role switcher in the top bar or the 1-click banner button and retry.',
    };
  }

  if (
    lower.includes('alreadyused') ||
    lower.includes('duplicate') ||
    lower.includes('already claimed') ||
    lower.includes('already submitted')
  ) {
    return {
      badge: 'Duplicate Blocked',
      title: 'PR or commit was already used',
      reason:
        'The Soroban contract blocks reusing the same PR or commit SHA across passing payouts.',
      action: 'Push a fresh commit or submit a different pull request.',
    };
  }

  if (lower.includes('read-only') || lower.includes('cansign') || lower.includes('keys.json')) {
    return {
      badge: 'Read-Only Mode',
      title: 'No local Testnet signing keys found',
      reason: 'This server is running in read-only inspection mode without funded local accounts.',
      action: 'Run npm run deploy:testnet once, then restart npm run dev to enable writes.',
    };
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('econnrefused') ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  ) {
    return {
      badge: 'Connection Issue',
      title: 'Could not confirm with Stellar Testnet',
      reason: 'The local API or Stellar Testnet RPC did not answer in time.',
      action: 'Confirm npm run dev is running and retry in a few seconds.',
    };
  }

  if (lower.includes('demo preset') && lower.includes('github')) {
    return {
      badge: 'Blocked Pre-Chain',
      title: 'Demo presets are disabled on imported GitHub issues',
      reason: 'Bounties imported from a real GitHub issue only accept real public PRs from that repo.',
      action: 'Paste a matching public GitHub PR URL instead.',
    };
  }

  if (lower.includes('github') || status === 404 || lower.includes('private') || lower.includes('closed')) {
    return {
      badge: 'GitHub Check',
      title: 'Could not use that GitHub link',
      reason: message.length > 180 ? `${message.slice(0, 177)}…` : message,
      action: 'Make sure the URL points to an open, public GitHub repository and try again.',
    };
  }

  if (lower.includes('challenge window') || lower.includes('too early')) {
    return {
      badge: 'Not Ready Yet',
      title: 'Challenge window is still active',
      reason: 'Funds stay protected until the maintainer challenge countdown reaches 0 seconds.',
      action: 'Wait for the countdown bar to finish, then click Release Funds.',
    };
  }

  if (lower.includes('passkey')) {
    return {
      badge: 'Passkey Required',
      title: 'Passkey could not sign this request',
      reason: message.length > 180 ? `${message.slice(0, 177)}…` : message,
      action: 'Open Testnet · Demo in the top bar to register or check your browser Passkey.',
    };
  }

  const concise = message.length > 180 ? `${message.slice(0, 177)}…` : message;
  return {
    badge: status ? `Blocked (${status})` : 'Action Blocked',
    title: 'Transaction could not be completed',
    reason: concise,
    action: 'Review the active role and inputs, then try again.',
  };
}
