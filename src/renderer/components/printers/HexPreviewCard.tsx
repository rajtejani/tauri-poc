import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { BuiltCommandResult, ExecutionPlan } from '../../lib/escposBeep';

interface HexPreviewCardProps {
  builtCommand: BuiltCommandResult;
  plan: ExecutionPlan;
  lastTransmittedHex?: string | null;
  lastTransmittedCount?: number | null;
}

export function HexPreviewCard({
  builtCommand,
  plan,
  lastTransmittedHex,
  lastTransmittedCount,
}: HexPreviewCardProps) {
  const [copied, setCopied] = useState(false);

  const hexToCopy =
    plan.mode === 'custom_sequence'
      ? plan.combinedNonReceiptHex
      : plan.activeSteps[0]?.hex || builtCommand.hex;

  const handleCopy = async () => {
    if (!hexToCopy) return;
    try {
      await navigator.clipboard.writeText(hexToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts; ignore silently.
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-surface-muted/60 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-slate-800">Live Hexadecimal Preview</p>
          <p className="text-[11px] text-slate-500">
            Profile: <span className="font-medium text-slate-700">{builtCommand.label}</span> ·{' '}
            {builtCommand.parameterSummary}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-slate-500">
            {plan.combinedNonReceiptBytes.length} command byte
            {plan.combinedNonReceiptBytes.length === 1 ? '' : 's'}
            {plan.includesReceipt ? ' + test receipt' : ''}
          </span>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!hexToCopy}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-surface-card px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-primary hover:border-primary/40 disabled:opacity-40 transition-colors"
            title="Copy generated command hex"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-primary" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Copy Hex
              </>
            )}
          </button>
        </div>
      </div>

      {/* Generated command / combined non-receipt preview */}
      <div className="space-y-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
          {plan.mode === 'custom_sequence'
            ? 'Combined Sequence Command Bytes (Non-Receipt Steps)'
            : 'Generated Command Bytes'}
        </span>
        <div className="rounded bg-surface-card border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 break-all">
          {hexToCopy || '—'}
        </div>
        {plan.combinedNonReceiptBytes.length > 0 && (
          <p className="font-mono text-[11px] text-slate-500 break-all">
            Decimal: [{plan.combinedNonReceiptBytes.join(', ')}]
          </p>
        )}
      </div>

      {/* Step-by-step breakdown for Custom Sequence */}
      {plan.mode === 'custom_sequence' && (
        <div className="space-y-1.5 pt-1 border-t border-slate-200/80">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Step-by-Step Sequence Breakdown ({plan.activeSteps.length} active)
          </span>
          <div className="space-y-1">
            {plan.activeSteps.map((step, idx) => (
              <div
                key={step.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-surface-card px-2.5 py-1.5 text-[11px]"
              >
                <span className="font-medium text-slate-700">
                  {idx + 1}. {step.label}
                </span>
                <span className="font-mono text-slate-600 break-all">
                  {step.isReceipt ? '(Test Receipt Payload)' : step.hex || '—'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Exact full transmitted payload returned by backend */}
      {lastTransmittedHex && (
        <div className="space-y-1 pt-2 border-t border-slate-200/80">
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span className="font-semibold text-slate-700">
              Last Transmitted Payload (Exact Hex from Backend)
            </span>
            <span className="font-mono">{lastTransmittedCount} bytes</span>
          </div>
          <div className="max-h-24 overflow-y-auto rounded bg-surface-card border border-slate-200 p-2 font-mono text-[11px] text-slate-700 break-all">
            {lastTransmittedHex}
          </div>
        </div>
      )}
    </div>
  );
}
