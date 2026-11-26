import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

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

const DATA_DIR = path.join(process.cwd(), '.kestrel-data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

const DEFAULT_STATE: PersistentState = {
  memories: [],
  reports: [],
  appSummaries: [],
  commandHistory: [],
  settings: {
    workspaceRoot: process.cwd(),
    autoSpeak: false,
    orbCorner: 'bottom-right',
    startMinimized: false,
  },
};

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

let stateCache: PersistentState | null = null;

export function loadState(): PersistentState {
  if (stateCache) {
    return stateCache;
  }
  ensureDataDir();
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistentState>;
      stateCache = {
        memories: Array.isArray(parsed.memories) ? parsed.memories : [],
        reports: Array.isArray(parsed.reports) ? parsed.reports : [],
        appSummaries: Array.isArray(parsed.appSummaries) ? parsed.appSummaries : [],
        commandHistory: Array.isArray(parsed.commandHistory) ? parsed.commandHistory : [],
        settings: {
          ...DEFAULT_STATE.settings,
          ...(parsed.settings || {}),
        },
      };
      return stateCache;
    }
  } catch (err) {
    console.error('Failed to load Kestrel state, using defaults:', err);
  }
  stateCache = structuredClone(DEFAULT_STATE);
  saveState(stateCache);
  return stateCache;
}

export function saveState(state: PersistentState): void {
  ensureDataDir();
  stateCache = state;
  const tempFile = path.join(DATA_DIR, `state.${process.pid}.tmp`);
  fs.writeFileSync(tempFile, JSON.stringify(state, null, 2), 'utf-8');
  fs.renameSync(tempFile, STATE_FILE);
}

export function addMemory(
  content: string,
  category: MemoryItem['category'] = 'general',
  tags: string[] = []
): MemoryItem {
  const state = loadState();
  const item: MemoryItem = {
    id: crypto.randomUUID(),
    content: content.trim(),
    category,
    tags: tags.map((t) => t.trim()).filter(Boolean),
    createdAt: new Date().toISOString(),
  };
  state.memories.unshift(item);
  saveState(state);
  return item;
}

export function removeMemory(id: string): boolean {
  const state = loadState();
  const before = state.memories.length;
  state.memories = state.memories.filter((m) => m.id !== id);
  if (state.memories.length !== before) {
    saveState(state);
    return true;
  }
  return false;
}

export function addReport(
  title: string,
  summary: string,
  contentMarkdown: string,
  category: ReportItem['category'] = 'general',
  saveToDisk = true
): ReportItem {
  const state = loadState();
  let filePath: string | undefined;

  if (saveToDisk) {
    const reportsDir = path.join(DATA_DIR, 'reports');
    if (!fs.existsSync(reportsDir)) {
      fs.mkdirSync(reportsDir, { recursive: true });
    }
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'report';
    const fileName = `${new Date().toISOString().slice(0, 10)}-${slug}.md`;
    const resolved = path.join(reportsDir, fileName);
    fs.writeFileSync(resolved, `# ${title}\n\n${contentMarkdown}\n`, 'utf-8');
    filePath = resolved;
  }

  const report: ReportItem = {
    id: crypto.randomUUID(),
    title: title.trim(),
    summary: summary.trim(),
    contentMarkdown,
    category,
    filePath,
    createdAt: new Date().toISOString(),
  };
  state.reports.unshift(report);
  saveState(state);
  return report;
}

export function removeReport(id: string): boolean {
  const state = loadState();
  const target = state.reports.find((r) => r.id === id);
  if (!target) return false;
  if (target.filePath && fs.existsSync(target.filePath)) {
    try {
      fs.unlinkSync(target.filePath);
    } catch {
      // Ignore file removal error if already missing
    }
  }
  state.reports = state.reports.filter((r) => r.id !== id);
  saveState(state);
  return true;
}

export function upsertAppSummaries(items: AppSummaryItem[]): AppSummaryItem[] {
  const state = loadState();
  const byPath = new Map(state.appSummaries.map((a) => [a.path, a]));
  for (const item of items) {
    const existing = byPath.get(item.path);
    byPath.set(item.path, {
      ...item,
      id: existing?.id || item.id,
      summary: item.summary || existing?.summary || item.description,
    });
  }
  state.appSummaries = Array.from(byPath.values()).sort((a, b) =>
    b.lastModified.localeCompare(a.lastModified)
  );
  saveState(state);
  return state.appSummaries;
}

export function logCommandExecution(entry: Omit<CommandLogItem, 'id' | 'executedAt'>): CommandLogItem {
  const state = loadState();
  const item: CommandLogItem = {
    ...entry,
    id: crypto.randomUUID(),
    executedAt: new Date().toISOString(),
  };
  state.commandHistory.unshift(item);
  if (state.commandHistory.length > 100) {
    state.commandHistory = state.commandHistory.slice(0, 100);
  }
  saveState(state);
  return item;
}

export function updateSettings(partial: Partial<AssistantSettings>): AssistantSettings {
  const state = loadState();
  const home = os.homedir();
  const cwd = process.cwd();
  let nextRoot = partial.workspaceRoot ?? state.settings.workspaceRoot;
  if (nextRoot === '~') {
    nextRoot = home;
  } else if (nextRoot.startsWith('~/')) {
    nextRoot = path.join(home, nextRoot.slice(2));
  }
  const resolvedRoot = path.resolve(nextRoot);
  const allowed =
    resolvedRoot === cwd ||
    resolvedRoot.startsWith(cwd + path.sep) ||
    resolvedRoot === home ||
    resolvedRoot.startsWith(home + path.sep);

  state.settings = {
    ...state.settings,
    ...partial,
    workspaceRoot: allowed && fs.existsSync(resolvedRoot) ? resolvedRoot : state.settings.workspaceRoot,
  };
  saveState(state);
  return state.settings;
}
