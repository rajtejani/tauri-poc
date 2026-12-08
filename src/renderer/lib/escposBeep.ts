import type {
  BeepCommandType,
  CompatibilityStatus,
  PrinterBrandProfileId,
  PrinterTestMode,
  TestObservation,
} from '../../shared/types';

export const MAX_RAW_BYTES = 65_536;
export const ESC_INIT_BYTES = [0x1b, 0x40];

export interface EscBParams {
  count: number; // n: 1..9
  timing: number; // t: 1..9
}

export interface EscParenAParams {
  tone: number; // n: 1..255 (100 = integrated beeper, 1..7 = external patterns)
  count: number; // c: 1..10 (0 = continuous excluded from normal presets)
  onTime: number; // t1: 1..20 (x 100ms)
  offTime: number; // t2: 0..20 (x 100ms)
}

export interface EscCParams {
  count: number; // m: 1..10 (manual up to 20)
  interval: number; // t: 1..10 (manual up to 20)
  mode: number; // n: 0..3 (0=off, 1=buzzer, 2=LED, 3=both)
}

export interface BeepCommandState {
  commandType: BeepCommandType;
  escB: EscBParams;
  escParenA: EscParenAParams;
  escC: EscCParams;
  customRawHex: string;
}

export interface BuiltCommandResult {
  commandType: BeepCommandType;
  label: string;
  classification: string;
  bytes: number[];
  hex: string;
  parameterSummary: string;
  valid: boolean;
  errors: string[];
  warnings: string[];
  requiresConfirmation: boolean;
}

export interface CommandProfileMeta {
  id: BeepCommandType;
  name: string;
  shortName: string;
  classification: string;
  syntax: string;
  description: string;
}

export const COMMAND_PROFILES: CommandProfileMeta[] = [
  {
    id: 'esc_b',
    name: 'ESC B — Vendor-Specific Buzzer',
    shortName: 'ESC B',
    classification: 'Vendor-Specific Extension (Not Universal)',
    syntax: '1B 42 n t',
    description:
      'Common on Asian POS thermal printers (Posiflow, Xprinter, Rongta). Timing unit (t) varies by firmware (50ms, 100ms, or seconds).',
  },
  {
    id: 'esc_paren_a',
    name: 'ESC ( A — Epson Beeper (fn=97)',
    shortName: 'ESC ( A',
    classification: 'Manufacturer-Documented (Epson ESC/POS)',
    syntax: '1B 28 41 05 00 61 n c t1 t2',
    description:
      'Epson documented Function 97 beeper control. Non-Epson printers may ignore or misparse it.',
  },
  {
    id: 'esc_c',
    name: 'ESC C — Vendor Alarm / LED',
    shortName: 'ESC C',
    classification: 'Vendor-Specific Extension (Conflicts with Epson Page Length)',
    syntax: '1B 43 m t n',
    description:
      '3-byte vendor buzzer/LED alarm command. Standard Epson ESC/POS defines 1B 43 n (1 byte) as page length.',
  },
  {
    id: 'bel',
    name: 'BEL — ASCII Bell',
    shortName: 'BEL',
    classification: 'Standard ASCII Control Character',
    syntax: '07',
    description:
      'Single-byte ASCII Bell (0x07). No duration or count parameters; behavior depends on firmware.',
  },
  {
    id: 'custom_raw',
    name: 'Custom Raw Hex',
    shortName: 'Custom Raw',
    classification: 'Manual Hexadecimal Sequence',
    syntax: 'XX YY ...',
    description:
      'Send exact space-separated 2-digit hex bytes without modification. Requires explicit confirmation.',
  },
];

export interface PrinterBrandProfileMeta {
  id: PrinterBrandProfileId;
  label: string;
  statusNote: string;
  testingNote: string;
}

export const PRINTER_BRAND_PROFILES: PrinterBrandProfileMeta[] = [
  {
    id: 'generic',
    label: 'Generic ESC/POS',
    statusNote: 'Unverified Testing Preset',
    testingNote: 'Do not assume buzzer command support without testing.',
  },
  {
    id: 'posiflow',
    label: 'Posiflow',
    statusNote: 'Unverified Testing Preset (POSS Baseline: 1B 42 03 01)',
    testingNote: 'Existing POSS app uses ESC B (3, 1) on Posiflow hardware.',
  },
  {
    id: 'xprinter',
    label: 'Xprinter',
    statusNote: 'Unverified Testing Preset',
    testingNote: 'Many models use ESC B or ESC C depending on firmware revision.',
  },
  {
    id: 'epson',
    label: 'Epson',
    statusNote: 'Unverified Testing Preset',
    testingNote: 'Epson specs document ESC ( A (fn=97) rather than ESC B.',
  },
  {
    id: 'rongta',
    label: 'Rongta',
    statusNote: 'Unverified Testing Preset',
    testingNote: 'Firmware varies between ESC B, ESC C, and BEL.',
  },
  {
    id: 'custom',
    label: 'Custom Printer',
    statusNote: 'Unverified Testing Preset',
    testingNote: 'Use Model/Firmware label below to track results in test history.',
  },
];

export type LedStartPreset = 'none' | 'esc_c_led_only' | 'custom_hex';
export type LedResetPreset = 'none' | 'esc_c_off' | 'esc_init' | 'custom_hex';

export interface LedConfigState {
  enabled: boolean;
  startPreset: LedStartPreset;
  startCustomHex: string;
  resetPreset: LedResetPreset;
  resetCustomHex: string;
}

export interface BuiltLedBytes {
  bytes: number[];
  hex: string;
  valid: boolean;
  errors: string[];
  label: string;
}

export type ExecutionMode =
  | 'beep_only'
  | 'before_receipt'
  | 'after_receipt'
  | 'custom_sequence';

export type SequenceStepKind = 'init' | 'led_start' | 'receipt' | 'beep' | 'led_reset';

export interface SequenceStepConfig {
  kind: SequenceStepKind;
  label: string;
  enabled: boolean;
}

export interface ExecutionPlanStep {
  id: string;
  kind: SequenceStepKind;
  label: string;
  enabled: boolean;
  isReceipt: boolean;
  backendMode: PrinterTestMode;
  bytes: number[];
  hex: string;
  description: string;
}

export interface ExecutionPlan {
  mode: ExecutionMode;
  steps: ExecutionPlanStep[];
  activeSteps: ExecutionPlanStep[];
  combinedNonReceiptBytes: number[];
  combinedNonReceiptHex: string;
  includesReceipt: boolean;
  valid: boolean;
  errors: string[];
  warnings: string[];
  requiresConfirmation: boolean;
}

export const TEST_OBSERVATION_OPTIONS: TestObservation[] = [
  'Short Beep — Working',
  'Long Beep — 10–12 Seconds',
  'No Sound',
  'Multiple Unexpected Beeps',
  'LED Working',
  'LED Not Working',
  'Garbage Printed',
  'Printer Unresponsive',
  'Command Ignored',
  'Other',
];

export interface ComparisonSourceEntry {
  id: string;
  timestamp: string;
  printerName: string;
  brandProfile: PrinterBrandProfileId;
  manufacturer: string;
  modelLabel: string;
  firmwareVersion: string;
  target: string;
  connectionType: 'network' | 'usb';
  commandProfile: string;
  parameters: string;
  executionMode: string;
  ledSummary: string;
  initPrepended: boolean;
  commandHex: string;
  byteCount: number;
  durationMs?: number;
  success: boolean;
  aborted?: boolean;
  error?: string;
  observation: TestObservation | '';
  compatibilityStatus: CompatibilityStatus;
  audibleDuration: string;
  audiblePulses: string;
  ledBehavior: string;
  receiptResult: string;
  cutResult: string;
  note: string;
}

export interface CompatibilityComparisonRow {
  groupKey: string;
  manufacturer: string;
  model: string;
  firmwareVersion: string;
  printerName: string;
  commandProfile: string;
  parameters: string;
  commandHex: string;
  ledSummary: string;
  connectionType: 'network' | 'usb';
  target: string;
  audibleResultSummary: string;
  status: CompatibilityStatus;
  attempts: number;
  lastTested: string;
}

export function deriveCompatibilityStatus(
  observation: TestObservation | '',
  success: boolean,
  aborted?: boolean
): CompatibilityStatus {
  if (aborted) return 'Pending';
  if (!success) return 'Failed';
  switch (observation) {
    case 'Short Beep — Working':
    case 'LED Working':
      return 'Working';
    case 'Long Beep — 10–12 Seconds':
    case 'Multiple Unexpected Beeps':
    case 'Garbage Printed':
    case 'Printer Unresponsive':
      return 'Failed';
    case 'Command Ignored':
    case 'No Sound':
    case 'LED Not Working':
      return 'Unsupported';
    case 'Other':
    case '':
      return 'Unverified';
  }
}

export function buildCompatibilityComparisonRows(
  entries: ComparisonSourceEntry[]
): CompatibilityComparisonRow[] {
  const groups = new Map<string, ComparisonSourceEntry[]>();

  for (const entry of entries) {
    const manufacturer = entry.manufacturer.trim() || entry.brandProfile;
    const model = entry.modelLabel.trim() || 'Unspecified Model';
    const key = [
      manufacturer.toLowerCase(),
      model.toLowerCase(),
      entry.commandProfile,
      entry.parameters,
      entry.commandHex,
      entry.ledSummary,
      entry.connectionType,
    ].join('::');

    const list = groups.get(key);
    if (list) {
      list.push(entry);
    } else {
      groups.set(key, [entry]);
    }
  }

  const rows: CompatibilityComparisonRow[] = [];
  for (const [groupKey, groupEntries] of groups.entries()) {
    // Entries are stored newest-first; use latest entry as primary summary.
    const latest = groupEntries[0];
    const manufacturer = latest.manufacturer.trim() || latest.brandProfile;
    const model = latest.modelLabel.trim() || 'Unspecified Model';
    const firmwareVersion = latest.firmwareVersion.trim() || 'Unknown';

    const resultParts: string[] = [];
    if (latest.observation) resultParts.push(latest.observation);
    if (latest.audibleDuration.trim()) resultParts.push(`~${latest.audibleDuration.trim()}`);
    if (latest.audiblePulses.trim()) resultParts.push(`${latest.audiblePulses.trim()} pulse(s)`);
    if (latest.ledBehavior && latest.ledBehavior !== 'Not Applicable') {
      resultParts.push(`LED: ${latest.ledBehavior}`);
    }
    if (!latest.success && latest.error) {
      resultParts.push(`TX Error: ${latest.error}`);
    }

    rows.push({
      groupKey,
      manufacturer,
      model,
      firmwareVersion,
      printerName: latest.printerName,
      commandProfile: latest.commandProfile,
      parameters: latest.parameters,
      commandHex: latest.commandHex,
      ledSummary: latest.ledSummary,
      connectionType: latest.connectionType,
      target: latest.target,
      audibleResultSummary: resultParts.length > 0 ? resultParts.join(' · ') : 'Awaiting observation',
      status: latest.compatibilityStatus,
      attempts: groupEntries.length,
      lastTested: latest.timestamp,
    });
  }

  return rows.sort((a, b) => {
    const mfgCmp = a.manufacturer.localeCompare(b.manufacturer);
    if (mfgCmp !== 0) return mfgCmp;
    const modelCmp = a.model.localeCompare(b.model);
    if (modelCmp !== 0) return modelCmp;
    return a.connectionType.localeCompare(b.connectionType);
  });
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportComparisonToCsv(rows: CompatibilityComparisonRow[]): string {
  const headers = [
    'Manufacturer',
    'Model',
    'Firmware',
    'Printer Name',
    'Connection',
    'Endpoint',
    'Command Profile',
    'Parameters',
    'Hex Bytes',
    'LED Config',
    'Audible / Physical Result',
    'Status',
    'Attempts',
    'Last Tested',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.manufacturer,
        row.model,
        row.firmwareVersion,
        row.printerName,
        row.connectionType.toUpperCase(),
        row.target,
        row.commandProfile,
        row.parameters,
        row.commandHex,
        row.ledSummary,
        row.audibleResultSummary,
        row.status,
        row.attempts,
        row.lastTested,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}

export function exportComparisonToJson(
  rows: CompatibilityComparisonRow[],
  entries: ComparisonSourceEntry[]
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      comparisonMatrix: rows,
      rawAttempts: entries,
    },
    null,
    2
  );
}

export const DEFAULT_BEEP_STATE: BeepCommandState = {
  commandType: 'esc_b',
  escB: { count: 3, timing: 1 },
  escParenA: { tone: 100, count: 1, onTime: 2, offTime: 1 },
  escC: { count: 3, interval: 2, mode: 1 },
  customRawHex: '1B 42 03 01',
};

export const DEFAULT_LED_STATE: LedConfigState = {
  enabled: false,
  startPreset: 'esc_c_led_only',
  startCustomHex: '',
  resetPreset: 'esc_c_off',
  resetCustomHex: '',
};

export const DEFAULT_SEQUENCE_STEPS: SequenceStepConfig[] = [
  { kind: 'init', label: 'Printer Init (ESC @)', enabled: false },
  { kind: 'led_start', label: 'LED Start Command', enabled: true },
  { kind: 'receipt', label: 'Test Receipt', enabled: true },
  { kind: 'beep', label: 'Beep Command', enabled: true },
  { kind: 'led_reset', label: 'LED Reset Command', enabled: true },
];

export function formatHexBytes(bytes: number[]): string {
  return bytes.map((b) => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

/**
 * Strictly parses space/comma-separated 2-digit hexadecimal bytes (e.g. "1B 42 03 01").
 * Never silently modifies or pads odd-length tokens.
 */
export function parseStrictHexInput(input: string): {
  bytes: number[];
  hex: string;
  error: string | null;
} {
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      bytes: [],
      hex: '',
      error: 'Enter one or more 2-digit hex bytes (e.g. 1B 42 03 01).',
    };
  }

  const rawTokens = trimmed.split(/[\s,]+/).filter(Boolean);
  const bytes: number[] = [];

  for (const rawToken of rawTokens) {
    const token = rawToken.replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]+$/.test(token)) {
      return {
        bytes: [],
        hex: '',
        error: `Invalid hex characters in "${rawToken}". Use hexadecimal digits 0-9 and A-F.`,
      };
    }
    if (token.length !== 2) {
      return {
        bytes: [],
        hex: '',
        error: `Token "${rawToken}" must be exactly 2 hex digits per byte (e.g. 03, not 3 or 1B42).`,
      };
    }
    bytes.push(parseInt(token, 16));
  }

  if (bytes.length > MAX_RAW_BYTES) {
    return {
      bytes: [],
      hex: '',
      error: `Payload exceeds maximum allowed length of ${MAX_RAW_BYTES} bytes.`,
    };
  }

  return {
    bytes,
    hex: formatHexBytes(bytes),
    error: null,
  };
}

function validateIntRange(
  value: number,
  name: string,
  min: number,
  max: number
): string | null {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    return `${name} must be a whole integer.`;
  }
  if (value < min || value > max) {
    return `${name} must be between ${min} and ${max}.`;
  }
  return null;
}

export function buildBeepCommand(state: BeepCommandState): BuiltCommandResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let requiresConfirmation = false;

  switch (state.commandType) {
    case 'esc_b': {
      const { count, timing } = state.escB;
      const errN = validateIntRange(count, 'Beep Count (n)', 1, 9);
      const errT = validateIntRange(timing, 'Timing Parameter (t)', 1, 9);
      if (errN) errors.push(errN);
      if (errT) errors.push(errT);

      if (!errN && count > 5) {
        warnings.push(`Beep Count n=${count} is high; verify buzzer duration on target firmware.`);
      }
      if (!errT && timing > 5) {
        warnings.push(
          `Timing t=${timing} is high and may produce a multi-second buzzer sound depending on firmware units.`
        );
      }
      if (!errN && !errT && count * timing >= 20) {
        requiresConfirmation = true;
      }

      const bytes = errors.length === 0 ? [0x1b, 0x42, count, timing] : [];
      return {
        commandType: 'esc_b',
        label: 'ESC B (Vendor Buzzer)',
        classification: 'Vendor-Specific Extension',
        bytes,
        hex: formatHexBytes(bytes),
        parameterSummary: `n=${count}, t=${timing}`,
        valid: errors.length === 0,
        errors,
        warnings,
        requiresConfirmation,
      };
    }

    case 'esc_paren_a': {
      const { tone, count, onTime, offTime } = state.escParenA;
      const errTone = validateIntRange(tone, 'Tone / Pattern (n)', 1, 255);
      if (errTone) errors.push(errTone);

      if (count === 0) {
        errors.push(
          'Repeat Count c=0 (continuous/infinite repeat in Epson spec) is blocked in normal testing presets.'
        );
      } else {
        const errCount = validateIntRange(count, 'Repeat Count (c)', 1, 10);
        if (errCount) errors.push(errCount);
      }

      const errOn = validateIntRange(onTime, 'On Duration (t1)', 1, 20);
      const errOff = validateIntRange(offTime, 'Off Duration (t2)', 0, 20);
      if (errOn) errors.push(errOn);
      if (errOff) errors.push(errOff);

      if (count > 5) {
        warnings.push(`Repeat Count c=${count} exceeds 5 cycles.`);
      }
      if (onTime > 10) {
        warnings.push(`On Duration t1=${onTime} (${onTime * 100}ms per beep) is over 1 second.`);
      }
      if (!errors.length && count * (onTime + offTime) >= 40) {
        requiresConfirmation = true;
      }

      const bytes =
        errors.length === 0
          ? [0x1b, 0x28, 0x41, 0x05, 0x00, 0x61, tone, count, onTime, offTime]
          : [];
      return {
        commandType: 'esc_paren_a',
        label: 'ESC ( A (Epson fn=97)',
        classification: 'Manufacturer-Documented (Epson)',
        bytes,
        hex: formatHexBytes(bytes),
        parameterSummary: `fn=97, n=${tone}, c=${count}, t1=${onTime} (${onTime * 100}ms), t2=${offTime} (${offTime * 100}ms)`,
        valid: errors.length === 0,
        errors,
        warnings,
        requiresConfirmation,
      };
    }

    case 'esc_c': {
      const { count, interval, mode } = state.escC;
      const errM = validateIntRange(count, 'Repeat Count (m)', 1, 10);
      const errT = validateIntRange(interval, 'Interval (t)', 1, 10);
      const errMode = validateIntRange(mode, 'Alarm Mode (n)', 0, 3);
      if (errM) errors.push(errM);
      if (errT) errors.push(errT);
      if (errMode) errors.push(errMode);

      warnings.push(
        'Vendor-specific command: standard Epson printers interpret 1B 43 n (1 byte) as page length and may print trailing bytes.'
      );
      if (!errMode && mode === 3) {
        warnings.push('Mode n=3 triggers both buzzer and warning LED simultaneously.');
        requiresConfirmation = true;
      }
      if (!errM && !errT && (count > 5 || interval > 5)) {
        warnings.push(`High cycle parameters (m=${count}, t=${interval}) may cause prolonged alarm output.`);
        requiresConfirmation = true;
      }

      const bytes = errors.length === 0 ? [0x1b, 0x43, count, interval, mode] : [];
      return {
        commandType: 'esc_c',
        label: 'ESC C (Vendor Alarm / LED)',
        classification: 'Vendor-Specific Extension',
        bytes,
        hex: formatHexBytes(bytes),
        parameterSummary: `m=${count}, t=${interval}, n=${mode}`,
        valid: errors.length === 0,
        errors,
        warnings,
        requiresConfirmation,
      };
    }

    case 'bel': {
      return {
        commandType: 'bel',
        label: 'BEL (ASCII Bell)',
        classification: 'Standard ASCII Control',
        bytes: [0x07],
        hex: '07',
        parameterSummary: 'Fixed 0x07 (no parameters)',
        valid: true,
        errors: [],
        warnings: [],
        requiresConfirmation: false,
      };
    }

    case 'custom_raw': {
      const parsed = parseStrictHexInput(state.customRawHex);
      if (parsed.error) errors.push(parsed.error);
      warnings.push('Custom raw hex bytes will be transmitted directly to the printer without modification.');
      return {
        commandType: 'custom_raw',
        label: 'Custom Raw Hex',
        classification: 'Manual Hexadecimal Payload',
        bytes: parsed.bytes,
        hex: parsed.hex,
        parameterSummary: `${parsed.bytes.length} manual byte${parsed.bytes.length === 1 ? '' : 's'}`,
        valid: errors.length === 0,
        errors,
        warnings,
        requiresConfirmation: true,
      };
    }
  }
}

export function buildLedStartBytes(led: LedConfigState): BuiltLedBytes {
  if (!led.enabled || led.startPreset === 'none') {
    return { bytes: [], hex: '', valid: true, errors: [], label: 'Disabled' };
  }
  if (led.startPreset === 'esc_c_led_only') {
    const bytes = [0x1b, 0x43, 0x02, 0x02, 0x02];
    return {
      bytes,
      hex: formatHexBytes(bytes),
      valid: true,
      errors: [],
      label: 'Vendor ESC C LED Flash (1B 43 02 02 02)',
    };
  }
  const parsed = parseStrictHexInput(led.startCustomHex);
  return {
    bytes: parsed.bytes,
    hex: parsed.hex,
    valid: parsed.error === null,
    errors: parsed.error ? [`LED Start Hex: ${parsed.error}`] : [],
    label: 'Custom LED Start Hex',
  };
}

export function buildLedResetBytes(led: LedConfigState): BuiltLedBytes {
  if (!led.enabled || led.resetPreset === 'none') {
    return { bytes: [], hex: '', valid: true, errors: [], label: 'Disabled' };
  }
  if (led.resetPreset === 'esc_c_off') {
    const bytes = [0x1b, 0x43, 0x01, 0x01, 0x00];
    return {
      bytes,
      hex: formatHexBytes(bytes),
      valid: true,
      errors: [],
      label: 'Vendor ESC C Off (1B 43 01 01 00)',
    };
  }
  if (led.resetPreset === 'esc_init') {
    return {
      bytes: [...ESC_INIT_BYTES],
      hex: formatHexBytes(ESC_INIT_BYTES),
      valid: true,
      errors: [],
      label: 'ESC @ Printer Init (1B 40)',
    };
  }
  const parsed = parseStrictHexInput(led.resetCustomHex);
  return {
    bytes: parsed.bytes,
    hex: parsed.hex,
    valid: parsed.error === null,
    errors: parsed.error ? [`LED Reset Hex: ${parsed.error}`] : [],
    label: 'Custom LED Reset Hex',
  };
}

export function buildExecutionPlan(params: {
  executionMode: ExecutionMode;
  prependInit: boolean;
  beepState: BeepCommandState;
  ledState: LedConfigState;
  sequenceSteps: SequenceStepConfig[];
}): ExecutionPlan {
  const beep = buildBeepCommand(params.beepState);
  const ledStart = buildLedStartBytes(params.ledState);
  const ledReset = buildLedResetBytes(params.ledState);

  const errors: string[] = [];
  const warnings: string[] = [...beep.warnings];
  let requiresConfirmation = beep.requiresConfirmation;

  if (params.executionMode !== 'custom_sequence') {
    if (!beep.valid) errors.push(...beep.errors);
    const bytes = params.prependInit ? [...ESC_INIT_BYTES, ...beep.bytes] : [...beep.bytes];
    const hex = formatHexBytes(bytes);

    if (params.executionMode === 'beep_only') {
      const step: ExecutionPlanStep = {
        id: 'beep-only',
        kind: 'beep',
        label: params.prependInit ? `Init + ${beep.label}` : beep.label,
        enabled: true,
        isReceipt: false,
        backendMode: 'raw_only',
        bytes,
        hex,
        description: 'Send selected buzzer command only (no receipt printed).',
      };
      return {
        mode: 'beep_only',
        steps: [step],
        activeSteps: [step],
        combinedNonReceiptBytes: bytes,
        combinedNonReceiptHex: hex,
        includesReceipt: false,
        valid: errors.length === 0,
        errors,
        warnings,
        requiresConfirmation,
      };
    }

    if (params.executionMode === 'before_receipt') {
      const step: ExecutionPlanStep = {
        id: 'before-receipt',
        kind: 'beep',
        label: params.prependInit
          ? `Init + ${beep.label} → Test Receipt`
          : `${beep.label} → Test Receipt`,
        enabled: true,
        isReceipt: true,
        backendMode: 'before_receipt',
        bytes,
        hex,
        description: 'Single job: optional ESC @ + beep bytes followed by test receipt.',
      };
      return {
        mode: 'before_receipt',
        steps: [step],
        activeSteps: [step],
        combinedNonReceiptBytes: bytes,
        combinedNonReceiptHex: hex,
        includesReceipt: true,
        valid: errors.length === 0,
        errors,
        warnings,
        requiresConfirmation,
      };
    }

    // after_receipt
    const step: ExecutionPlanStep = {
      id: 'after-receipt',
      kind: 'beep',
      label: params.prependInit
        ? `Test Receipt → Init + ${beep.label}`
        : `Test Receipt → ${beep.label}`,
      enabled: true,
      isReceipt: true,
      backendMode: 'after_receipt',
      bytes,
      hex,
      description: 'Single job: test receipt followed by optional ESC @ + beep bytes.',
    };
    return {
      mode: 'after_receipt',
      steps: [step],
      activeSteps: [step],
      combinedNonReceiptBytes: bytes,
      combinedNonReceiptHex: hex,
      includesReceipt: true,
      valid: errors.length === 0,
      errors,
      warnings,
      requiresConfirmation,
    };
  }

  // Custom Sequence Mode
  const steps: ExecutionPlanStep[] = [];
  for (const cfg of params.sequenceSteps) {
    if (cfg.kind === 'init') {
      steps.push({
        id: 'seq-init',
        kind: 'init',
        label: cfg.label,
        enabled: cfg.enabled,
        isReceipt: false,
        backendMode: 'raw_only',
        bytes: [...ESC_INIT_BYTES],
        hex: formatHexBytes(ESC_INIT_BYTES),
        description: 'ESC @ hardware buffer reset/initialize.',
      });
    } else if (cfg.kind === 'led_start') {
      const hasLedStart = params.ledState.enabled && params.ledState.startPreset !== 'none';
      if (cfg.enabled && !hasLedStart) {
        errors.push('LED Start step is enabled in sequence, but LED Start is disabled or set to None.');
      }
      if (cfg.enabled && !ledStart.valid) errors.push(...ledStart.errors);
      if (cfg.enabled && params.ledState.startPreset === 'custom_hex') {
        requiresConfirmation = true;
      }
      steps.push({
        id: 'seq-led-start',
        kind: 'led_start',
        label: cfg.label,
        enabled: cfg.enabled,
        isReceipt: false,
        backendMode: 'raw_only',
        bytes: ledStart.bytes,
        hex: ledStart.hex,
        description: ledStart.label,
      });
    } else if (cfg.kind === 'receipt') {
      steps.push({
        id: 'seq-receipt',
        kind: 'receipt',
        label: cfg.label,
        enabled: cfg.enabled,
        isReceipt: true,
        backendMode: 'receipt_only',
        bytes: [],
        hex: '(Standard ESC/POS test receipt payload)',
        description: 'Prints the standard test receipt without beep or LED bytes.',
      });
    } else if (cfg.kind === 'beep') {
      if (cfg.enabled && !beep.valid) errors.push(...beep.errors);
      steps.push({
        id: 'seq-beep',
        kind: 'beep',
        label: `${cfg.label} (${beep.label})`,
        enabled: cfg.enabled,
        isReceipt: false,
        backendMode: 'raw_only',
        bytes: beep.bytes,
        hex: beep.hex,
        description: beep.parameterSummary,
      });
    } else if (cfg.kind === 'led_reset') {
      const hasLedReset = params.ledState.enabled && params.ledState.resetPreset !== 'none';
      if (cfg.enabled && !hasLedReset) {
        errors.push('LED Reset step is enabled in sequence, but LED Reset is disabled or set to None.');
      }
      if (cfg.enabled && !ledReset.valid) errors.push(...ledReset.errors);
      if (cfg.enabled && params.ledState.resetPreset === 'custom_hex') {
        requiresConfirmation = true;
      }
      steps.push({
        id: 'seq-led-reset',
        kind: 'led_reset',
        label: cfg.label,
        enabled: cfg.enabled,
        isReceipt: false,
        backendMode: 'raw_only',
        bytes: ledReset.bytes,
        hex: ledReset.hex,
        description: ledReset.label,
      });
    }
  }

  const activeSteps = steps.filter((s) => s.enabled);
  if (activeSteps.length === 0) {
    errors.push('Enable at least one step in Custom Sequence.');
  }

  const combinedNonReceiptBytes = activeSteps
    .filter((s) => !s.isReceipt)
    .flatMap((s) => s.bytes);

  return {
    mode: 'custom_sequence',
    steps,
    activeSteps,
    combinedNonReceiptBytes,
    combinedNonReceiptHex: formatHexBytes(combinedNonReceiptBytes),
    includesReceipt: activeSteps.some((s) => s.isReceipt),
    valid: errors.length === 0,
    errors: Array.from(new Set(errors)),
    warnings: Array.from(new Set(warnings)),
    requiresConfirmation,
  };
}
