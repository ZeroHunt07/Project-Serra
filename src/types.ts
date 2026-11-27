export interface MemoryItem {
  id: string;
  content: string;
  category: 'preference' | 'project' | 'reminder' | 'system' | 'general';
  tags: string[];
  createdAt: string;
}

export interface ReportItem {
  id: string;
  title: string;
  summary: string;
  contentMarkdown: string;
  category: 'apps' | 'folder' | 'system' | 'work' | 'general';
  filePath?: string;
  createdAt: string;
}

export interface AppSummaryItem {
  id: string;
  name: string;
  path: string;
  stack: string[];
  description: string;
  summary: string;
  scripts: string[];
  fileCount: number;
  gitBranch?: string;
  lastModified: string;
  lastScannedAt: string;
}

export interface CommandLogItem {
  id: string;
  command: string;
  cwd: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  executedAt: string;
}

export interface AssistantSettings {
  workspaceRoot: string;
  autoSpeak: boolean;
  orbCorner: 'bottom-right' | 'bottom-left';
  startMinimized: boolean;
}

export interface PersistentState {
  memories: MemoryItem[];
  reports: ReportItem[];
  appSummaries: AppSummaryItem[];
  commandHistory: CommandLogItem[];
  settings: AssistantSettings;
}

export interface LinuxSystemSummary {
  hostname: string;
  platform: string;
  release: string;
  arch: string;
  uptimeSeconds: number;
  cpus: number;
  totalMemBytes: number;
  freeMemBytes: number;
  homeDir: string;
  workspaceRoot: string;
  user: string;
}

export interface DirectoryEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'symlink';
  sizeBytes: number;
  modifiedAt: string;
}

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  result?: unknown;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  toolTrace?: ToolTraceEntry[];
  createdAt: string;
  isError?: boolean;
}

export interface KestrelDesktopBridge {
  isNativeDesktop: boolean;
  platform: string;
  hideOrb: () => void;
  wakeOrb: () => void;
  openWorkspace: () => void;
  setCorner: (corner: 'bottom-right' | 'bottom-left') => void;
  onWakeSignal: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    kestrelDesktop?: KestrelDesktopBridge;
  }
}
