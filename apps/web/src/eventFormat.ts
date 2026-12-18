import type { OnChainEventItem } from './types';

export interface FormattedEventDisplay {
  badge: string;
  detail: string;
  badgeClass: string;
}

export function formatStroopsHuman(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  try {
    const val = BigInt(String(raw));
    const abs = val < 0n ? -val : val;
    const whole = abs / 10_000_000n;
    const frac = (abs % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
    return frac ? `${whole.toLocaleString()}.${frac}` : whole.toLocaleString();
  } catch {
    return String(raw);
  }
}

export function formatOnChainEvent(
  ev: OnChainEventItem,
  opts?: {
    bountyTokenMap?: Record<number, string>;
    tokenAddressMap?: Record<string, string>;
  }
): FormattedEventDisplay {
  const type = ev.type.toLowerCase();
  const data = ev.data || {};

  const resolveToken = (): string => {
    const addr = data.token_address ? String(data.token_address) : '';
    if (addr && opts?.tokenAddressMap?.[addr]) return opts.tokenAddressMap[addr];
    if (ev.bountyId !== null && opts?.bountyTokenMap?.[ev.bountyId]) {
      return opts.bountyTokenMap[ev.bountyId];
    }
    return 'tokens';
  };

  const amountHuman = data.amount !== undefined ? formatStroopsHuman(data.amount) : '';
  const tokenSym = resolveToken();
  const amountPhrase = amountHuman ? `${amountHuman} ${tokenSym}` : '';

  if (type.includes('bounty_created')) {
    return {
      badge: 'Bounty Funded',
      detail: amountPhrase ? `${amountPhrase} Locked` : 'Escrow Funded',
      badgeClass: 'bg-sky-500/15 text-sky-200 ring-sky-400/35',
    };
  }

  if (type.includes('work_submitted')) {
    const round = data.submission_count !== undefined ? `Round #${data.submission_count}` : 'PR Anchored';
    const commit = data.commit_sha ? ` · ${String(data.commit_sha).slice(0, 7)}` : '';
    return {
      badge: 'PR Submitted',
      detail: `${round}${commit}`,
      badgeClass: 'bg-violet-500/15 text-violet-200 ring-violet-400/35',
    };
  }

  if (type.includes('verdict_recorded')) {
    const passed = Boolean(data.passed);
    const score = data.score !== undefined ? `${data.score}/100` : '';
    const round = data.submission_count !== undefined ? `Round #${data.submission_count}` : '';
    return {
      badge: passed ? `AI Passed${score ? ` (${score})` : ''}` : `AI Rejected${score ? ` (${score})` : ''}`,
      detail: [round, 'SHA-256 anchored'].filter(Boolean).join(' · '),
      badgeClass: passed
        ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35'
        : 'bg-rose-500/15 text-rose-200 ring-rose-400/35',
    };
  }

  if (type.includes('bounty_disputed')) {
    const viaPasskey = Boolean(data.via_passkey);
    return {
      badge: viaPasskey ? 'Disputed via Passkey (secp256r1)' : 'Disputed (Stellar Auth)',
      detail: 'Frozen for Arbiter',
      badgeClass: 'bg-amber-500/15 text-amber-200 ring-amber-400/35',
    };
  }

  if (type.includes('dispute_resolved')) {
    const toContributor = Boolean(data.release_to_contributor);
    return {
      badge: toContributor ? 'Arbiter Released' : 'Arbiter Refunded',
      detail: amountPhrase
        ? `${amountPhrase} → ${toContributor ? 'Bob' : 'Alice'}`
        : toContributor
          ? 'Released to Contributor'
          : 'Refunded to Maintainer',
      badgeClass: toContributor
        ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35'
        : 'bg-white/[0.07] text-slate-200 ring-white/15',
    };
  }

  if (type.includes('bounty_released')) {
    return {
      badge: 'Auto-Released',
      detail: amountPhrase ? `${amountPhrase} → Bob` : 'Permissionless payout settled',
      badgeClass: 'bg-teal-500/15 text-teal-200 ring-teal-400/35',
    };
  }

  if (type.includes('bounty_cancelled')) {
    return {
      badge: 'Cancelled',
      detail: amountPhrase ? `${amountPhrase} Refunded → Alice` : 'Refunded to Maintainer',
      badgeClass: 'bg-white/[0.07] text-slate-300 ring-white/15',
    };
  }

  if (type.includes('bounty_timed_out')) {
    const reason = data.reason ? String(data.reason).replace(/_/g, ' ') : 'deadline reached';
    return {
      badge: 'Timed Out',
      detail: amountPhrase ? `${amountPhrase} Refunded (${reason})` : `Refunded (${reason})`,
      badgeClass: 'bg-amber-500/15 text-amber-200 ring-amber-400/35',
    };
  }

  if (type.includes('passkey_rotated')) {
    const nonce = data.new_nonce !== undefined ? `Nonce #${data.new_nonce}` : 'Key updated';
    return {
      badge: 'Passkey Rotated',
      detail: nonce,
      badgeClass: 'bg-cyan-500/15 text-cyan-200 ring-cyan-400/35',
    };
  }

  return {
    badge: ev.type.replace(/_/g, ' '),
    detail: amountPhrase || 'On-chain contract event',
    badgeClass: 'bg-white/[0.07] text-slate-300 ring-white/15',
  };
}
