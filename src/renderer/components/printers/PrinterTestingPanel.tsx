import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  Lightbulb,
  Loader2,
  Play,
  Printer,
  RotateCcw,
  ShieldAlert,
  Square,
  Terminal,
  Usb,
  Wifi,
} from 'lucide-react';
import type {
  BeepCommandType,
  PrinterBrandProfileId,
  PrinterConfig,
  PrinterTestResult,
  SendPrinterTestArgs,
} from '../../../shared/types';
import { browserMockAPI } from '../../lib/browserMock';
import {
  buildBeepCommand,
  buildExecutionPlan,
  buildLedResetBytes,
  buildLedStartBytes,
  COMMAND_PROFILES,
  DEFAULT_BEEP_STATE,
  DEFAULT_LED_STATE,
  DEFAULT_SEQUENCE_STEPS,
  deriveCompatibilityStatus,
  ESC_INIT_BYTES,
  PRINTER_BRAND_PROFILES,
  type BeepCommandState,
  type ExecutionMode,
  type LedConfigState,
  type LedResetPreset,
  type LedStartPreset,
  type SequenceStepConfig,
} from '../../lib/escposBeep';
import { cn } from '../../lib/utils';
import { HexPreviewCard } from './HexPreviewCard';
import { TestHistoryPanel, type TestHistoryEntry } from './TestHistoryPanel';

interface PrinterTestingPanelProps {
  printers: PrinterConfig[];
  selectedPrinterIndex: number;
  onSelectPrinter: (index: number) => void;
  onGoToSetup: () => void;
}

const EXECUTION_MODES: Array<{ value: ExecutionMode; label: string; description: string }> = [
  {
    value: 'beep_only',
    label: 'Mode 1: Beep Only',
    description: 'Send only the selected buzzer command (no receipt printed).',
  },
  {
    value: 'before_receipt',
    label: 'Mode 2: Beep → Receipt',
    description: 'Optional Init → Beep command → Test Receipt (single job).',
  },
  {
    value: 'after_receipt',
    label: 'Mode 3: Receipt → Beep',
    description: 'Test Receipt → Beep command (single job).',
  },
  {
    value: 'custom_sequence',
    label: 'Mode 4: Custom Sequence',
    description: 'Configure ordered steps (e.g. LED Start → Receipt → Beep → LED Reset).',
  },
];

function getApi() {
  return window.electronAPI ?? (browserMockAPI as unknown as NonNullable<typeof window.electronAPI>);
}

async function interruptibleSleep(ms: number, abortRef: React.MutableRefObject<boolean>): Promise<boolean> {
  const stepMs = 50;
  let elapsed = 0;
  while (elapsed < ms) {
    if (abortRef.current) return false;
    const chunk = Math.min(stepMs, ms - elapsed);
    await new Promise((resolve) => setTimeout(resolve, chunk));
    elapsed += chunk;
  }
  return !abortRef.current;
}

export function PrinterTestingPanel({
  printers,
  selectedPrinterIndex,
  onSelectPrinter,
  onGoToSetup,
}: PrinterTestingPanelProps) {
  // 2. Manufacturer / Model / Firmware inventory info (runtime-only metadata)
  const [brandProfile, setBrandProfile] = useState<PrinterBrandProfileId>('posiflow');
  const [manufacturer, setManufacturer] = useState('Posiflow');
  const [modelLabel, setModelLabel] = useState('');
  const [firmwareVersion, setFirmwareVersion] = useState('');

  // 3 & 4. Command profile & dynamic parameters
  const [beepState, setBeepState] = useState<BeepCommandState>(DEFAULT_BEEP_STATE);

  // 5. Independent LED configuration
  const [ledState, setLedState] = useState<LedConfigState>(DEFAULT_LED_STATE);

  // 6. Execution mode & sequence configuration
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('beep_only');
  const [prependInit, setPrependInit] = useState(false);
  const [sequenceSteps, setSequenceSteps] = useState<SequenceStepConfig[]>(DEFAULT_SEQUENCE_STEPS);
  const [stepDelayMs, setStepDelayMs] = useState(250);

  // 7 & 8. Safety confirmation, execution state, abort ref
  const [confirmedRisk, setConfirmedRisk] = useState(false);
  const [sending, setSending] = useState(false);
  const [activeProgressLabel, setActiveProgressLabel] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<PrinterTestResult | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // 9. Session test history
  const [history, setHistory] = useState<TestHistoryEntry[]>([]);

  const abortRef = useRef(false);
  const inFlightRef = useRef(false);

  const selectedPrinter = printers[selectedPrinterIndex] ?? null;
  const selectedBrandMeta = PRINTER_BRAND_PROFILES.find((p) => p.id === brandProfile)!;
  const selectedCommandMeta = COMMAND_PROFILES.find((c) => c.id === beepState.commandType)!;

  const builtBeep = useMemo(() => buildBeepCommand(beepState), [beepState]);
  const builtLedStart = useMemo(() => buildLedStartBytes(ledState), [ledState]);
  const builtLedReset = useMemo(() => buildLedResetBytes(ledState), [ledState]);

  const plan = useMemo(
    () =>
      buildExecutionPlan({
        executionMode,
        prependInit,
        beepState,
        ledState,
        sequenceSteps,
      }),
    [executionMode, prependInit, beepState, ledState, sequenceSteps]
  );

  const delayError =
    executionMode === 'custom_sequence' &&
    (!Number.isInteger(stepDelayMs) || stepDelayMs < 0 || stepDelayMs > 5000)
      ? 'Inter-step delay must be an integer between 0 and 5000 ms.'
      : null;

  const updateBeepState = (updater: (prev: BeepCommandState) => BeepCommandState) => {
    setConfirmedRisk(false);
    setBeepState(updater);
  };

  const updateLedState = (updater: (prev: LedConfigState) => LedConfigState) => {
    setConfirmedRisk(false);
    setLedState(updater);
  };

  const getPrinterEndpoint = (printer: PrinterConfig) => {
    const connType: 'network' | 'usb' = printer.connectionType === 'usb' ? 'usb' : 'network';
    const target =
      connType === 'usb'
        ? printer.usbPortName || printer.name
        : `${printer.ip || '—'}:${printer.port || 9100}`;
    return { connType, target };
  };

  const buildBaseArgs = (printer: PrinterConfig): Omit<SendPrinterTestArgs, 'rawBytes' | 'mode'> => ({
    width: printer.width,
    connectionType: printer.connectionType === 'usb' ? 'usb' : 'network',
    ip: printer.ip || undefined,
    port: printer.port || undefined,
    name: printer.name,
    printerLabel: modelLabel.trim() ? `${printer.name} (${modelLabel.trim()})` : printer.name,
  });

  const getLedSummary = () => {
    if (!ledState.enabled) return 'Disabled';
    return `Start: ${builtLedStart.hex || 'None'} / Reset: ${builtLedReset.hex || 'None'}`;
  };

  const getInitFlag = () =>
    executionMode === 'custom_sequence'
      ? plan.activeSteps.some((s) => s.kind === 'init')
      : prependInit;

  const appendHistory = (
    entry: Omit<
      TestHistoryEntry,
      | 'id'
      | 'timestamp'
      | 'observation'
      | 'compatibilityStatus'
      | 'audibleDuration'
      | 'audiblePulses'
      | 'ledBehavior'
      | 'receiptResult'
      | 'cutResult'
      | 'note'
    >
  ) => {
    setHistory((prev) => [
      {
        ...entry,
        id: crypto.randomUUID(),
        timestamp: new Date().toLocaleTimeString(),
        observation: '',
        compatibilityStatus: deriveCompatibilityStatus('', entry.success, entry.aborted),
        audibleDuration: '',
        audiblePulses: '',
        ledBehavior: 'Not Applicable',
        receiptResult: plan.includesReceipt ? 'Printed OK' : 'Not Printed',
        cutResult: plan.includesReceipt ? 'Cut OK' : 'Not Applicable',
        note: '',
      },
      ...prev.slice(0, 49),
    ]);
  };

  const handleStopSequence = () => {
    abortRef.current = true;
    setStatusNotice(
      'Stop requested: remaining queued sequence steps will be cancelled. Already-transmitted firmware buzzers cannot be interrupted by software.'
    );
  };

  const handleRunTest = async () => {
    if (!selectedPrinter || inFlightRef.current || sending || !plan.valid || delayError) return;
    if (plan.requiresConfirmation && !confirmedRisk) return;

    inFlightRef.current = true;
    abortRef.current = false;
    setSending(true);
    setSendError(null);
    setStatusNotice(null);
    setLastResult(null);

    const api = getApi();
    const { connType, target } = getPrinterEndpoint(selectedPrinter);
    const baseArgs = buildBaseArgs(selectedPrinter);
    const modeLabel = EXECUTION_MODES.find((m) => m.value === executionMode)?.label || executionMode;

    try {
      let totalBytes = 0;
      let totalDuration = 0;
      let latestResult: PrinterTestResult | null = null;
      const sentHexParts: string[] = [];

      for (let i = 0; i < plan.activeSteps.length; i++) {
        if (abortRef.current) {
          appendHistory({
            printerName: selectedPrinter.name,
            brandProfile,
            manufacturer: manufacturer.trim() || selectedBrandMeta.label,
            modelLabel: modelLabel.trim(),
            firmwareVersion: firmwareVersion.trim() || 'Unknown',
            target,
            connectionType: connType,
            commandProfile: builtBeep.label,
            parameters: builtBeep.parameterSummary,
            executionMode: modeLabel,
            ledSummary: getLedSummary(),
            initPrepended: getInitFlag(),
            commandHex: sentHexParts.join(' | ') || plan.combinedNonReceiptHex,
            byteCount: totalBytes,
            durationMs: totalDuration,
            success: false,
            aborted: true,
            error: `Sequence aborted by user before step ${i + 1} (${plan.activeSteps[i].label}).`,
          });
          return;
        }

        const step = plan.activeSteps[i];
        setActiveProgressLabel(`Step ${i + 1}/${plan.activeSteps.length}: ${step.label}`);

        const result = await api.sendPrinterTestPayload({
          ...baseArgs,
          rawBytes: step.bytes,
          mode: step.backendMode,
          prependInit: false,
        });

        latestResult = result;
        totalBytes += result.byteCount;
        totalDuration += result.durationMs;
        sentHexParts.push(step.isReceipt ? `[Receipt ${result.byteCount}B]` : step.hex);

        if (i < plan.activeSteps.length - 1 && stepDelayMs > 0) {
          setActiveProgressLabel(`Waiting ${stepDelayMs}ms before next step...`);
          const shouldContinue = await interruptibleSleep(stepDelayMs, abortRef);
          if (!shouldContinue) {
            appendHistory({
              printerName: selectedPrinter.name,
              brandProfile,
              manufacturer: manufacturer.trim() || selectedBrandMeta.label,
              modelLabel: modelLabel.trim(),
              firmwareVersion: firmwareVersion.trim() || 'Unknown',
              target,
              connectionType: connType,
              commandProfile: builtBeep.label,
              parameters: builtBeep.parameterSummary,
              executionMode: modeLabel,
              ledSummary: getLedSummary(),
              initPrepended: getInitFlag(),
              commandHex: sentHexParts.join(' | '),
              byteCount: totalBytes,
              durationMs: totalDuration,
              success: false,
              aborted: true,
              error: `Sequence aborted by user after step ${i + 1} (${step.label}).`,
            });
            return;
          }
        }
      }

      if (latestResult) {
        setLastResult({
          ...latestResult,
          byteCount: totalBytes,
          durationMs: totalDuration,
        });
      }

      appendHistory({
        printerName: selectedPrinter.name,
        brandProfile,
        manufacturer: manufacturer.trim() || selectedBrandMeta.label,
        modelLabel: modelLabel.trim(),
        firmwareVersion: firmwareVersion.trim() || 'Unknown',
        target,
        connectionType: connType,
        commandProfile: builtBeep.label,
        parameters: builtBeep.parameterSummary,
        executionMode: modeLabel,
        ledSummary: getLedSummary(),
        initPrepended: getInitFlag(),
        commandHex:
          executionMode === 'custom_sequence'
            ? sentHexParts.join(' → ')
            : plan.combinedNonReceiptHex,
        byteCount: totalBytes,
        durationMs: totalDuration,
        success: true,
      });
    } catch (err: any) {
      const message = err?.message || String(err) || 'Failed to send test payload';
      setSendError(message);
      appendHistory({
        printerName: selectedPrinter.name,
        brandProfile,
        manufacturer: manufacturer.trim() || selectedBrandMeta.label,
        modelLabel: modelLabel.trim(),
        firmwareVersion: firmwareVersion.trim() || 'Unknown',
        target,
        connectionType: connType,
        commandProfile: builtBeep.label,
        parameters: builtBeep.parameterSummary,
        executionMode: modeLabel,
        ledSummary: getLedSummary(),
        initPrepended: getInitFlag(),
        commandHex: plan.combinedNonReceiptHex,
        byteCount: plan.combinedNonReceiptBytes.length,
        success: false,
        error: message,
      });
    } finally {
      inFlightRef.current = false;
      abortRef.current = false;
      setSending(false);
      setActiveProgressLabel(null);
    }
  };

  const handleSendStandaloneRaw = async (
    label: string,
    bytes: number[],
    hex: string,
    paramsSummary: string
  ) => {
    if (!selectedPrinter || inFlightRef.current || sending || bytes.length === 0) return;

    inFlightRef.current = true;
    setSending(true);
    setSendError(null);
    setStatusNotice(null);
    setActiveProgressLabel(`Sending ${label}...`);

    const api = getApi();
    const { connType, target } = getPrinterEndpoint(selectedPrinter);

    try {
      const result = await api.sendPrinterTestPayload({
        ...buildBaseArgs(selectedPrinter),
        rawBytes: bytes,
        mode: 'raw_only',
        prependInit: false,
      });
      setLastResult(result);
      appendHistory({
        printerName: selectedPrinter.name,
        brandProfile,
        manufacturer: manufacturer.trim() || selectedBrandMeta.label,
        modelLabel: modelLabel.trim(),
        firmwareVersion: firmwareVersion.trim() || 'Unknown',
        target,
        connectionType: connType,
        commandProfile: label,
        parameters: paramsSummary,
        executionMode: 'Standalone Utility',
        ledSummary: label.includes('LED') ? label : 'Disabled',
        initPrepended: label.includes('ESC @'),
        commandHex: hex,
        byteCount: result.byteCount,
        durationMs: result.durationMs,
        success: true,
      });
    } catch (err: any) {
      const message = err?.message || String(err) || `Failed to send ${label}`;
      setSendError(message);
      appendHistory({
        printerName: selectedPrinter.name,
        brandProfile,
        manufacturer: manufacturer.trim() || selectedBrandMeta.label,
        modelLabel: modelLabel.trim(),
        firmwareVersion: firmwareVersion.trim() || 'Unknown',
        target,
        connectionType: connType,
        commandProfile: label,
        parameters: paramsSummary,
        executionMode: 'Standalone Utility',
        ledSummary: label.includes('LED') ? label : 'Disabled',
        initPrepended: label.includes('ESC @'),
        commandHex: hex,
        byteCount: bytes.length,
        success: false,
        error: message,
      });
    } finally {
      inFlightRef.current = false;
      setSending(false);
      setActiveProgressLabel(null);
    }
  };

  const moveSequenceStep = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= sequenceSteps.length) return;
    setSequenceSteps((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(targetIdx, 0, item);
      return next;
    });
  };

  const toggleSequenceStep = (index: number) => {
    setConfirmedRisk(false);
    setSequenceSteps((prev) =>
      prev.map((step, idx) => (idx === index ? { ...step, enabled: !step.enabled } : step))
    );
  };

  if (printers.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-surface-card p-8 text-center space-y-3 shadow-sm">
        <Printer className="h-10 w-10 mx-auto text-slate-300" />
        <p className="text-sm font-semibold text-slate-800">No configured printers available</p>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Add or discover a USB or LAN thermal printer first before using the Beep Testing Lab.
        </p>
        <button
          type="button"
          onClick={onGoToSetup}
          className="inline-flex items-center gap-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white px-4 py-2 text-xs font-semibold transition-colors"
        >
          Go to Printers &amp; Discovery
        </button>
      </div>
    );
  }

  const canSend =
    Boolean(selectedPrinter) &&
    !sending &&
    plan.valid &&
    !delayError &&
    (!plan.requiresConfirmation || confirmedRisk);

  return (
    <div className="space-y-6">
      {/* Safety Banner */}
      <div className="rounded-xl border border-primary/20 bg-primary-light/60 px-4 py-3 text-xs text-slate-700 flex items-start gap-2.5">
        <Terminal className="h-4 w-4 text-primary shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-slate-900">Runtime Beep Testing Lab:</span>{' '}
          Commands are configured in runtime UI state (no rebuild required), never sent
          automatically, and never modify normal <span className="font-medium">Print Bill</span>{' '}
          receipts. Per-printer locking prevents overlapping jobs on the same target.
        </div>
      </div>

      {/* Section 1 & 2: Printer Selection + Manufacturer / Model Information */}
      <div className="rounded-xl border border-slate-200 bg-surface-card p-6 space-y-5 shadow-sm">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 1. Printer Selection */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              1. Target Printer
            </label>
            <select
              value={selectedPrinterIndex}
              onChange={(e) => onSelectPrinter(Number(e.target.value))}
              className="w-full text-sm rounded-lg bg-surface-card border border-slate-200 px-3 py-2 text-slate-800 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
            >
              {printers.map((printer, idx) => {
                const isUsb = printer.connectionType === 'usb';
                const endpoint = isUsb
                  ? printer.usbPortName || 'USB'
                  : `${printer.ip || 'No IP'}:${printer.port || 9100}`;
                return (
                  <option key={`${printer.name}-${idx}`} value={idx}>
                    {printer.name} ({isUsb ? 'USB' : 'LAN'} · {endpoint} · {printer.width})
                  </option>
                );
              })}
            </select>
          </div>

          {/* Connection Details */}
          {selectedPrinter && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Active Endpoint
              </label>
              <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-surface-muted/60 px-3 py-2 text-xs text-slate-700">
                {selectedPrinter.connectionType === 'usb' ? (
                  <>
                    <Usb className="h-4 w-4 text-primary shrink-0" />
                    <span className="font-semibold">USB RAW</span>
                    <span className="font-mono text-slate-500 truncate">
                      {selectedPrinter.usbPortName || selectedPrinter.name}
                    </span>
                  </>
                ) : (
                  <>
                    <Wifi className="h-4 w-4 text-primary shrink-0" />
                    <span className="font-semibold">LAN TCP</span>
                    <span className="font-mono text-slate-500 truncate">
                      {selectedPrinter.ip || '—'}:{selectedPrinter.port || 9100}
                    </span>
                  </>
                )}
                <span className="ml-auto rounded bg-surface-card border border-slate-200 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                  {selectedPrinter.width}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* 2. Manufacturer / Model Information */}
        <div className="pt-2 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              2. Manufacturer / Model Information (Testing Metadata)
            </label>
            <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[10px] font-semibold text-amber-700">
              {selectedBrandMeta.statusNote}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">Printer Testing Profile</label>
              <select
                value={brandProfile}
                onChange={(e) => {
                  const id = e.target.value as PrinterBrandProfileId;
                  setBrandProfile(id);
                  const found = PRINTER_BRAND_PROFILES.find((p) => p.id === id);
                  if (found && id !== 'custom' && id !== 'generic') {
                    setManufacturer(found.label);
                  } else if (id === 'generic') {
                    setManufacturer('Generic ESC/POS');
                  } else {
                    setManufacturer('');
                  }
                }}
                className="w-full text-sm rounded-lg bg-surface-card border border-slate-200 px-3 py-2 text-slate-800 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              >
                {PRINTER_BRAND_PROFILES.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500">{selectedBrandMeta.testingNote}</p>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">Manufacturer (Manual)</label>
              <input
                type="text"
                value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}
                placeholder="e.g. Posiflow, Xprinter, Epson"
                className="w-full text-sm rounded-lg bg-surface-card border border-slate-200 px-3 py-2 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
              <p className="text-[11px] text-slate-500">
                Enter actual physical manufacturer for test records.
              </p>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                Exact Printer Model (Optional)
              </label>
              <input
                type="text"
                value={modelLabel}
                onChange={(e) => setModelLabel(e.target.value)}
                placeholder="e.g. XP-Q800, PF-80, TM-T82"
                className="w-full text-sm rounded-lg bg-surface-card border border-slate-200 px-3 py-2 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
              <p className="text-[11px] text-slate-500">
                Used to group rows in Compatibility Matrix.
              </p>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                Firmware Version (Optional)
              </label>
              <input
                type="text"
                value={firmwareVersion}
                onChange={(e) => setFirmwareVersion(e.target.value)}
                placeholder="Unknown"
                className="w-full text-sm rounded-lg bg-surface-card border border-slate-200 px-3 py-2 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary"
              />
              <p className="text-[11px] text-slate-500">
                Leave blank if unavailable (recorded as Unknown).
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Section 3 & 4: Command Profile & Dynamic Parameter Configuration */}
      <div className="rounded-xl border border-slate-200 bg-surface-card p-6 space-y-5 shadow-sm">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Bell className="h-3.5 w-3.5 text-primary" />
              3. Command Profile
            </label>
            <span className="text-[11px] font-medium text-slate-500">
              {selectedCommandMeta.classification}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {COMMAND_PROFILES.map((cmd) => {
              const active = beepState.commandType === cmd.id;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  onClick={() =>
                    updateBeepState((prev) => ({
                      ...prev,
                      commandType: cmd.id as BeepCommandType,
                    }))
                  }
                  className={cn(
                    'text-left rounded-lg border p-3 transition-all',
                    active
                      ? 'border-primary bg-primary-light/70 ring-1 ring-primary/30'
                      : 'border-slate-200 bg-surface-card hover:border-primary/30'
                  )}
                >
                  <p className={cn('text-xs font-bold', active ? 'text-primary' : 'text-slate-800')}>
                    {cmd.shortName}
                  </p>
                  <p className="mt-1 font-mono text-[10px] text-slate-500 truncate">{cmd.syntax}</p>
                </button>
              );
            })}
          </div>

          <p className="text-xs text-slate-600 bg-surface-muted/50 border border-slate-200/80 rounded-lg px-3 py-2">
            {selectedCommandMeta.description}
          </p>
        </div>

        {/* 4. Dynamic Parameter Configuration */}
        <div className="pt-2 border-t border-slate-100 space-y-3">
          <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            4. Dynamic Parameter Configuration ({selectedCommandMeta.shortName})
          </label>

          {beepState.commandType === 'esc_b' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Beep Count (n) — <span className="font-mono text-slate-500">1..9</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={9}
                  value={beepState.escB.count}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escB: { ...prev.escB, count: Number(e.target.value) },
                    }))
                  }
                  className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                />
                <p className="text-[11px] text-slate-500">
                  Number of beeps requested. POSS baseline uses <code className="font-mono">n = 3</code>.
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Timing Parameter (t) — <span className="font-mono text-slate-500">1..9</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={9}
                  value={beepState.escB.timing}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escB: { ...prev.escB, timing: Number(e.target.value) },
                    }))
                  }
                  className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                />
                <p className="text-[11px] text-slate-500">
                  Firmware-dependent duration/interval unit (often 50ms, 100ms, or seconds depending on model). POSS baseline uses <code className="font-mono">t = 1</code>.
                </p>
              </div>
            </div>
          )}

          {beepState.commandType === 'esc_paren_a' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Tone / Pattern (n) — <span className="font-mono text-slate-500">1..255</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={255}
                  value={beepState.escParenA.tone}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escParenA: { ...prev.escParenA, tone: Number(e.target.value) },
                    }))
                  }
                  className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                />
                <p className="text-[11px] text-slate-500">
                  Epson integrated beeper uses <code className="font-mono">100</code>; external patterns use <code className="font-mono">1..7</code>.
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Repeat Count (c) — <span className="font-mono text-slate-500">1..10</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={beepState.escParenA.count}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escParenA: { ...prev.escParenA, count: Number(e.target.value) },
                    }))
                  }
                  className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                />
                <p className="text-[11px] text-slate-500">
                  Epson spec allows 0..63, but <code className="font-mono">c = 0</code> (infinite repeat) is blocked for safety.
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  On Time (t1) — <span className="font-mono text-slate-500">1..20 (×100ms)</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={beepState.escParenA.onTime}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escParenA: { ...prev.escParenA, onTime: Number(e.target.value) },
                    }))
                  }
                  className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                />
                <p className="text-[11px] text-slate-500">
                  Beep on duration in 100ms units (e.g. 2 = 200ms).
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Off Time (t2) — <span className="font-mono text-slate-500">0..20 (×100ms)</span>
                </label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={beepState.escParenA.offTime}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escParenA: { ...prev.escParenA, offTime: Number(e.target.value) },
                    }))
                  }
                  className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                />
                <p className="text-[11px] text-slate-500">
                  Silence pause between cycles in 100ms units (e.g. 1 = 100ms).
                </p>
              </div>
            </div>
          )}

          {beepState.commandType === 'esc_c' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Cycles (m) — <span className="font-mono text-slate-500">1..10</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={beepState.escC.count}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escC: { ...prev.escC, count: Number(e.target.value) },
                    }))
                  }
                  className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                />
                <p className="text-[11px] text-slate-500">
                  Number of alarm/flash repeats (manual max 20; capped at 10 for safety).
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Interval (t) — <span className="font-mono text-slate-500">1..10</span>
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={beepState.escC.interval}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escC: { ...prev.escC, interval: Number(e.target.value) },
                    }))
                  }
                  className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                />
                <p className="text-[11px] text-slate-500">
                  Vendor-specific cycle duration/interval step.
                </p>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-700">
                  Mode (n) — <span className="font-mono text-slate-500">0..3</span>
                </label>
                <select
                  value={beepState.escC.mode}
                  onChange={(e) =>
                    updateBeepState((prev) => ({
                      ...prev,
                      escC: { ...prev.escC, mode: Number(e.target.value) },
                    }))
                  }
                  className="w-full text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 focus:outline-none focus:border-primary"
                >
                  <option value={0}>0 — Alarm / LED Off</option>
                  <option value={1}>1 — Buzzer Only</option>
                  <option value={2}>2 — Warning LED Only</option>
                  <option value={3}>3 — Buzzer + Warning LED Both</option>
                </select>
                <p className="text-[11px] text-slate-500">
                  Vendor-specific selection; varies across printer firmwares.
                </p>
              </div>
            </div>
          )}

          {beepState.commandType === 'bel' && (
            <div className="rounded-lg border border-slate-200 bg-surface-muted/50 px-3.5 py-2.5 text-xs text-slate-600">
              ASCII <code className="font-mono font-semibold text-slate-800">BEL (07)</code> has no
              configurable count or duration parameters. It transmits the single byte{' '}
              <code className="font-mono">0x07</code>.
            </div>
          )}

          {beepState.commandType === 'custom_raw' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  Space-Separated Hex Bytes (2 hex digits per byte, e.g. <code className="font-mono">1B 42 03 01</code>)
                </label>
                <button
                  type="button"
                  onClick={() =>
                    updateBeepState((prev) => ({ ...prev, customRawHex: '1B 42 03 01' }))
                  }
                  className="text-[11px] font-medium px-2 py-1 rounded border border-slate-200 bg-surface-muted/70 hover:text-primary text-slate-600"
                >
                  Fill 1B 42 03 01
                </button>
              </div>
              <input
                type="text"
                value={beepState.customRawHex}
                onChange={(e) =>
                  updateBeepState((prev) => ({ ...prev, customRawHex: e.target.value }))
                }
                placeholder="e.g. 1B 42 03 01"
                className="w-full font-mono text-sm rounded-lg border border-slate-200 bg-surface-card px-3 py-2 text-slate-900 focus:outline-none focus:border-primary"
              />
              <p className="text-[11px] text-slate-500">
                Bytes are validated strictly (2 hex digits each) and never silently altered.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Section 5: Independent LED Command Configuration */}
      <div className="rounded-xl border border-slate-200 bg-surface-card p-6 space-y-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <Lightbulb className="h-3.5 w-3.5 text-primary" />
              5. LED Command Configuration (Vendor-Specific / Independent)
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Isolate LED Start and LED Reset commands independently from buzzer commands. Never included unless enabled.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={ledState.enabled}
              onChange={(e) =>
                updateLedState((prev) => ({ ...prev, enabled: e.target.checked }))
              }
              className="rounded border-slate-300 text-primary focus:ring-primary"
            />
            Enable LED Commands
          </label>
        </div>

        {ledState.enabled && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            {/* LED Start */}
            <div className="space-y-2 rounded-lg border border-slate-200 bg-surface-muted/30 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800">LED Start Command</label>
                <button
                  type="button"
                  disabled={sending || !builtLedStart.valid || builtLedStart.bytes.length === 0}
                  onClick={() =>
                    handleSendStandaloneRaw(
                      'LED Start Only',
                      builtLedStart.bytes,
                      builtLedStart.hex,
                      builtLedStart.label
                    )
                  }
                  className="text-[11px] font-semibold px-2.5 py-1 rounded border border-primary/30 bg-primary-light text-primary hover:bg-primary/15 disabled:opacity-40"
                >
                  Test LED Start Only
                </button>
              </div>
              <select
                value={ledState.startPreset}
                onChange={(e) =>
                  updateLedState((prev) => ({
                    ...prev,
                    startPreset: e.target.value as LedStartPreset,
                  }))
                }
                className="w-full text-xs rounded border border-slate-200 bg-surface-card px-2.5 py-1.5"
              >
                <option value="none">None (Disabled)</option>
                <option value="esc_c_led_only">
                  Vendor ESC C LED Flash (1B 43 02 02 02) — unverified
                </option>
                <option value="custom_hex">Custom LED Start Hex</option>
              </select>
              {ledState.startPreset === 'custom_hex' && (
                <input
                  type="text"
                  value={ledState.startCustomHex}
                  onChange={(e) =>
                    updateLedState((prev) => ({ ...prev, startCustomHex: e.target.value }))
                  }
                  placeholder="Enter exact POSS LED Start hex (e.g. 1B 43 02 02 02)"
                  className="w-full font-mono text-xs rounded border border-slate-200 bg-surface-card px-2.5 py-1.5"
                />
              )}
              <p className="font-mono text-[11px] text-slate-600">
                Bytes: {builtLedStart.hex || '—'}
              </p>
            </div>

            {/* LED Reset */}
            <div className="space-y-2 rounded-lg border border-slate-200 bg-surface-muted/30 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800">LED Reset Command</label>
                <button
                  type="button"
                  disabled={sending || !builtLedReset.valid || builtLedReset.bytes.length === 0}
                  onClick={() =>
                    handleSendStandaloneRaw(
                      'LED Reset Only',
                      builtLedReset.bytes,
                      builtLedReset.hex,
                      builtLedReset.label
                    )
                  }
                  className="text-[11px] font-semibold px-2.5 py-1 rounded border border-primary/30 bg-primary-light text-primary hover:bg-primary/15 disabled:opacity-40"
                >
                  Test LED Reset Only
                </button>
              </div>
              <select
                value={ledState.resetPreset}
                onChange={(e) =>
                  updateLedState((prev) => ({
                    ...prev,
                    resetPreset: e.target.value as LedResetPreset,
                  }))
                }
                className="w-full text-xs rounded border border-slate-200 bg-surface-card px-2.5 py-1.5"
              >
                <option value="none">None (Disabled)</option>
                <option value="esc_c_off">
                  Vendor ESC C Alarm/LED Off (1B 43 01 01 00) — unverified
                </option>
                <option value="esc_init">ESC @ Printer Init (1B 40)</option>
                <option value="custom_hex">Custom LED Reset Hex</option>
              </select>
              {ledState.resetPreset === 'custom_hex' && (
                <input
                  type="text"
                  value={ledState.resetCustomHex}
                  onChange={(e) =>
                    updateLedState((prev) => ({ ...prev, resetCustomHex: e.target.value }))
                  }
                  placeholder="Enter exact POSS LED Reset hex"
                  className="w-full font-mono text-xs rounded border border-slate-200 bg-surface-card px-2.5 py-1.5"
                />
              )}
              <p className="font-mono text-[11px] text-slate-600">
                Bytes: {builtLedReset.hex || '—'}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Section 6, 7 & 8: Execution Mode, Live Preview & Test Actions */}
      <div className="rounded-xl border border-slate-200 bg-surface-card p-6 space-y-5 shadow-sm">
        {/* 6. Execution Mode */}
        <div className="space-y-3">
          <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            6. Execution Mode
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {EXECUTION_MODES.map((option) => {
              const active = executionMode === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    setConfirmedRisk(false);
                    setExecutionMode(option.value);
                  }}
                  className={cn(
                    'text-left rounded-lg border p-3 transition-all',
                    active
                      ? 'border-primary bg-primary-light/70 ring-1 ring-primary/30'
                      : 'border-slate-200 bg-surface-card hover:border-primary/30'
                  )}
                >
                  <p className={cn('text-xs font-semibold', active ? 'text-primary' : 'text-slate-800')}>
                    {option.label}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 leading-snug">
                    {option.description}
                  </p>
                </button>
              );
            })}
          </div>

          {executionMode !== 'custom_sequence' ? (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={prependInit}
                onChange={(e) => setPrependInit(e.target.checked)}
                className="rounded border-slate-300 text-primary focus:ring-primary"
              />
              <span>
                Prepend <code className="font-mono text-[11px] bg-surface-muted px-1 py-0.5 rounded">1B 40</code>{' '}
                (<code className="font-mono text-[11px]">ESC @</code>) before beep command
              </span>
            </label>
          ) : (
            /* Custom Sequence Builder */
            <div className="rounded-lg border border-slate-200 bg-surface-muted/30 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Sequence Steps (Executed Sequentially in Listed Order)
                </span>
                <div className="flex items-center gap-2 text-xs">
                  <label className="text-slate-600 font-medium">Delay between steps (ms):</label>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step={50}
                    value={stepDelayMs}
                    onChange={(e) => setStepDelayMs(Number(e.target.value))}
                    className="w-24 font-mono text-xs rounded border border-slate-200 bg-surface-card px-2 py-1"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                {plan.steps.map((step, idx) => (
                  <div
                    key={step.id}
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors',
                      step.enabled
                        ? 'border-slate-200 bg-surface-card'
                        : 'border-slate-200/60 bg-surface-muted/50 opacity-65'
                    )}
                  >
                    <label className="flex items-center gap-2.5 cursor-pointer min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={step.enabled}
                        onChange={() => toggleSequenceStep(idx)}
                        className="rounded border-slate-300 text-primary focus:ring-primary"
                      />
                      <span className="font-semibold text-slate-800">{step.label}</span>
                      <span className="font-mono text-[11px] text-slate-500 truncate">
                        {step.isReceipt ? '(Test Receipt)' : step.hex || '—'}
                      </span>
                    </label>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveSequenceStep(idx, -1)}
                        className="p-1 rounded border border-slate-200 text-slate-500 hover:text-primary disabled:opacity-30"
                        title="Move up"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === plan.steps.length - 1}
                        onClick={() => moveSequenceStep(idx, 1)}
                        className="p-1 rounded border border-slate-200 text-slate-500 hover:text-primary disabled:opacity-30"
                        title="Move down"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 7. Live Hex Preview */}
        <div className="space-y-1.5">
          <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            7. Live Hex Preview
          </label>
          <HexPreviewCard
            builtCommand={builtBeep}
            plan={plan}
            lastTransmittedHex={lastResult?.bytesSentHex}
            lastTransmittedCount={lastResult?.byteCount}
          />
        </div>

        {/* Validation Errors & Safety Warnings */}
        {(plan.errors.length > 0 || delayError) && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 space-y-1">
            {[...plan.errors, ...(delayError ? [delayError] : [])].map((err) => (
              <p key={err} className="text-xs text-rose-700 flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {err}
              </p>
            ))}
          </div>
        )}

        {plan.warnings.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1">
            {plan.warnings.map((warn) => (
              <p key={warn} className="text-xs text-amber-800 flex items-start gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>{warn}</span>
              </p>
            ))}
          </div>
        )}

        {/* Explicit Confirmation for Custom Raw / High-Risk Commands */}
        {plan.requiresConfirmation && plan.valid && (
          <label className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmedRisk}
              onChange={(e) => setConfirmedRisk(e.target.checked)}
              className="mt-0.5 rounded border-amber-400 text-primary focus:ring-primary"
            />
            <span>
              <span className="font-semibold">Explicit Confirmation Required:</span> I have
              verified the exact hex bytes and parameters above and confirm transmitting this
              experimental command to <span className="font-semibold">{selectedPrinter.name}</span>.
            </span>
          </label>
        )}

        {/* 8. Test Actions & Stop/Abort */}
        <div className="pt-2 border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRunTest}
                disabled={!canSend}
                className="flex items-center gap-2 rounded-lg bg-primary hover:bg-primary-hover disabled:bg-primary/40 disabled:cursor-not-allowed text-white px-4 py-2 text-sm font-medium transition-colors shadow-md shadow-primary/10"
              >
                {sending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {activeProgressLabel || 'Sending...'}
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-current" />
                    Send Test
                  </>
                )}
              </button>

              {sending && (
                <button
                  type="button"
                  onClick={handleStopSequence}
                  className="flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-2 text-sm font-medium transition-colors"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Stop / Abort
                </button>
              )}

              <button
                type="button"
                disabled={sending}
                onClick={() =>
                  handleSendStandaloneRaw(
                    'ESC @ Init (Manual Reset)',
                    ESC_INIT_BYTES,
                    '1B 40',
                    'Explicit hardware init (1B 40)'
                  )
                }
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-surface-muted/70 hover:border-primary/40 hover:text-primary disabled:opacity-40 text-slate-700 px-3 py-2 text-xs font-semibold transition-colors"
                title="Explicitly send ESC @ (1B 40) printer initialize command"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Send ESC @ Init
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {sendError && (
                <div className="inline-flex items-center gap-1.5 rounded bg-rose-50 border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span className="break-all">{sendError}</span>
                </div>
              )}
              {statusNotice && (
                <div className="inline-flex items-center gap-1.5 rounded bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs font-medium text-amber-800">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>{statusNotice}</span>
                </div>
              )}
              {lastResult && !sendError && !statusNotice && (
                <div className="inline-flex items-center gap-1.5 rounded bg-primary-light border border-primary/25 px-3 py-1.5 text-xs font-medium text-primary">
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    TX completed: {lastResult.byteCount} bytes to {lastResult.target} (TX write time: {lastResult.durationMs}ms)
                  </span>
                </div>
              )}
            </div>
          </div>

          <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
            <span>
              <strong>Stop / Abort Limitation:</strong> Stop cancels remaining software sequence
              steps, but once ESC/POS bytes are transmitted into a printer&apos;s buffer, software
              cannot guarantee interruption of an ongoing firmware buzzer.
            </span>
          </p>
        </div>
      </div>

      {/* Section 9: Test History, Observations & Compatibility Comparison */}
      <TestHistoryPanel
        entries={history}
        onUpdateEntry={(id, patch) =>
          setHistory((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)))
        }
        onClearHistory={() => setHistory([])}
      />
    </div>
  );
}
