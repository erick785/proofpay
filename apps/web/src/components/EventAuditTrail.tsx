import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import { formatOnChainEvent } from '../eventFormat';
import type { OnChainEventItem, TxReceipt } from '../types';

interface EventAuditTrailProps {
  events: OnChainEventItem[];
  txHistory?: TxReceipt[];
  bountyTokenMap?: Record<number, string>;
  tokenAddressMap?: Record<string, string>;
  loading?: boolean;
  lastSyncedLedger?: number;
  retentionGapDetected?: boolean;
  onRefresh?: () => void;
  title?: string;
  showBountyNumber?: boolean;
  /** When set, shows only the first N events initially with a "Show all N events" toggle. */
  initialVisibleCount?: number;
}

export const EventAuditTrail: React.FC<EventAuditTrailProps> = ({
  events,
  txHistory = [],
  bountyTokenMap,
  tokenAddressMap,
  loading = false,
  lastSyncedLedger,
  retentionGapDetected = false,
  onRefresh,
  title = 'On-Chain Events',
  showBountyNumber = true,
  initialVisibleCount,
}) => {
  const [expanded, setExpanded] = useState(false);
  const showFallbackReceipts = events.length === 0 && txHistory.length > 0;
  const canCollapse = Boolean(initialVisibleCount && events.length > initialVisibleCount);
  const visibleEvents =
    canCollapse && !expanded && initialVisibleCount ? events.slice(0, initialVisibleCount) : events;

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#0B0918]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Activity className="h-4 w-4 text-violet-300" />
          <h3 className="text-xs font-bold text-white">{title}</h3>
          <span className="rounded-full bg-white/[0.07] px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-300 tabular-nums">
            {showFallbackReceipts ? `${txHistory.length} receipts` : `${events.length}`}
          </span>
          {lastSyncedLedger && (
            <span className="font-mono text-[10px] text-slate-400">
              Synced #{lastSyncedLedger.toLocaleString()}
            </span>
          )}
        </div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-white/[0.08] hover:text-white"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Sync
          </button>
        )}
      </div>

      {retentionGapDetected && (
        <div className="flex items-center gap-2 border-b border-amber-400/25 bg-amber-500/10 px-4 py-2 text-[11px] text-amber-200">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
          RPC retention gap detected; showing cursor-persisted archive merged with latest window.
        </div>
      )}

      {events.length === 0 && txHistory.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-400">
          No on-chain contract events indexed yet.
        </div>
      ) : showFallbackReceipts ? (
        <div className="divide-y divide-white/[0.06]">
          {txHistory.map((tx, idx) => (
            <div
              key={`${tx.txHash}-${idx}`}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-white/[0.07] px-2.5 py-0.5 text-[11px] font-semibold text-slate-200 ring-1 ring-white/15">
                  {tx.action}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  Ledger #{tx.ledger.toLocaleString()}
                </span>
                <a
                  href={tx.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-0.5 font-mono text-[11px] font-medium text-sky-300 ring-1 ring-white/10 hover:bg-violet-500/15 hover:text-sky-200"
                >
                  {tx.txHash.slice(0, 8)}…{tx.txHash.slice(-5)}
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="divide-y divide-white/[0.06]">
            {visibleEvents.map((ev) => {
              const fmt = formatOnChainEvent(ev, { bountyTokenMap, tokenAddressMap });
              return (
                <div
                  key={ev.id}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 transition hover:bg-white/[0.03]"
                >
                  <div className="flex min-w-0 items-center gap-2 text-xs">
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${fmt.badgeClass}`}
                    >
                      {fmt.badge}
                    </span>
                    {showBountyNumber && ev.bountyId !== null && (
                      <span className="shrink-0 font-mono text-[11px] font-semibold text-slate-400">
                        #{ev.bountyId}
                      </span>
                    )}
                    <span className="truncate text-xs font-medium text-slate-200" title={fmt.detail}>
                      {fmt.detail}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                      #{ev.ledger.toLocaleString()}
                    </span>
                    <a
                      href={ev.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-0.5 font-mono text-[11px] font-medium text-sky-300 ring-1 ring-white/10 hover:bg-violet-500/15 hover:text-sky-200"
                    >
                      {ev.txHash.slice(0, 8)}…{ev.txHash.slice(-5)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
          {canCollapse && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              className="flex w-full items-center justify-center gap-1.5 border-t border-white/[0.08] bg-white/[0.03] px-4 py-2.5 text-xs font-semibold text-violet-300 transition hover:bg-violet-500/10 hover:text-violet-200"
            >
              {expanded ? (
                <>
                  Show fewer
                  <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Show all {events.length} events
                  <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          )}
        </>
      )}
    </div>
  );
};
