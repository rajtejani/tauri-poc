// Shared types used by both main process and renderer

export interface Device {
  id: string;
  name: string;
  type: 'desktop' | 'mobile' | 'tablet' | 'unknown';
  connected: boolean;
  lastSeen: string; // ISO timestamp
}

/**
 * Canonical task shape — matches the mobile Socket.IO contract
 * (see Offline-First-Assets/artifacts/task-sync-mobile/SOCKET_CONTRACT.md).
 */
export interface Task {
  id: string;
  title: string;
  description: string | null;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
  deviceId: string;
  /** Soft-delete tombstone; null when the task is active. */
  deletedAt: string | null;
}

export interface SyncEvent {
  id: string;
  type: EventType;
  payload: unknown;
  timestamp: string;
  deviceId?: string;
}

export type EventType =
  | 'device:connect'
  | 'device:disconnect'
  | 'task:create'
  | 'task:update'
  | 'task:delete'
  | 'task:list'
  | 'server:start'
  | 'db:write';

export interface LogEntry {
  id: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  timestamp: string;
  meta?: Record<string, unknown>;
}

export interface ServerStatus {
  running: boolean;
  port: number;
  ipAddress: string;
  startedAt: string | null;
}

export interface DatabaseStatus {
  connected: boolean;
  path: string;
  size?: number;
}

export interface AppStatus {
  server: ServerStatus;
  database: DatabaseStatus;
  connectedDevices: Device[];
  pendingSyncCount: number;
  logs: LogEntry[];
}

// IPC channel definitions — single source of truth
export const IPC_CHANNELS = {
  // Renderer -> Main
  GET_APP_STATUS: 'app:get-status',
  GET_TASKS: 'tasks:get-all',
  CREATE_TASK: 'tasks:create',
  UPDATE_TASK: 'tasks:update',
  DELETE_TASK: 'tasks:delete',
  GET_DEVICES: 'devices:get-all',
  // Main -> Renderer (push events)
  TASK_UPDATED: 'tasks:updated',
  DEVICE_CHANGED: 'devices:changed',
  LOG_ENTRY: 'log:entry',
  STATUS_CHANGED: 'status:changed',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

// Socket.IO wire payloads (mobile client contract)
export interface TaskMutationPayload {
  operationId: string;
  deviceId: string;
  task: Task;
}

export interface MutationAck {
  operationId: string;
  success: boolean;
  conflict?: boolean;
  resolvedTask?: Task;
  error?: string;
}

export interface SyncRequestPayload {
  deviceId: string;
  since: string | null;
  /** Max tasks per page. Host defaults to SYNC_TASK_PAGE_SIZE. */
  limit?: number;
  /** Continue after this row (ASC sync order). Omit/null for first page. */
  cursor?: TaskCursor | null;
}

export interface SyncResponsePayload {
  tasks: Task[];
  serverTime: string;
  hasMore: boolean;
  nextCursor: TaskCursor | null;
}

/** Keyset cursor for paged sync / list queries. */
export interface TaskCursor {
  updatedAt: string;
  id: string;
}

export type TaskListFilter = 'all' | 'pending' | 'completed';

export interface TaskListQuery {
  limit?: number;
  cursor?: TaskCursor | null;
  filter?: TaskListFilter;
}

export interface TaskListPage {
  tasks: Task[];
  totalCount: number;
  pendingCount: number;
  completedCount: number;
  hasMore: boolean;
  nextCursor: TaskCursor | null;
}

/** UI list page size (desktop + mobile FlatList window). */
export const UI_TASK_PAGE_SIZE = 100;

/** Sync pull chunk size — mobile and desktop host must match. */
export const SYNC_TASK_PAGE_SIZE = 500;

export interface SocketDeviceConnectPayload {
  deviceId: string;
  name: string;
  type: Device['type'];
}

export interface SocketTaskPayload {
  task: Task;
  sourceDeviceId?: string;
}

export interface SocketTaskListPayload {
  tasks: Task[];
}

export type CreateTaskInput = Pick<Task, 'title'> & { description?: string | null };
export type UpdateTaskInput = Partial<Pick<Task, 'title' | 'description' | 'completed'>> & { id: string };

export interface PrinterConfig {
  name: string;
  ip: string;
  port: number;
  width: '58mm' | '80mm' | '110mm';
  /** Defaults to network when omitted (legacy configs). */
  connectionType?: 'network' | 'usb';
  /** Windows USB port (USB001) or CUPS usb:// URI on macOS/Linux. */
  usbPortName?: string;
}

export interface PrintReceiptArgs {
  width: string;
  connectionType?: 'network' | 'usb';
  ip?: string;
  port?: number;
  /** OS printer queue name — required for USB printing. */
  name?: string;
}

/** OS-discovered USB-attached printer (Windows Get-Printer / CUPS lpstat). */
export interface UsbPrinterInfo {
  name: string;
  portName: string;
  status: string;
}

/** Script / font family hint for a receipt line (canvas rendering). */
export type ReceiptScript =
  | 'latin'
  | 'devanagari'
  | 'bengali'
  | 'gujarati'
  | 'gurmukhi'
  | 'tamil'
  | 'telugu'
  | 'kannada'
  | 'malayalam'
  | 'oriya';

export type ReceiptAlign = 'left' | 'center' | 'right';

export interface ReceiptLine {
  id: string;
  text: string;
  script: ReceiptScript;
  sizePx: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  align: ReceiptAlign;
  /** Blank spacer line (ignores text). */
  blank?: boolean;
  /** When true, Gujarati runs add gujaratiSizeDelta to sizePx (Latin unchanged). */
  gujaratiPlusOne?: boolean;
  /** Extra px for Gujarati runs when gujaratiPlusOne is true (default 1). */
  gujaratiSizeDelta?: number;
}

export interface ReceiptTemplate {
  dotWidth: number;
  paddingPx: number;
  lineGapPx: number;
  lines: ReceiptLine[];
}

/** ESC/POS raster encoding (GS v 0 vs legacy ESC * bit image). */
export type RasterMode = 'gsv0' | 'escstar';

/** Monochrome raster rows: each byte is 8 horizontal dots, MSB = leftmost, 1 = black. */
export interface PrintRasterArgs {
  widthDots: number;
  height: number;
  /** Flat packed rows: height * ceil(widthDots/8) bytes, row-major. */
  rows: number[];
  mode?: RasterMode;
  connectionType?: 'network' | 'usb';
  ip?: string;
  port?: number;
  name?: string;
}

export interface SelftestPrintArgs {
  connectionType?: 'network' | 'usb';
  ip?: string;
  port?: number;
  name?: string;
}

/** Paper width to dot width at 203 dpi (8 dots/mm). */
export const PAPER_WIDTH_DOTS: Record<PrinterConfig['width'], number> = {
  '58mm': 384,
  '80mm': 576,
  '110mm': 832,
};

export type PrinterTestMode =
  | 'raw_only'
  | 'before_receipt'
  | 'after_receipt'
  | 'receipt_only';

export interface SendPrinterTestArgs {
  /** Raw ESC/POS bytes (0-255 each) to transmit. */
  rawBytes: number[];
  mode: PrinterTestMode;
  prependInit?: boolean;
  width: string;
  connectionType?: 'network' | 'usb';
  ip?: string;
  port?: number;
  /** OS printer queue name — required for USB printing. */
  name?: string;
  printerLabel?: string;
}

export type BeepCommandType =
  | 'esc_b'
  | 'esc_paren_a'
  | 'esc_c'
  | 'bel'
  | 'custom_raw';

export type PrinterBrandProfileId =
  | 'generic'
  | 'posiflow'
  | 'xprinter'
  | 'epson'
  | 'rongta'
  | 'custom';

export type TestObservation =
  | 'Short Beep — Working'
  | 'Long Beep — 10–12 Seconds'
  | 'No Sound'
  | 'Multiple Unexpected Beeps'
  | 'LED Working'
  | 'LED Not Working'
  | 'Garbage Printed'
  | 'Printer Unresponsive'
  | 'Command Ignored'
  | 'Other';

export type CompatibilityStatus =
  | 'Working'
  | 'Failed'
  | 'Unsupported'
  | 'Unverified'
  | 'Pending';

export interface PrinterTestResult {
  success: boolean;
  target: string;
  connectionType: 'network' | 'usb';
  mode: PrinterTestMode;
  byteCount: number;
  /** Exact transmitted payload in space-separated uppercase hex. */
  bytesSentHex: string;
  durationMs: number;
}

