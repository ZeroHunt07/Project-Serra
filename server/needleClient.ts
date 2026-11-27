/**
 * Serra — Cactus Needle 3 Local Router
 *
 * Spawns a persistent Python sidecar (needle_sidecar.py) and routes simple,
 * well-defined tool-call decisions to Needle 3 locally (8–29 MB, <150ms on CPU).
 *
 * Complex or ambiguous queries fall back to Gemini automatically.
 */
import { ChildProcess, spawn } from 'child_process';
import { join } from 'path';

// ── Needle tool schemas exposed to the local router ────────────────────────
export interface NeedleFunctionCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface NeedleResult {
  function_calls: NeedleFunctionCall[];
  confidence: number | null;
  none: boolean;
  error?: string;
}

// Subset of Serra tools that Needle handles well (deterministic, low-ambiguity)
const NEEDLE_TOOL_SCHEMAS = [
  {
    name: 'run_linux_command',
    description:
      'Run a safe Linux shell command on the user system. Use for ls, find, cat, grep, ps, df, free, etc.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The shell command to execute.' },
      },
      required: ['command'],
    },
  },
  {
    name: 'list_directory',
    description: 'List the contents of a directory.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute or relative path to directory.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'read_file',
    description: 'Read a file from the filesystem.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path to the file.' },
        startLine: { type: 'integer', description: 'First line to read (1-indexed).' },
        endLine: { type: 'integer', description: 'Last line to read (inclusive).' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description: 'Write content to a file (creates or overwrites).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path to the file.' },
        content: { type: 'string', description: 'Content to write.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'create_directory',
    description: 'Create a directory and all missing parents.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path to create.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'delete_file',
    description: 'Delete a file or empty directory permanently.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path to the file or directory.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'move_file',
    description: 'Move or rename a file or directory.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Source path.' },
        to: { type: 'string', description: 'Destination path.' },
      },
      required: ['from', 'to'],
    },
  },
];

// ── Sidecar process lifecycle ────────────────────────────────────────────────
let sidecarProc: ChildProcess | null = null;
let sidecarReady = false;
let pendingResolvers: Array<(result: NeedleResult) => void> = [];
let lineBuffer = '';

const SIDECAR_PATH = join(process.cwd(), 'server', 'needle_sidecar.py');
const PYTHON_BIN =
  process.env.NEEDLE_PYTHON_BIN ||
  '/home/noroot/.local/bin/python3' ||
  'python3';

/** Minimum confidence threshold to trust Needle's routing decision */
const MIN_CONFIDENCE = 0.72;

function launchSidecar() {
  if (sidecarProc && !sidecarProc.killed) return;

  sidecarProc = spawn(PYTHON_BIN, [SIDECAR_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONUNBUFFERED: '1' },
  });

  sidecarProc.stdout?.on('data', (chunk: Buffer) => {
    lineBuffer += chunk.toString();
    const lines = lineBuffer.split('\n');
    lineBuffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const result = JSON.parse(line) as NeedleResult;
        const resolver = pendingResolvers.shift();
        if (resolver) resolver(result);
      } catch {
        // skip malformed line
      }
    }
  });

  sidecarProc.stderr?.on('data', (chunk: Buffer) => {
    // Needle prints download progress to stderr — suppress in production
    const msg = chunk.toString();
    if (process.env.NEEDLE_DEBUG) process.stderr.write('[needle] ' + msg);
  });

  sidecarProc.on('exit', () => {
    sidecarProc = null;
    sidecarReady = false;
    // Drain any pending resolvers with an error
    for (const r of pendingResolvers) {
      r({ function_calls: [], confidence: null, none: true, error: 'sidecar exited' });
    }
    pendingResolvers = [];
  });

  sidecarReady = true;
}

/** Send a request to the Needle sidecar and get back a tool-call decision. */
async function queryNeedle(text: string, system?: string): Promise<NeedleResult> {
  return new Promise((resolve) => {
    launchSidecar();

    if (!sidecarProc || !sidecarProc.stdin) {
      resolve({ function_calls: [], confidence: null, none: true, error: 'sidecar unavailable' });
      return;
    }

    pendingResolvers.push(resolve);

    const payload = JSON.stringify({
      text,
      tools: NEEDLE_TOOL_SCHEMAS,
      system: system ?? '',
    });
    sidecarProc.stdin.write(payload + '\n');

    // Timeout guard: if Needle takes >4s, give up and fall back to Gemini
    setTimeout(() => {
      const idx = pendingResolvers.indexOf(resolve);
      if (idx !== -1) {
        pendingResolvers.splice(idx, 1);
        resolve({ function_calls: [], confidence: null, none: true, error: 'timeout' });
      }
    }, 4000);
  });
}

/**
 * Ask Needle 3 whether it can confidently route this user query to a tool call.
 *
 * Returns the best tool call if Needle is confident, or null to fall back to Gemini.
 */
export async function needleRoute(
  userText: string,
  system?: string
): Promise<NeedleFunctionCall | null> {
  try {
    const result = await queryNeedle(userText, system);

    if (result.error || result.none || !result.function_calls.length) {
      return null; // No confident route — Gemini handles it
    }

    const call = result.function_calls[0];
    const conf = result.confidence ?? 1;

    if (conf < MIN_CONFIDENCE) {
      return null; // Not confident enough — escalate to Gemini
    }

    return call;
  } catch {
    return null; // Needle unavailable — Gemini handles it
  }
}

/** Cleanly shut down the sidecar when the server exits. */
export function shutdownNeedle() {
  if (sidecarProc && !sidecarProc.killed) {
    sidecarProc.kill('SIGTERM');
    sidecarProc = null;
  }
}
