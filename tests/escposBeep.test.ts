import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBeepCommand,
  buildCompatibilityComparisonRows,
  buildExecutionPlan,
  buildLedResetBytes,
  buildLedStartBytes,
  DEFAULT_BEEP_STATE,
  DEFAULT_LED_STATE,
  DEFAULT_SEQUENCE_STEPS,
  deriveCompatibilityStatus,
  exportComparisonToCsv,
  exportComparisonToJson,
  parseStrictHexInput,
  type ComparisonSourceEntry,
} from '../src/renderer/lib/escposBeep.ts';

test('ESC B generates exact bytes for default and custom parameters', () => {
  const def = buildBeepCommand(DEFAULT_BEEP_STATE);
  assert.equal(def.valid, true);
  assert.deepEqual(def.bytes, [0x1b, 0x42, 0x03, 0x01]);
  assert.equal(def.hex, '1B 42 03 01');
  assert.equal(def.requiresConfirmation, false);

  const custom = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_b',
    escB: { count: 5, timing: 2 },
  });
  assert.equal(custom.valid, true);
  assert.deepEqual(custom.bytes, [0x1b, 0x42, 0x05, 0x02]);
  assert.equal(custom.hex, '1B 42 05 02');
});

test('ESC B validates bounds and warns on high values', () => {
  const minOk = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_b',
    escB: { count: 1, timing: 1 },
  });
  assert.equal(minOk.valid, true);

  const maxOk = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_b',
    escB: { count: 9, timing: 9 },
  });
  assert.equal(maxOk.valid, true);
  assert.equal(maxOk.warnings.length, 2);
  assert.equal(maxOk.requiresConfirmation, true);

  const zeroCount = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_b',
    escB: { count: 0, timing: 1 },
  });
  assert.equal(zeroCount.valid, false);

  const overTiming = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_b',
    escB: { count: 2, timing: 10 },
  });
  assert.equal(overTiming.valid, false);

  const decimalCount = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_b',
    escB: { count: 2.5, timing: 1 },
  });
  assert.equal(decimalCount.valid, false);
});

test('ESC ( A generates documented Epson fn=97 sequence and blocks continuous c=0', () => {
  const epson = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_paren_a',
    escParenA: { tone: 100, count: 1, onTime: 2, offTime: 1 },
  });
  assert.equal(epson.valid, true);
  assert.deepEqual(
    epson.bytes,
    [0x1b, 0x28, 0x41, 0x05, 0x00, 0x61, 0x64, 0x01, 0x02, 0x01]
  );
  assert.equal(epson.hex, '1B 28 41 05 00 61 64 01 02 01');

  const continuousBlocked = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_paren_a',
    escParenA: { tone: 100, count: 0, onTime: 2, offTime: 1 },
  });
  assert.equal(continuousBlocked.valid, false);
  assert.ok(continuousBlocked.errors[0].includes('continuous/infinite'));

  const outOfRange = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_paren_a',
    escParenA: { tone: 256, count: 1, onTime: 21, offTime: 0 },
  });
  assert.equal(outOfRange.valid, false);
  assert.equal(outOfRange.errors.length, 2);
});

test('ESC C generates vendor alarm bytes and flags mode=3 confirmation', () => {
  const buzzerOnly = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_c',
    escC: { count: 3, interval: 2, mode: 1 },
  });
  assert.equal(buzzerOnly.valid, true);
  assert.deepEqual(buzzerOnly.bytes, [0x1b, 0x43, 0x03, 0x02, 0x01]);
  assert.equal(buzzerOnly.hex, '1B 43 03 02 01');
  assert.equal(buzzerOnly.requiresConfirmation, false);

  const combinedAlarm = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_c',
    escC: { count: 2, interval: 2, mode: 3 },
  });
  assert.equal(combinedAlarm.valid, true);
  assert.equal(combinedAlarm.requiresConfirmation, true);

  const invalidMode = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'esc_c',
    escC: { count: 2, interval: 2, mode: 4 },
  });
  assert.equal(invalidMode.valid, false);
});

test('BEL generates fixed 0x07 byte', () => {
  const bel = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'bel',
  });
  assert.equal(bel.valid, true);
  assert.deepEqual(bel.bytes, [0x07]);
  assert.equal(bel.hex, '07');
  assert.equal(bel.requiresConfirmation, false);
});

test('Custom Raw Hex parses strictly and rejects malformed or odd-length input', () => {
  const valid = parseStrictHexInput('0x1b, 42 03 01');
  assert.equal(valid.error, null);
  assert.deepEqual(valid.bytes, [0x1b, 0x42, 0x03, 0x01]);
  assert.equal(valid.hex, '1B 42 03 01');

  const empty = parseStrictHexInput('   ');
  assert.ok(empty.error);

  const invalidChars = parseStrictHexInput('1B ZZ 01');
  assert.ok(invalidChars.error);

  const oddToken = parseStrictHexInput('1B 42 3 01');
  assert.ok(oddToken.error);

  const concatenated = parseStrictHexInput('1B420301');
  assert.ok(concatenated.error);

  const customCmd = buildBeepCommand({
    ...DEFAULT_BEEP_STATE,
    commandType: 'custom_raw',
    customRawHex: '1B 40 07',
  });
  assert.equal(customCmd.valid, true);
  assert.equal(customCmd.requiresConfirmation, true);
  assert.deepEqual(customCmd.bytes, [0x1b, 0x40, 0x07]);
});

test('Independent LED builders and Custom Sequence plan preserve order and validation', () => {
  const ledStart = buildLedStartBytes({
    ...DEFAULT_LED_STATE,
    enabled: true,
    startPreset: 'esc_c_led_only',
  });
  assert.equal(ledStart.valid, true);
  assert.deepEqual(ledStart.bytes, [0x1b, 0x43, 0x02, 0x02, 0x02]);

  const ledReset = buildLedResetBytes({
    ...DEFAULT_LED_STATE,
    enabled: true,
    resetPreset: 'esc_c_off',
  });
  assert.equal(ledReset.valid, true);
  assert.deepEqual(ledReset.bytes, [0x1b, 0x43, 0x01, 0x01, 0x00]);

  // Sequence with LED steps enabled while LED wrapper is disabled should fail validation
  const invalidSeq = buildExecutionPlan({
    executionMode: 'custom_sequence',
    prependInit: false,
    beepState: DEFAULT_BEEP_STATE,
    ledState: { ...DEFAULT_LED_STATE, enabled: false },
    sequenceSteps: DEFAULT_SEQUENCE_STEPS,
  });
  assert.equal(invalidSeq.valid, false);
  assert.ok(invalidSeq.errors.length >= 2);

  // Sequence with LED enabled is valid and preserves order: led_start -> receipt -> beep -> led_reset
  const validSeq = buildExecutionPlan({
    executionMode: 'custom_sequence',
    prependInit: false,
    beepState: DEFAULT_BEEP_STATE,
    ledState: { ...DEFAULT_LED_STATE, enabled: true },
    sequenceSteps: DEFAULT_SEQUENCE_STEPS,
  });
  assert.equal(validSeq.valid, true);
  assert.deepEqual(
    validSeq.activeSteps.map((s) => s.kind),
    ['led_start', 'receipt', 'beep', 'led_reset']
  );
  assert.equal(
    validSeq.combinedNonReceiptHex,
    '1B 43 02 02 02 1B 42 03 01 1B 43 01 01 00'
  );
});

test('Compatibility comparison groups by model/command, separates USB vs LAN, and exports CSV/JSON', () => {
  assert.equal(deriveCompatibilityStatus('Short Beep — Working', true, false), 'Working');
  assert.equal(deriveCompatibilityStatus('Long Beep — 10–12 Seconds', true, false), 'Failed');
  assert.equal(deriveCompatibilityStatus('Command Ignored', true, false), 'Unsupported');
  assert.equal(deriveCompatibilityStatus('', true, false), 'Unverified');
  assert.equal(deriveCompatibilityStatus('', false, true), 'Pending');

  const base: Omit<ComparisonSourceEntry, 'id' | 'connectionType' | 'target' | 'manufacturer' | 'modelLabel' | 'observation' | 'compatibilityStatus'> = {
    timestamp: '13:20:00',
    printerName: 'Counter Printer',
    brandProfile: 'xprinter',
    firmwareVersion: 'V1.0',
    commandProfile: 'ESC B (Vendor Buzzer)',
    parameters: 'n=3, t=1',
    executionMode: 'Mode 1: Beep Only',
    ledSummary: 'Disabled',
    initPrepended: false,
    commandHex: '1B 42 03 01',
    byteCount: 4,
    durationMs: 25,
    success: true,
    audibleDuration: '11s',
    audiblePulses: '1 continuous',
    ledBehavior: 'Not Applicable',
    receiptResult: 'Not Printed',
    cutResult: 'Not Applicable',
    note: '',
  };

  const entries: ComparisonSourceEntry[] = [
    {
      ...base,
      id: '1',
      manufacturer: 'Xprinter',
      modelLabel: 'XP-Q800',
      connectionType: 'network',
      target: '192.168.1.50:9100',
      observation: 'Long Beep — 10–12 Seconds',
      compatibilityStatus: 'Failed',
    },
    {
      ...base,
      id: '2',
      manufacturer: 'Xprinter',
      modelLabel: 'XP-Q800',
      connectionType: 'usb',
      target: 'XP_Q800_USB',
      observation: 'Long Beep — 10–12 Seconds',
      compatibilityStatus: 'Failed',
    },
    {
      ...base,
      id: '3',
      manufacturer: 'Posiflow',
      modelLabel: 'PF-80',
      connectionType: 'network',
      target: '192.168.1.6:9100',
      observation: 'Short Beep — Working',
      compatibilityStatus: 'Working',
      audibleDuration: '0.3s',
      audiblePulses: '3',
    },
  ];

  const rows = buildCompatibilityComparisonRows(entries);
  assert.equal(rows.length, 3); // Posiflow LAN + Xprinter LAN + Xprinter USB kept separate
  assert.equal(rows[0].manufacturer, 'Posiflow');
  assert.equal(rows[0].status, 'Working');
  assert.equal(rows[1].connectionType, 'network');
  assert.equal(rows[2].connectionType, 'usb');

  const csv = exportComparisonToCsv(rows);
  assert.ok(csv.includes('Manufacturer,Model,Firmware'));
  assert.ok(csv.includes('"n=3, t=1"'));
  assert.ok(csv.includes('Long Beep — 10–12 Seconds · ~11s · 1 continuous pulse(s)'));

  const json = JSON.parse(exportComparisonToJson(rows, entries));
  assert.equal(json.comparisonMatrix.length, 3);
  assert.equal(json.rawAttempts.length, 3);
});
