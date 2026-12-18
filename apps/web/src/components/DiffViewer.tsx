import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  MessageSquareQuote,
  XCircle,
} from 'lucide-react';
import type { PullRequestSnapshot } from '../types';

interface DiffViewerProps {
  pr: PullRequestSnapshot;
  highlightTarget?: { file: string; line: number } | null;
  onQuoteLine?: (citation: string) => void;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  pr,
  highlightTarget,
  onQuoteLine,
}) => {
  const [selectedFile, setSelectedFile] = useState<string>(pr.files[0]?.filename || '');
  const scrollBoxRef = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (highlightTarget?.file) {
      setSelectedFile(highlightTarget.file);
      requestAnimationFrame(() => {
        const container = scrollBoxRef.current;
        const el = document.getElementById(
          `diff-line-${highlightTarget.file}-${highlightTarget.line}`
        );
        if (container && el) {
          const top = el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
          container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        }
      });
    } else if (pr.files.length > 0 && !pr.files.some((f) => f.filename === selectedFile)) {
      setSelectedFile(pr.files[0].filename);
    }
  }, [highlightTarget, pr.files]);

  const activeFile = pr.files.find((f) => f.filename === selectedFile) || pr.files[0];

  const totalChecks = pr.checks.length;
  const passedChecks = pr.checks.filter((ck) => ck.conclusion === 'success').length;
  const failedChecks = pr.checks.filter(
    (ck) => ck.status === 'completed' && ck.conclusion !== 'success' && ck.conclusion !== 'pending'
  );
  const pendingChecks = pr.checks.filter(
    (ck) => ck.status !== 'completed' || ck.conclusion === 'pending'
  );
  const allChecksPassed = totalChecks > 0 && passedChecks === totalChecks;
  const hasFailingCheck = failedChecks.length > 0;
  const ciTooltip =
    totalChecks > 0
      ? pr.checks.map((ck) => `${ck.name}: ${ck.conclusion}`).join('\n')
      : `CI Status: ${pr.ciState.toUpperCase()} (auto-pass disabled without passing checks)`;

  const ciBadge = (
    <span
      title={ciTooltip}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ring-1 ${
        allChecksPassed
          ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-400/35'
          : hasFailingCheck
            ? 'bg-rose-500/15 text-rose-200 ring-rose-400/35'
            : 'bg-amber-500/15 text-amber-200 ring-amber-400/35'
      }`}
    >
      {allChecksPassed ? (
        <>
          <CheckCircle2 className="h-3 w-3" />
          {passedChecks}/{totalChecks} CI Passed
        </>
      ) : hasFailingCheck ? (
        <>
          <XCircle className="h-3 w-3" />
          {failedChecks.length}/{totalChecks} CI Failed
        </>
      ) : totalChecks > 0 ? (
        <>
          <Clock className="h-3 w-3" />
          {pendingChecks.length}/{totalChecks} CI Pending
        </>
      ) : (
        <>
          <Clock className="h-3 w-3" />
          CI: {pr.ciState.toUpperCase()}
        </>
      )}
    </span>
  );

  const hasMultipleFiles = pr.files.length > 1;

  return (
    <div className="overflow-hidden rounded-2xl border border-violet-400/25 bg-[#05040D] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
      {/* Slim PR & File Header */}
      <div className="border-b border-white/[0.08] bg-[#0D0B1C]/95">
        {/* Row 1: PR badge + title + diff delta + source/commit link */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 ${
            hasMultipleFiles || !activeFile ? 'border-b border-white/[0.07]' : ''
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-violet-300" />
            <span className="shrink-0 font-mono text-[11px] font-bold text-white">
              PR #{pr.prNumber}
            </span>
            <span
              className="truncate text-xs font-medium text-slate-200"
              title={`${pr.title} · @${pr.author}${pr.isFork ? ` · Fork (${pr.headRepo})` : ''}`}
            >
              {pr.title}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2 font-mono text-[11px]">
            <span className="tabular-nums">
              <span className="font-semibold text-emerald-300">+{pr.additions}</span>
              <span className="mx-0.5 text-slate-600">/</span>
              <span className="font-semibold text-rose-300">-{pr.deletions}</span>
            </span>
            <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300 ring-1 ring-white/10">
              LIVE GITHUB
            </span>
            <a
              href={pr.prUrl}
              target="_blank"
              rel="noreferrer"
              title={`${pr.baseRepo}@${pr.commitSha} · @${pr.author} · ${pr.changedFilesFetched}/${pr.changedFilesTotal} files`}
              className="inline-flex items-center gap-1 font-medium text-sky-300 hover:text-sky-200 hover:underline"
            >
              {pr.commitSha.slice(0, 7)}
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        {/* Row 2: Multi-file picker tabs + CI Pill (hidden when PR has <= 1 file) */}
        {hasMultipleFiles ? (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#090715] px-3 py-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {pr.files.map((f) => {
                const active = f.filename === activeFile?.filename;
                const base = f.filename.split('/').pop() || f.filename;
                const duplicateBase =
                  pr.files.filter((x) => (x.filename.split('/').pop() || x.filename) === base)
                    .length > 1;
                const shortLabel = duplicateBase ? f.filename.split('/').slice(-2).join('/') : base;
                return (
                  <button
                    key={f.filename}
                    type="button"
                    title={f.filename}
                    onClick={() => setSelectedFile(f.filename)}
                    className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] transition ${
                      active
                        ? 'orbital-dock-active font-semibold text-white'
                        : 'border border-transparent text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                    }`}
                  >
                    {shortLabel} <span className="text-emerald-300">+{f.additions}</span>
                  </button>
                );
              })}
            </div>

            {ciBadge}
          </div>
        ) : !activeFile ? (
          <div className="flex items-center justify-end bg-[#090715] px-3 py-1.5">{ciBadge}</div>
        ) : null}

        {/* Expand failing CI checks ONLY when any check failed */}
        {hasFailingCheck && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-rose-400/25 bg-rose-500/10 px-3.5 py-1.5">
            {failedChecks.map((ck) => (
              <span
                key={ck.id}
                className="inline-flex items-center gap-1 rounded bg-[#090714] px-2 py-0.5 font-mono text-[10px] font-medium text-rose-200 ring-1 ring-rose-400/35"
              >
                <XCircle className="h-3 w-3" />
                {ck.name}: {ck.conclusion}
              </span>
            ))}
          </div>
        )}

        {pr.truncated && (
          <div className="flex items-start gap-1.5 border-t border-amber-400/25 bg-amber-500/10 px-3.5 py-1.5 text-[11px] text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>Incomplete diff ({pr.truncationReasons.join(' ')}) — held in Needs Review.</span>
          </div>
        )}
      </div>

      {/* Active File Full Path Bar (carries CI badge inline for single-file PRs) */}
      {activeFile && (
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-[#070512] px-3.5 py-1.5 font-mono text-[11px] text-slate-400">
          <span className="truncate text-slate-300">{activeFile.filename}</span>
          <div className="flex shrink-0 items-center gap-2.5">
            <span className="text-[10px]">
              <span className="text-emerald-400">+{activeFile.additions}</span>{' '}
              <span className="text-rose-400">-{activeFile.deletions}</span>
            </span>
            {!hasMultipleFiles && ciBadge}
          </div>
        </div>
      )}

      {/* Code Diff Body */}
      <div
        ref={scrollBoxRef}
        className="relative max-h-[460px] overflow-auto bg-[#05040D] font-mono text-[11px] leading-5 text-slate-300"
      >
        {!activeFile ? (
          <div className="p-6 text-center text-slate-400">No diff files available.</div>
        ) : activeFile.patchMissing ? (
          <div className="p-6 text-center text-amber-300">
            Patch omitted by GitHub API (binary or oversized file).
          </div>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {activeFile.lines.map((line, i) => {
                const isHighlighted =
                  highlightTarget &&
                  highlightTarget.file === activeFile.filename &&
                  highlightTarget.line === line.lineNumber;
                const rowCls = isHighlighted
                  ? 'orbital-diff-highlight text-white font-medium'
                  : line.type === 'add'
                    ? 'bg-emerald-500/[0.08] text-emerald-200'
                    : line.type === 'del'
                      ? 'bg-rose-500/[0.09] text-rose-200'
                      : line.type === 'hunk'
                        ? 'bg-violet-500/[0.08] text-sky-300'
                        : 'text-slate-400';

                return (
                  <tr
                    key={i}
                    id={
                      line.lineNumber !== null
                        ? `diff-line-${activeFile.filename}-${line.lineNumber}`
                        : undefined
                    }
                    className={`group ${rowCls}`}
                  >
                    <td className="w-10 select-none border-r border-white/[0.06] px-2 text-right text-slate-500 tabular-nums">
                      {line.lineNumber ?? ''}
                    </td>
                    <td className="w-5 select-none px-1 text-center font-bold opacity-80">
                      {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ''}
                    </td>
                    <td className="whitespace-pre-wrap break-all px-2 py-0.5">{line.text}</td>
                    {onQuoteLine && line.lineNumber !== null && line.type === 'add' && (
                      <td className="w-8 pr-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            onQuoteLine(
                              `Ref ${activeFile.filename}:${line.lineNumber} (${pr.commitSha.slice(0, 8)}): "${line.text.trim().slice(0, 80)}"`
                            )
                          }
                          title="Quote this line into dispute reason"
                          className="rounded p-0.5 text-violet-300 opacity-0 transition hover:bg-white/10 group-hover:opacity-100"
                        >
                          <MessageSquareQuote className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
