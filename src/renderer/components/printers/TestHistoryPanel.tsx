import React, { useMemo, useState } from 'react';
import { Clock, Download, Table2, Trash2 } from 'lucide-react';
import type { CompatibilityStatus, TestObservation } from '../../../shared/types';
import {
  buildCompatibilityComparisonRows,
  deriveCompatibilityStatus,
  exportComparisonToCsv,
  exportComparisonToJson,
  TEST_OBSERVATION_OPTIONS,
  type ComparisonSourceEntry,
} from '../../lib/escposBeep';
import { cn } from '../../lib/utils';

export type TestHistoryEntry = ComparisonSourceEntry;

interface TestHistoryPanelProps {
  entries: TestHistoryEntry[];
  onUpdateEntry: (id: string, patch: Partial<TestHistoryEntry>) => void;
  onClearHistory: () => void;
}

const STATUS_BADGE_MAP: Record<CompatibilityStatus, string> = {
  Working: 'bg-primary-light text-primary border-primary/25',
  Failed: 'bg-rose-50 text-rose-700 border-rose-200',
  Unsupported: 'bg-slate-100 text-slate-700 border-slate-300',
  Unverified: 'bg-amber-50 text-amber-800 border-amber-200',
  Pending: 'bg-slate-50 text-slate-500 border-slate-200',
};

const COMPATIBILITY_STATUS_OPTIONS: CompatibilityStatus[] = [
  'Working',
  'Failed',
  'Unsupported',
  'Unverified',
  'Pending',
];

function triggerTextDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function TestHistoryPanel({
  entries,
  onUpdateEntry,
  onClearHistory,
}: TestHistoryPanelProps) {
  const [viewMode, setViewMode] = useState<'history' | 'comparison'>('history');

  const comparisonRows = useMemo(
    () => buildCompatibilityComparisonRows(entries),
    [entries]
  );

  const handleExportCsv = () => {
    if (comparisonRows.length === 0) return;
    const csv = exportComparisonToCsv(comparisonRows);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerTextDownload(`printer-compatibility-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleExportJson = () => {
    if (entries.length === 0) return;
    const json = exportComparisonToJson(comparisonRows, entries);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerTextDownload(
      `printer-compatibility-${stamp}.json`,
      json,
      'application/json;charset=utf-8'
    );
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-surface-card p-6 space-y-4 shadow-sm">
      {/* Header & View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="inline-flex rounded-lg border border-slate-200 bg-surface-muted/70 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('history')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all',
                viewMode === 'history'
                  ? 'bg-surface-card text-primary shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Clock className="h-3.5 w-3.5" />
              Attempts Log ({entries.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('comparison')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-all',
                viewMode === 'comparison'
                  ? 'bg-surface-card text-primary shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Table2 className="h-3.5 w-3.5" />
              Compatibility Matrix ({comparisonRows.length})
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={comparisonRows.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-primary px-2.5 py-1 rounded border border-slate-200 hover:border-primary/40 disabled:opacity-40 transition-colors"
          >
            <Download className="h-3 w-3" />
            Export CSV
          </button>
          <button
            type="button"
            disabled={entries.length === 0}
            onClick={handleExportJson}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-primary px-2.5 py-1 rounded border border-slate-200 hover:border-primary/40 disabled:opacity-40 transition-colors"
          >
            <Download className="h-3 w-3" />
            Export JSON
          </button>
          {entries.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-rose-600 px-2 py-1 rounded border border-slate-200 hover:border-rose-200 transition-colors"
            >
              <Trash2 className="h-3 w-3" />
              Clear Log
            </button>
          )}
        </div>
      </div>

      {entries.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-400">
          No test attempts recorded in this session yet. Execute a controlled test above to record
          results and build the compatibility comparison matrix.
        </p>
      ) : viewMode === 'comparison' ? (
        /* Section 9: Printer Compatibility Comparison View */
        <div className="space-y-2">
          <p className="text-[11px] text-slate-500">
            Grouped by Manufacturer, Model, Command, Parameters, LED Config, and Connection (USB vs LAN shown separately).
          </p>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-surface-muted/70 text-[10px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200">
                  <th className="px-3 py-2">Manufacturer / Model</th>
                  <th className="px-3 py-2">Command &amp; Params</th>
                  <th className="px-3 py-2">Connection</th>
                  <th className="px-3 py-2">Observed Physical Result</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Runs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-surface-card">
                {comparisonRows.map((row) => (
                  <tr key={row.groupKey} className="hover:bg-surface-muted/30">
                    <td className="px-3 py-2.5 align-top">
                      <p className="font-semibold text-slate-800">
                        {row.manufacturer} · {row.model}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {row.printerName} · FW: {row.firmwareVersion}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <p className="font-semibold text-slate-700">{row.commandProfile}</p>
                      <p className="font-mono text-[11px] text-slate-600 break-all">
                        {row.commandHex || '—'}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {row.parameters} · LED: {row.ledSummary}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <span className="inline-block rounded bg-surface-muted border border-slate-200 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                        {row.connectionType.toUpperCase()}
                      </span>
                      <p className="font-mono text-[10px] text-slate-500 mt-0.5">{row.target}</p>
                    </td>
                    <td className="px-3 py-2.5 align-top text-slate-700 max-w-xs">
                      {row.audibleResultSummary}
                    </td>
                    <td className="px-3 py-2.5 align-top">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                          STATUS_BADGE_MAP[row.status]
                        )}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-top text-right font-mono text-slate-500">
                      {row.attempts}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Detailed Chronological Test Attempts Log (Section 8) */
        <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
          {entries.map((entry) => (
            <div
              key={entry.id}
              className="rounded-lg border border-slate-200 bg-surface-muted/30 p-3.5 text-xs space-y-2.5"
            >
              {/* Top row: status, printer inventory, TX timing */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold border',
                      entry.aborted
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : entry.success
                          ? 'bg-primary-light text-primary border-primary/20'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                    )}
                  >
                    {entry.aborted ? 'TX Aborted' : entry.success ? 'TX Sent' : 'TX Failed'}
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                      STATUS_BADGE_MAP[entry.compatibilityStatus]
                    )}
                  >
                    {entry.compatibilityStatus}
                  </span>
                  <span className="font-semibold text-slate-800">{entry.printerName}</span>
                  <span className="rounded bg-surface-card border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                    {entry.manufacturer || entry.brandProfile}
                    {entry.modelLabel ? ` · ${entry.modelLabel}` : ''}
                    {entry.firmwareVersion ? ` · FW ${entry.firmwareVersion}` : ''}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {entry.connectionType.toUpperCase()} · {entry.target}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                  <span>{entry.executionMode}</span>
                  {entry.durationMs !== undefined && (
                    <span title="Application socket/spooler write duration (not audible buzzer time)">
                      · TX Duration: {entry.durationMs}ms
                    </span>
                  )}
                  <span>· {entry.timestamp}</span>
                </div>
              </div>

              {/* Command, LED, Init metadata + hex */}
              <div className="space-y-1">
                <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>
                    <span className="font-semibold text-slate-700">{entry.commandProfile}</span>
                    {entry.parameters ? ` (${entry.parameters})` : ''}
                  </span>
                  <span>LED: {entry.ledSummary}</span>
                  <span>Init (ESC @): {entry.initPrepended ? 'Yes' : 'No'}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-800 bg-surface-card border border-slate-200 rounded px-2.5 py-1.5 break-all">
                  {entry.commandHex || '—'} ({entry.byteCount} bytes total)
                </div>
              </div>

              {entry.error && (
                <p className="text-[11px] text-rose-600 font-medium">{entry.error}</p>
              )}

              {/* Section 8 Physical Observation & Result Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
                <select
                  value={entry.observation}
                  onChange={(e) => {
                    const obs = e.target.value as TestObservation | '';
                    onUpdateEntry(entry.id, {
                      observation: obs,
                      compatibilityStatus: deriveCompatibilityStatus(
                        obs,
                        entry.success,
                        entry.aborted
                      ),
                    });
                  }}
                  className="text-xs rounded border border-slate-200 bg-surface-card px-2 py-1.5 text-slate-700 focus:outline-none focus:border-primary"
                >
                  <option value="">Observation...</option>
                  {TEST_OBSERVATION_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>

                <select
                  value={entry.compatibilityStatus}
                  onChange={(e) =>
                    onUpdateEntry(entry.id, {
                      compatibilityStatus: e.target.value as CompatibilityStatus,
                    })
                  }
                  className="text-xs rounded border border-slate-200 bg-surface-card px-2 py-1.5 text-slate-700 focus:outline-none focus:border-primary"
                  title="Compatibility status"
                >
                  {COMPATIBILITY_STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>
                      Status: {status}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  value={entry.audibleDuration}
                  onChange={(e) => onUpdateEntry(entry.id, { audibleDuration: e.target.value })}
                  placeholder="Audible duration (e.g. 0.3s, 11s)"
                  className="text-xs rounded border border-slate-200 bg-surface-card px-2 py-1.5 text-slate-700 placeholder-slate-400 focus:outline-none focus:border-primary"
                />

                <input
                  type="text"
                  value={entry.audiblePulses}
                  onChange={(e) => onUpdateEntry(entry.id, { audiblePulses: e.target.value })}
                  placeholder="Audible pulses (e.g. 3, 1 continuous)"
                  className="text-xs rounded border border-slate-200 bg-surface-card px-2 py-1.5 text-slate-700 placeholder-slate-400 focus:outline-none focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-2">
                <select
                  value={entry.ledBehavior}
                  onChange={(e) => onUpdateEntry(entry.id, { ledBehavior: e.target.value })}
                  className="text-xs rounded border border-slate-200 bg-surface-card px-2 py-1.5 text-slate-700 focus:outline-none focus:border-primary"
                >
                  <option value="Not Applicable">LED: N/A</option>
                  <option value="Flashed OK">LED: Flashed OK</option>
                  <option value="No LED Activity">LED: No Activity</option>
                  <option value="Stuck / Unexpected">LED: Stuck / Unexpected</option>
                </select>

                <select
                  value={entry.receiptResult}
                  onChange={(e) => onUpdateEntry(entry.id, { receiptResult: e.target.value })}
                  className="text-xs rounded border border-slate-200 bg-surface-card px-2 py-1.5 text-slate-700 focus:outline-none focus:border-primary"
                >
                  <option value="Not Printed">Receipt: Not Printed</option>
                  <option value="Printed OK">Receipt: Printed OK</option>
                  <option value="Garbled">Receipt: Garbled</option>
                  <option value="Failed">Receipt: Failed</option>
                </select>

                <select
                  value={entry.cutResult}
                  onChange={(e) => onUpdateEntry(entry.id, { cutResult: e.target.value })}
                  className="text-xs rounded border border-slate-200 bg-surface-card px-2 py-1.5 text-slate-700 focus:outline-none focus:border-primary"
                >
                  <option value="Not Applicable">Cut: N/A</option>
                  <option value="Cut OK">Cut: OK</option>
                  <option value="No Cut">Cut: No Cut</option>
                  <option value="Jammed">Cut: Jammed</option>
                </select>

                <input
                  type="text"
                  value={entry.note}
                  onChange={(e) => onUpdateEntry(entry.id, { note: e.target.value })}
                  placeholder="Unexpected behavior / notes..."
                  className="text-xs rounded border border-slate-200 bg-surface-card px-2 py-1.5 text-slate-700 placeholder-slate-400 focus:outline-none focus:border-primary"
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
