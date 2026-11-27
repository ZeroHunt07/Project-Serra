import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { AppSummaryItem, logCommandExecution, loadState, upsertAppSummaries } from './store.ts';

const execFileAsync = promisify(execFile);

const ALLOWED_ROOTS = Array.from(
  new Set([path.resolve(process.cwd()), path.resolve(os.homedir())])
);

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'target',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
]);

const SENSITIVE_PATTERNS = [
  /^\.env($|\.)/i,
  /^\.ssh$/i,
  /^\.gnupg$/i,
  /^\.aws$/i,
  /^\.netrc$/i,
  /^\.npmrc$/i,
  /^id_(rsa|ed25519|ecdsa|dsa)$/i,
  /\.pem$/i,
  /\.key$/i,
];

const ALLOWED_BINARIES = new Set([
  'ls',
  'find',
  'grep',
  'rg',
  'cat',
  'head',
  'tail',
  'wc',
  'du',
  'df',
  'uname',
  'uptime',
  'free',
  'whoami',
  'pwd',
  'date',
  'which',
  'file',
  'stat',
  'tree',
  'ps',
  'git',
  'node',
  'npm',
  'npx',
  'python3',
  'pip3',
  'cargo',
  'go',
  'make',
  'lsblk',
  'lscpu',
  'ip',
  'ss',
  'mkdir',
  'touch',
  'cp',
  'mv',
  'rm',
  'rmdir',
  'tar',
  'gzip',
  'gunzip',
  'zip',
  'unzip',
  'sed',
  'awk',
  'cut',
  'sort',
  'uniq',
  'diff',
  'patch',
  'echo',
  'printf',
  'jq',
  'tee',
  'curl',
  'wget',
]);

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_PATTERNS.some((re) => re.test(name));
}

export function resolveSafePath(inputPath?: string): string {
  const state = loadState();
  const defaultBase = state.settings.workspaceRoot || process.cwd();
  const home = os.homedir();

  let raw = (inputPath || '').trim();
  if (!raw || raw === '.') {
    raw = defaultBase;
  } else if (raw === '~') {
    raw = home;
  } else if (raw.startsWith('~/')) {
    raw = path.join(home, raw.slice(2));
  }

  const resolved = path.isAbsolute(raw)
    ? path.resolve(raw)
    : path.resolve(defaultBase, raw);

  const inAllowedRoot = ALLOWED_ROOTS.some(
    (root) => resolved === root || resolved.startsWith(root + path.sep)
  );
  if (!inAllowedRoot) {
    throw new Error(
      `Access outside workspace/home roots is restricted: ${resolved}`
    );
  }

  const segments = resolved.split(path.sep).filter(Boolean);
  if (segments.some((seg) => isSensitiveName(seg))) {
    throw new Error(`Access to sensitive path segment is restricted: ${resolved}`);
  }

  return resolved;
}

export interface DirectoryEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'symlink';
  sizeBytes: number;
  modifiedAt: string;
}

export function listDirectory(
  dirPath?: string,
  includeHidden = false
): { path: string; parentPath: string | null; entries: DirectoryEntry[] } {
  const resolved = resolveSafePath(dirPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Path does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Not a directory: ${resolved}`);
  }

  const rawEntries = fs.readdirSync(resolved, { withFileTypes: true });
  const entries: DirectoryEntry[] = [];

  for (const entry of rawEntries) {
    if (!includeHidden && entry.name.startsWith('.')) continue;
    if (isSensitiveName(entry.name)) continue;

    const fullPath = path.join(resolved, entry.name);
    let sizeBytes = 0;
    let modifiedAt = '';
    try {
      const s = fs.lstatSync(fullPath);
      sizeBytes = s.size;
      modifiedAt = s.mtime.toISOString();
    } catch {
      continue;
    }

    entries.push({
      name: entry.name,
      path: fullPath,
      type: entry.isDirectory() ? 'dir' : entry.isSymbolicLink() ? 'symlink' : 'file',
      sizeBytes,
      modifiedAt,
    });
  }

  entries.sort((a, b) => {
    if (a.type === 'dir' && b.type !== 'dir') return -1;
    if (a.type !== 'dir' && b.type === 'dir') return 1;
    return a.name.localeCompare(b.name);
  });

  const parentCandidate = path.dirname(resolved);
  const parentAllowed = ALLOWED_ROOTS.some(
    (root) => parentCandidate === root || parentCandidate.startsWith(root + path.sep)
  );

  return {
    path: resolved,
    parentPath: parentAllowed && parentCandidate !== resolved ? parentCandidate : null,
    entries,
  };
}

export function findFoldersAndFiles(
  query: string,
  rootPath?: string,
  typeFilter: 'all' | 'dir' | 'file' = 'all',
  maxResults = 40
): { root: string; query: string; matches: DirectoryEntry[] } {
  const root = resolveSafePath(rootPath);
  const q = query.trim().toLowerCase();
  const matches: DirectoryEntry[] = [];
  const limit = Math.min(Math.max(maxResults, 1), 100);

  function walk(dir: string, depth: number): void {
    if (depth > 6 || matches.length >= limit) return;
    let items: fs.Dirent[];
    try {
      items = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const item of items) {
      if (matches.length >= limit) break;
      if (isSensitiveName(item.name)) continue;
      if (item.isDirectory() && IGNORED_DIRS.has(item.name)) continue;
      if (item.name.startsWith('.') && q && !q.startsWith('.')) continue;

      const fullPath = path.join(dir, item.name);
      const entryType: DirectoryEntry['type'] = item.isDirectory()
        ? 'dir'
        : item.isSymbolicLink()
          ? 'symlink'
          : 'file';

      const nameMatches = !q || item.name.toLowerCase().includes(q) || fullPath.toLowerCase().includes(q);
      const typeMatches =
        typeFilter === 'all' ||
        (typeFilter === 'dir' && entryType === 'dir') ||
        (typeFilter === 'file' && entryType === 'file');

      if (nameMatches && typeMatches) {
        try {
          const s = fs.lstatSync(fullPath);
          matches.push({
            name: item.name,
            path: fullPath,
            type: entryType,
            sizeBytes: s.size,
            modifiedAt: s.mtime.toISOString(),
          });
        } catch {
          // Ignore unreadable item
        }
      }

      if (item.isDirectory()) {
        walk(fullPath, depth + 1);
      }
    }
  }

  walk(root, 0);
  return { root, query, matches };
}

export function readFileSnippet(
  filePath: string,
  startLine = 1,
  lineCount = 160
): { path: string; totalLines: number; startLine: number; content: string; truncated: boolean } {
  const resolved = resolveSafePath(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`File not found: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    throw new Error(`Target is a directory, not a file: ${resolved}`);
  }
  if (stat.size > 512 * 1024) {
    const fd = fs.openSync(resolved, 'r');
    const buf = Buffer.alloc(16384);
    const bytesRead = fs.readSync(fd, buf, 0, 16384, 0);
    fs.closeSync(fd);
    return {
      path: resolved,
      totalLines: -1,
      startLine: 1,
      content: buf.subarray(0, bytesRead).toString('utf-8'),
      truncated: true,
    };
  }

  const raw = fs.readFileSync(resolved, 'utf-8');
  const lines = raw.split(/\r?\n/);
  const from = Math.max(1, startLine) - 1;
  const count = Math.min(Math.max(1, lineCount), 260);
  const slice = lines.slice(from, from + count);
  return {
    path: resolved,
    totalLines: lines.length,
    startLine: from + 1,
    content: slice.join('\n'),
    truncated: from + count < lines.length,
  };
}

function checkNotProtectedRoot(resolved: string) {
  const home = path.resolve(os.homedir());
  const cwd = path.resolve(process.cwd());
  const root = path.resolve('/');
  if (resolved === home || resolved === cwd || resolved === root) {
    throw new Error(`Modifying or deleting root directory (${resolved}) is strictly forbidden.`);
  }
}

export function writeFileContent(
  filePath: string,
  content: string,
  append = false
): { path: string; sizeBytes: number; written: boolean } {
  const resolved = resolveSafePath(filePath);
  checkNotProtectedRoot(resolved);

  const parentDir = path.dirname(resolved);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  if (append && fs.existsSync(resolved)) {
    fs.appendFileSync(resolved, content, 'utf-8');
  } else {
    fs.writeFileSync(resolved, content, 'utf-8');
  }

  const stat = fs.statSync(resolved);
  return { path: resolved, sizeBytes: stat.size, written: true };
}

export function editFileSnippet(
  filePath: string,
  targetText: string,
  replacementText: string
): { path: string; replacements: number; success: boolean } {
  const resolved = resolveSafePath(filePath);
  checkNotProtectedRoot(resolved);

  if (!fs.existsSync(resolved)) {
    throw new Error(`File not found: ${resolved}`);
  }

  const content = fs.readFileSync(resolved, 'utf-8');
  if (!content.includes(targetText)) {
    throw new Error(`Target text to replace was not found in ${resolved}`);
  }

  const updated = content.replaceAll(targetText, replacementText);
  fs.writeFileSync(resolved, updated, 'utf-8');

  return { path: resolved, replacements: 1, success: true };
}

export function createDirectory(dirPath: string): { path: string; created: boolean } {
  const resolved = resolveSafePath(dirPath);
  if (!fs.existsSync(resolved)) {
    fs.mkdirSync(resolved, { recursive: true });
  }
  return { path: resolved, created: true };
}

export function moveOrRenamePath(
  sourcePath: string,
  destinationPath: string
): { source: string; destination: string; moved: boolean } {
  const src = resolveSafePath(sourcePath);
  const dest = resolveSafePath(destinationPath);
  checkNotProtectedRoot(src);
  checkNotProtectedRoot(dest);

  if (!fs.existsSync(src)) {
    throw new Error(`Source path does not exist: ${src}`);
  }

  const parentDir = path.dirname(dest);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  fs.renameSync(src, dest);
  return { source: src, destination: dest, moved: true };
}

export function copyPath(
  sourcePath: string,
  destinationPath: string
): { source: string; destination: string; copied: boolean } {
  const src = resolveSafePath(sourcePath);
  const dest = resolveSafePath(destinationPath);
  checkNotProtectedRoot(dest);

  if (!fs.existsSync(src)) {
    throw new Error(`Source path does not exist: ${src}`);
  }

  const parentDir = path.dirname(dest);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  fs.cpSync(src, dest, { recursive: true });
  return { source: src, destination: dest, copied: true };
}

export function deletePath(targetPath: string): { path: string; deleted: boolean } {
  const resolved = resolveSafePath(targetPath);
  checkNotProtectedRoot(resolved);

  if (!fs.existsSync(resolved)) {
    return { path: resolved, deleted: false };
  }

  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    fs.rmSync(resolved, { recursive: true, force: true });
  } else {
    fs.unlinkSync(resolved);
  }

  return { path: resolved, deleted: true };
}

export function describePath(targetPath?: string): Record<string, unknown> {
  const resolved = resolveSafePath(targetPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Path does not exist: ${resolved}`);
  }
  const stat = fs.statSync(resolved);

  if (!stat.isDirectory()) {
    const snippet = readFileSnippet(resolved, 1, 100);
    return {
      kind: 'file',
      name: path.basename(resolved),
      path: resolved,
      sizeBytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
      extension: path.extname(resolved),
      totalLines: snippet.totalLines,
      preview: snippet.content,
    };
  }

  const listing = listDirectory(resolved, false);
  const dirs = listing.entries.filter((e) => e.type === 'dir').map((e) => e.name);
  const files = listing.entries.filter((e) => e.type === 'file');

  let packageMeta: Record<string, unknown> | null = null;
  const pkgPath = path.join(resolved, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      packageMeta = {
        name: pkg.name,
        version: pkg.version,
        description: pkg.description,
        scripts: Object.keys(pkg.scripts || {}),
        dependencies: Object.keys(pkg.dependencies || {}),
      };
    } catch {
      packageMeta = null;
    }
  }

  let readmePreview: string | null = null;
  const readmePath = path.join(resolved, 'README.md');
  if (fs.existsSync(readmePath)) {
    try {
      readmePreview = fs.readFileSync(readmePath, 'utf-8').slice(0, 1500);
    } catch {
      readmePreview = null;
    }
  }

  return {
    kind: 'directory',
    name: path.basename(resolved),
    path: resolved,
    modifiedAt: stat.mtime.toISOString(),
    subdirectoryCount: dirs.length,
    fileCount: files.length,
    subdirectories: dirs.slice(0, 30),
    topFiles: files.slice(0, 30).map((f) => ({ name: f.name, sizeBytes: f.sizeBytes })),
    hasGit: fs.existsSync(path.join(resolved, '.git')),
    packageMeta,
    readmePreview,
  };
}

function detectAppAtDir(dir: string): AppSummaryItem | null {
  const pkgPath = path.join(dir, 'package.json');
  const cargoPath = path.join(dir, 'Cargo.toml');
  const pyPath = path.join(dir, 'pyproject.toml');
  const reqPath = path.join(dir, 'requirements.txt');
  const goPath = path.join(dir, 'go.mod');
  const metaPath = path.join(dir, 'metadata.json');
  const readmePath = path.join(dir, 'README.md');

  const markers = [pkgPath, cargoPath, pyPath, reqPath, goPath, metaPath].filter((p) =>
    fs.existsSync(p)
  );
  if (markers.length === 0) return null;

  let name = path.basename(dir);
  let description = '';
  const stack: string[] = [];
  let scripts: string[] = [];

  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
      if (meta.name) name = meta.name;
      if (meta.description) description = meta.description;
    } catch {
      // ignore
    }
  }

  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
      if (pkg.name && name === path.basename(dir)) name = pkg.name;
      if (pkg.description && !description) description = pkg.description;
      scripts = Object.keys(pkg.scripts || {});
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (deps.react) stack.push('React');
      if (deps.next) stack.push('Next.js');
      if (deps.vue) stack.push('Vue');
      if (deps.svelte) stack.push('Svelte');
      if (deps.express) stack.push('Express');
      if (deps.vite) stack.push('Vite');
      if (deps.tailwindcss) stack.push('Tailwind CSS');
      if (deps.typescript) stack.push('TypeScript');
      if (deps['@google/genai']) stack.push('Gemini SDK');
      if (stack.length === 0) stack.push('Node.js');
    } catch {
      stack.push('Node.js');
    }
  }

  if (fs.existsSync(cargoPath)) stack.push('Rust');
  if (fs.existsSync(pyPath) || fs.existsSync(reqPath)) stack.push('Python');
  if (fs.existsSync(goPath)) stack.push('Go');

  if (!description && fs.existsSync(readmePath)) {
    try {
      const readme = fs.readFileSync(readmePath, 'utf-8');
      const cleanLine = readme
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith('#') && !l.startsWith('![') && !l.startsWith('```'));
      if (cleanLine) description = cleanLine.slice(0, 220);
    } catch {
      // ignore
    }
  }

  let fileCount = 0;
  let lastModified = new Date().toISOString();
  try {
    const stat = fs.statSync(dir);
    lastModified = stat.mtime.toISOString();
    const entries = fs.readdirSync(dir);
    fileCount = entries.filter((e) => !IGNORED_DIRS.has(e)).length;
  } catch {
    // ignore
  }

  let gitBranch: string | undefined;
  const gitHead = path.join(dir, '.git', 'HEAD');
  if (fs.existsSync(gitHead)) {
    try {
      const head = fs.readFileSync(gitHead, 'utf-8').trim();
      const match = head.match(/ref: refs\/heads\/(.+)/);
      gitBranch = match ? match[1] : head.slice(0, 8);
    } catch {
      // ignore
    }
  }

  const stackLabel = stack.length > 0 ? stack.join(', ') : 'Linux Project';
  const summary =
    description ||
    `${name} is a ${stackLabel} application located at ${dir} with ${fileCount} top-level entries${
      scripts.length ? ` and scripts (${scripts.slice(0, 5).join(', ')})` : ''
    }.`;

  return {
    id: crypto.createHash('sha1').update(dir).digest('hex').slice(0, 12),
    name,
    path: dir,
    stack: Array.from(new Set(stack)),
    description: description || `${stackLabel} project`,
    summary,
    scripts,
    fileCount,
    gitBranch,
    lastModified,
    lastScannedAt: new Date().toISOString(),
  };
}

export function scanAppsInWorkspace(rootPath?: string): AppSummaryItem[] {
  const candidates = new Set<string>();
  const resolvedRoot = resolveSafePath(rootPath);
  candidates.add(resolvedRoot);

  // Check common Linux project parent directories in home as well
  const home = os.homedir();
  const commonProjectParents = ['Projects', 'projects', 'dev', 'code', 'workspace', 'Workspace', 'src'];
  for (const folder of commonProjectParents) {
    const p = path.join(home, folder);
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
      candidates.add(p);
    }
  }

  const discovered: AppSummaryItem[] = [];
  const seenPaths = new Set<string>();

  function scanDir(dir: string, depth: number): void {
    if (depth > 3 || discovered.length >= 40) return;
    const baseName = path.basename(dir);
    if (IGNORED_DIRS.has(baseName) || isSensitiveName(baseName)) return;

    const app = detectAppAtDir(dir);
    if (app && !seenPaths.has(dir)) {
      seenPaths.add(dir);
      discovered.push(app);
      // Do not descend into sub-packages of an app unless root itself
      if (depth > 0) return;
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name) || isSensitiveName(entry.name)) {
        continue;
      }
      scanDir(path.join(dir, entry.name), depth + 1);
    }
  }

  for (const root of candidates) {
    scanDir(root, 0);
  }

  return upsertAppSummaries(discovered);
}

function parseCommandTokens(commandString: string): string[] {
  const trimmed = commandString.trim();
  if (!trimmed) {
    throw new Error('Command cannot be empty.');
  }
  if (/[\n\r;`$|><]/.test(trimmed)) {
    throw new Error(
      'Shell operators (;, &&, ||, |, redirects, subshells) are blocked for safety. Run one direct command at a time.'
    );
  }

  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (quote) {
    throw new Error('Unclosed quote in command.');
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export async function runSafeLinuxCommand(
  commandString: string,
  cwdInput?: string
): Promise<{
  command: string;
  cwd: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}> {
  const tokens = parseCommandTokens(commandString);
  const binary = path.basename(tokens[0]);
  if (!ALLOWED_BINARIES.has(binary)) {
    throw new Error(
      `Command "${binary}" is not in the permitted Linux tool set (${Array.from(ALLOWED_BINARIES).slice(0, 15).join(', ')}, ...).`
    );
  }

  const cwd = resolveSafePath(cwdInput);
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    throw new Error(`Working directory does not exist: ${cwd}`);
  }

  const sanitizedEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (/(KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL)/i.test(k)) continue;
    sanitizedEnv[k] = v;
  }

  const startedAt = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(binary, tokens.slice(1), {
      cwd,
      timeout: 15000,
      maxBuffer: 512 * 1024,
      env: sanitizedEnv,
    });
    const durationMs = Date.now() - startedAt;
    const result = {
      command: commandString.trim(),
      cwd,
      exitCode: 0,
      stdout: stdout.slice(0, 16000),
      stderr: stderr.slice(0, 4000),
      durationMs,
    };
    logCommandExecution(result);
    return result;
  } catch (err: unknown) {
    const durationMs = Date.now() - startedAt;
    const execErr = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    const exitCode = typeof execErr.code === 'number' ? execErr.code : 1;
    const result = {
      command: commandString.trim(),
      cwd,
      exitCode,
      stdout: (execErr.stdout || '').slice(0, 16000),
      stderr: (execErr.stderr || execErr.message || 'Command failed').slice(0, 4000),
      durationMs,
    };
    logCommandExecution(result);
    return result;
  }
}

export function getLinuxSystemSummary(): {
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
} {
  const state = loadState();
  return {
    hostname: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    uptimeSeconds: Math.floor(os.uptime()),
    cpus: os.cpus().length,
    totalMemBytes: os.totalmem(),
    freeMemBytes: os.freemem(),
    homeDir: os.homedir(),
    workspaceRoot: state.settings.workspaceRoot,
    user: os.userInfo().username,
  };
}
