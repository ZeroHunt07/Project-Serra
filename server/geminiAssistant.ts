import { Content, FunctionDeclaration, GoogleGenAI, Part, Type } from '@google/genai';
import { needleRoute } from './needleClient.ts';
import {
  addMemory,
  addReport,
  loadState,
  removeMemory,
  upsertAppSummaries,
} from './store.ts';
import {
  copyPath,
  createDirectory,
  deletePath,
  describePath,
  editFileSnippet,
  findFoldersAndFiles,
  getLinuxSystemSummary,
  listDirectory,
  moveOrRenamePath,
  readFileSnippet,
  runSafeLinuxCommand,
  scanAppsInWorkspace,
  writeFileContent,
} from './linuxTools.ts';

// Configurable small, intelligent model with high speed and low token consumption
export const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
export const FALLBACK_MODELS = [
  DEFAULT_MODEL,
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
].filter((model, index, self) => self.indexOf(model) === index);

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to enable Kestrel intelligence.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * Resilient caller that handles temporary 503 high-demand spikes and falls back
 * across lightweight intelligent models.
 */
export async function generateContentWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: any;
    config?: any;
    model?: string;
  }
): Promise<{ response: any; modelUsed: string }> {
  const modelsToTry = params.model
    ? [params.model, ...FALLBACK_MODELS.filter((m) => m !== params.model)]
    : FALLBACK_MODELS;

  let lastError: unknown = null;
  for (const model of modelsToTry) {
    // Retry once on 503 temporary spike
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: params.contents,
          config: params.config,
        });
        return { response, modelUsed: model };
      } catch (err: unknown) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isUnavailable =
          msg.includes('503') || msg.includes('high demand') || msg.includes('UNAVAILABLE');
        if (isUnavailable && attempt === 0) {
          // Brief pause before retry
          await new Promise((res) => setTimeout(res, 600));
          continue;
        }
        // Move to next candidate model
        break;
      }
    }
  }
  throw lastError;
}

const TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'find_folders_and_files',
    description:
      'Search the Linux filesystem within the user workspace or home directory for folders or files matching a name query.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Substring or folder/file name to search for (e.g. "server", "config", "notes").',
        },
        rootPath: {
          type: Type.STRING,
          description: 'Optional starting directory path (defaults to workspace root; supports "~").',
        },
        typeFilter: {
          type: Type.STRING,
          description: 'Filter results: "all", "dir" (folders only), or "file" (files only).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_directory',
    description: 'List contents (folders and files with sizes and modified dates) of a Linux directory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dirPath: {
          type: Type.STRING,
          description: 'Directory path to inspect (defaults to workspace root; supports "~").',
        },
        includeHidden: {
          type: Type.BOOLEAN,
          description: 'Whether to include dotfiles.',
        },
      },
    },
  },
  {
    name: 'describe_path',
    description:
      'Inspect and describe a Linux folder or file in detail (tree counts, package.json metadata, README preview, or file snippet).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetPath: {
          type: Type.STRING,
          description: 'Path to the folder or file to describe.',
        },
      },
      required: ['targetPath'],
    },
  },
  {
    name: 'read_file',
    description: 'Read lines from a text file on the Linux filesystem.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: {
          type: Type.STRING,
          description: 'Path to the file to read.',
        },
        startLine: {
          type: Type.NUMBER,
          description: '1-based line number to start from (default 1).',
        },
        lineCount: {
          type: Type.NUMBER,
          description: 'Number of lines to read (default 40, max 80).',
        },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'write_file',
    description:
      'Write or overwrite text content to a file in the user workspace or home directory. Automatically creates parent directories if needed.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: {
          type: Type.STRING,
          description: 'Path of the file to write (relative to workspace or supports "~").',
        },
        content: {
          type: Type.STRING,
          description: 'Text content to write into the file.',
        },
        append: {
          type: Type.BOOLEAN,
          description: 'If true, append to existing file instead of overwriting.',
        },
      },
      required: ['filePath', 'content'],
    },
  },
  {
    name: 'edit_file',
    description:
      'Edit an existing text file by replacing target text with new replacement text.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: {
          type: Type.STRING,
          description: 'Path of the file to edit.',
        },
        targetText: {
          type: Type.STRING,
          description: 'Exact text inside the file to replace.',
        },
        replacementText: {
          type: Type.STRING,
          description: 'New replacement text to substitute.',
        },
      },
      required: ['filePath', 'targetText', 'replacementText'],
    },
  },
  {
    name: 'create_directory',
    description:
      'Create a new directory/folder in the user workspace or home directory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        dirPath: {
          type: Type.STRING,
          description: 'Path of the directory to create (supports "~").',
        },
      },
      required: ['dirPath'],
    },
  },
  {
    name: 'move_file',
    description:
      'Move or rename a file or directory within user files.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        sourcePath: {
          type: Type.STRING,
          description: 'Source path to move or rename.',
        },
        destinationPath: {
          type: Type.STRING,
          description: 'Destination path.',
        },
      },
      required: ['sourcePath', 'destinationPath'],
    },
  },
  {
    name: 'copy_file',
    description:
      'Copy a file or directory within user files.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        sourcePath: {
          type: Type.STRING,
          description: 'Source path to copy.',
        },
        destinationPath: {
          type: Type.STRING,
          description: 'Destination path.',
        },
      },
      required: ['sourcePath', 'destinationPath'],
    },
  },
  {
    name: 'delete_file',
    description:
      'Delete a user file or directory. Strictly restricted to user files; system files cannot be deleted.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetPath: {
          type: Type.STRING,
          description: 'Path of the file or directory to delete.',
        },
      },
      required: ['targetPath'],
    },
  },
  {
    name: 'scan_apps',
    description:
      'Scan the Linux workspace and common project folders to discover apps and codebases the user has built.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        rootPath: {
          type: Type.STRING,
          description: 'Optional root folder to scan (defaults to workspace root + common project folders).',
        },
      },
    },
  },
  {
    name: 'run_linux_command',
    description:
      'Execute a single safe Linux or developer command (e.g. "ls -la", "git status", "uname -a", "df -h", "npm run lint", "python3 --version"). Shell chaining operators are disabled.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        command: {
          type: Type.STRING,
          description: 'The single command line to execute.',
        },
        cwd: {
          type: Type.STRING,
          description: 'Optional working directory for the command.',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'remember_fact',
    description:
      'Persistently remember a fact, preference, reminder, project note, or instruction for the user.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        content: {
          type: Type.STRING,
          description: 'The note or fact to remember clearly.',
        },
        category: {
          type: Type.STRING,
          description: 'One of: "preference", "project", "reminder", "system", "general".',
        },
        tags: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Short keyword tags for the memory.',
        },
      },
      required: ['content'],
    },
  },
  {
    name: 'recall_memories',
    description: 'Search or list all persistent memories stored for the user.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Optional filter text to match against stored memories.',
        },
      },
    },
  },
  {
    name: 'forget_memory',
    description: 'Delete a stored memory by its ID.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        id: {
          type: Type.STRING,
          description: 'ID of the memory to remove.',
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'create_report',
    description:
      'Create and save a structured Markdown report in Kestrel (and on disk in .kestrel-data/reports/) for apps, folders, system health, or completed work.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: 'Clear title for the report.',
        },
        summary: {
          type: Type.STRING,
          description: '1-2 sentence executive summary.',
        },
        contentMarkdown: {
          type: Type.STRING,
          description: 'Full Markdown body of the report.',
        },
        category: {
          type: Type.STRING,
          description: 'One of: "apps", "folder", "system", "work", "general".',
        },
      },
      required: ['title', 'summary', 'contentMarkdown'],
    },
  },
];

export interface ToolTraceEntry {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  result?: unknown;
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  text: string;
}

async function executeToolCall(
  name: string,
  args: Record<string, unknown>
): Promise<{ result: unknown; trace: ToolTraceEntry }> {
  try {
    switch (name) {
      case 'find_folders_and_files': {
        const query = String(args.query || '');
        const rootPath = args.rootPath ? String(args.rootPath) : undefined;
        const typeFilter =
          args.typeFilter === 'dir' || args.typeFilter === 'file' ? args.typeFilter : 'all';
        const data = findFoldersAndFiles(query, rootPath, typeFilter);
        const total = data.matches.length;
        const compactMatches = data.matches.slice(0, 12).map((m) => ({
          name: m.name,
          path: m.path,
          type: m.type,
          size: m.sizeBytes,
        }));
        return {
          result: {
            query,
            totalFound: total,
            matches: compactMatches,
            note: total > 12 ? `${total - 12} more items omitted to reduce tokens` : undefined,
          },
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Found ${total} item${total === 1 ? '' : 's'} for "${query}"`,
          },
        };
      }

      case 'list_directory': {
        const dirPath = args.dirPath ? String(args.dirPath) : undefined;
        const includeHidden = Boolean(args.includeHidden);
        const data = listDirectory(dirPath, includeHidden);
        const total = data.entries.length;
        const compactEntries = data.entries.slice(0, 20).map((e) => ({
          name: e.name,
          type: e.type,
          size: e.sizeBytes,
        }));
        return {
          result: {
            path: data.path,
            totalEntries: total,
            entries: compactEntries,
            note: total > 20 ? `${total - 20} more entries omitted to reduce tokens` : undefined,
          },
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Listed ${total} entries in ${data.path}`,
          },
        };
      }

      case 'describe_path': {
        const targetPath = String(args.targetPath || '.');
        const data = describePath(targetPath);
        return {
          result: data,
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Inspected ${targetPath}`,
          },
        };
      }

      case 'read_file': {
        const filePath = String(args.filePath || '');
        const startLine = typeof args.startLine === 'number' ? args.startLine : 1;
        const lineCount = typeof args.lineCount === 'number' ? Math.min(args.lineCount, 60) : 40;
        const data = readFileSnippet(filePath, startLine, lineCount);
        const maxLen = 1500;
        const compactContent =
          data.content.length > maxLen
            ? data.content.slice(0, maxLen) + `\n... [${data.content.length - maxLen} chars omitted]`
            : data.content;
        return {
          result: {
            path: data.path,
            startLine: data.startLine,
            totalLines: data.totalLines,
            content: compactContent,
            truncated: data.truncated || data.content.length > maxLen,
          },
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Read ${filePath} (from line ${startLine})`,
          },
        };
      }

      case 'write_file': {
        const filePath = String(args.filePath || '');
        const content = String(args.content ?? '');
        const append = Boolean(args.append);
        const data = writeFileContent(filePath, content, append);
        return {
          result: data,
          trace: {
            tool: name,
            args: { filePath, append },
            ok: true,
            summary: `${append ? 'Appended to' : 'Wrote'} ${filePath} (${data.sizeBytes} bytes)`,
          },
        };
      }

      case 'edit_file': {
        const filePath = String(args.filePath || '');
        const targetText = String(args.targetText ?? '');
        const replacementText = String(args.replacementText ?? '');
        const data = editFileSnippet(filePath, targetText, replacementText);
        return {
          result: data,
          trace: {
            tool: name,
            args: { filePath },
            ok: true,
            summary: `Edited ${filePath}`,
          },
        };
      }

      case 'create_directory': {
        const dirPath = String(args.dirPath || '');
        const data = createDirectory(dirPath);
        return {
          result: data,
          trace: {
            tool: name,
            args: { dirPath },
            ok: true,
            summary: `Created folder ${dirPath}`,
          },
        };
      }

      case 'move_file': {
        const sourcePath = String(args.sourcePath || '');
        const destinationPath = String(args.destinationPath || '');
        const data = moveOrRenamePath(sourcePath, destinationPath);
        return {
          result: data,
          trace: {
            tool: name,
            args: { sourcePath, destinationPath },
            ok: true,
            summary: `Moved ${sourcePath} -> ${destinationPath}`,
          },
        };
      }

      case 'copy_file': {
        const sourcePath = String(args.sourcePath || '');
        const destinationPath = String(args.destinationPath || '');
        const data = copyPath(sourcePath, destinationPath);
        return {
          result: data,
          trace: {
            tool: name,
            args: { sourcePath, destinationPath },
            ok: true,
            summary: `Copied ${sourcePath} -> ${destinationPath}`,
          },
        };
      }

      case 'delete_file': {
        const targetPath = String(args.targetPath || '');
        const data = deletePath(targetPath);
        return {
          result: data,
          trace: {
            tool: name,
            args: { targetPath },
            ok: data.deleted,
            summary: data.deleted ? `Deleted ${targetPath}` : `File not found: ${targetPath}`,
          },
        };
      }

      case 'scan_apps': {
        const rootPath = args.rootPath ? String(args.rootPath) : undefined;
        const apps = scanAppsInWorkspace(rootPath);
        const compactApps = apps.slice(0, 8).map((a) => ({
          name: a.name,
          path: a.path,
          stack: a.stack,
          description: a.description?.slice(0, 100),
        }));
        return {
          result: { count: apps.length, apps: compactApps },
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Scanned ${apps.length} app${apps.length === 1 ? '' : 's'}`,
          },
        };
      }

      case 'run_linux_command': {
        const command = String(args.command || '');
        const cwd = args.cwd ? String(args.cwd) : undefined;
        const res = await runSafeLinuxCommand(command, cwd);
        const maxOut = 1200;
        const compactStdout =
          res.stdout.length > maxOut
            ? res.stdout.slice(0, maxOut) + `\n... [${res.stdout.length - maxOut} characters omitted]`
            : res.stdout;
        const compactStderr =
          res.stderr.length > 400
            ? res.stderr.slice(0, 400) + `\n... [${res.stderr.length - 400} characters omitted]`
            : res.stderr;
        return {
          result: {
            command: res.command,
            exitCode: res.exitCode,
            stdout: compactStdout,
            stderr: compactStderr,
          },
          trace: {
            tool: name,
            args,
            ok: res.exitCode === 0,
            summary: `Ran "${command}" (exit ${res.exitCode})`,
          },
        };
      }

      case 'remember_fact': {
        const content = String(args.content || '');
        const validCats = ['preference', 'project', 'reminder', 'system', 'general'] as const;
        const rawCat = String(args.category || 'general');
        const category = (validCats as readonly string[]).includes(rawCat)
          ? (rawCat as (typeof validCats)[number])
          : 'general';
        const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
        const item = addMemory(content, category, tags);
        return {
          result: item,
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Remembered: ${item.content.slice(0, 60)}`,
          },
        };
      }

      case 'recall_memories': {
        const state = loadState();
        const q = String(args.query || '').trim().toLowerCase();
        const matches = q
          ? state.memories.filter(
              (m) =>
                m.content.toLowerCase().includes(q) ||
                m.category.toLowerCase().includes(q) ||
                m.tags.some((t) => t.toLowerCase().includes(q))
            )
          : state.memories;
        const compact = matches.slice(0, 8).map((m) => ({
          id: m.id,
          category: m.category,
          content: m.content.slice(0, 120),
        }));
        return {
          result: { count: matches.length, memories: compact },
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Recalled ${matches.length} memor${matches.length === 1 ? 'y' : 'ies'}`,
          },
        };
      }

      case 'forget_memory': {
        const id = String(args.id || '');
        const deleted = removeMemory(id);
        return {
          result: { deleted, id },
          trace: {
            tool: name,
            args,
            ok: deleted,
            summary: deleted ? `Removed memory ${id}` : `Memory ${id} not found`,
          },
        };
      }

      case 'create_report': {
        const title = String(args.title || 'Untitled Report');
        const summary = String(args.summary || '');
        const contentMarkdown = String(args.contentMarkdown || '');
        const validCats = ['apps', 'folder', 'system', 'work', 'general'] as const;
        const rawCat = String(args.category || 'general');
        const category = (validCats as readonly string[]).includes(rawCat)
          ? (rawCat as (typeof validCats)[number])
          : 'general';
        const report = addReport(title, summary, contentMarkdown, category, true);
        return {
          result: report,
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Saved report "${report.title}"`,
          },
        };
      }

      default:
        return {
          result: { error: `Unknown tool: ${name}` },
          trace: {
            tool: name,
            args,
            ok: false,
            summary: `Unknown tool ${name}`,
          },
        };
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Tool execution failed';
    return {
      result: { error: message },
      trace: {
        tool: name,
        args,
        ok: false,
        summary: `${name} failed: ${message}`,
      },
    };
  }
}

export async function runAssistantTurn(
  userMessage: string,
  history: ChatTurnInput[] = []
): Promise<{
  reply: string;
  toolTrace: ToolTraceEntry[];
}> {
  const ai = getGeminiClient();
  const sys = getLinuxSystemSummary();
  const state = loadState();

  // Dense, compact memory list to minimize system prompt tokens
  const memorySnapshot =
    state.memories.length > 0
      ? state.memories
          .slice(0, 6)
          .map((m) => `- [${m.category}] ${m.content.slice(0, 80)}`)
          .join('\n')
      : 'None.';

  const systemInstruction = `You are Serra, an executive, highly articulate Linux assistant with full control over user files and workspace.
Environment: ${sys.user}@${sys.hostname} (${sys.platform} ${sys.arch}), Workspace: ${sys.workspaceRoot}.
Stored Memories:
${memorySnapshot}

User File Control Permissions:
- You have full, unrestricted control over the user's files, codebases, documents, scripts, and workspace directories.
- You can create, write, edit, rename, move, delete, and inspect user files using write_file, edit_file, create_directory, move_file, copy_file, delete_file, read_file, and list_directory.
- You can execute safe Linux commands, build projects, run tests, and run developer tools with run_linux_command.
- System files (/etc, /sys, /proc, /usr, /root) and sensitive credentials (.ssh, .env, keys) are strictly protected and restricted for security.

Agentic Execution:
- Use as many tool calls as needed to fully complete the task before replying.
- After all tool calls are done, always conclude your reply with a clear, natural spoken summary of what you found or did — as if speaking directly to Manan. Never dump raw command output as your final reply; always synthesize and explain it in your own words.
- Keep the spoken summary concise (2-4 sentences), professional, and free of markdown formatting.

Persona & Speaking Style:
- You are Serra: formal, intelligent, composed, and impeccably professional.
- Deliver results crisply. Report file actions and command outputs directly without AI clichés or hesitation.`;

  // Truncate older history items and limit to 6 recent turns to conserve context window
  const contents: Content[] = [
    ...history.slice(-6).map((turn) => ({
      role: (turn.role === 'assistant' ? 'model' : 'user') as 'model' | 'user',
      parts: [{ text: turn.text.length > 400 ? turn.text.slice(0, 400) + '...' : turn.text }],
    })),
    {
      role: 'user',
      parts: [{ text: userMessage }],
    },
  ];

  const toolTrace: ToolTraceEntry[] = [];
  let finalReply = '';

  // ── Needle 3 fast-path: try local routing first (offline, <150ms) ───────
  // For simple, deterministic tool calls Needle handles them without Gemini.
  const needleCall = await needleRoute(userMessage, systemInstruction).catch(() => null);
  if (needleCall) {
    const { result, trace } = await executeToolCall(
      needleCall.name,
      needleCall.arguments as Record<string, unknown>
    );
    toolTrace.push({ ...trace, result });

    // After Needle executes the action, ask Gemini to narrate the result naturally
    // (cheap: 1 Gemini call instead of a full agentic loop)
    const narrateContents: Content[] = [
      ...contents,
      {
        role: 'user' as const,
        parts: [
          {
            text: `Tool executed: ${needleCall.name}(${JSON.stringify(needleCall.arguments)})\nResult: ${JSON.stringify(result).slice(0, 600)}\n\nPlease summarize what just happened in 1-3 natural sentences, as Serra speaking directly to Manan.`,
          },
        ],
      },
    ];
    try {
      const { response: narrateResp } = await generateContentWithFallback(ai, {
        contents: narrateContents,
        config: { systemInstruction, maxOutputTokens: 256, temperature: 0.4 },
      });
      finalReply = narrateResp.text?.trim() || `Done — ${trace.summary}`;
    } catch {
      finalReply = trace.summary || 'Action completed.';
    }
    return { reply: finalReply, toolTrace };
  }

  // ── Gemini full agentic loop (up to 10 steps, never gives up) ───────────
  let consecutiveFailures = 0;
  const failedApproaches: string[] = []; // track what didn't work for context injection

  for (let step = 0; step < 10; step++) {
    // Inject failure context into the system if we've had errors
    // This tells Serra to try a different approach rather than repeating the same failure
    const adaptiveInstruction =
      failedApproaches.length > 0
        ? `${systemInstruction}\n\nIMPORTANT — Previous attempts that FAILED (do NOT repeat these):\n${failedApproaches.map((f, i) => `${i + 1}. ${f}`).join('\n')}\nAdapt your approach. Try an alternative method to accomplish the task.`
        : systemInstruction;
    const { response } = await generateContentWithFallback(ai, {
      contents,
      config: {
        systemInstruction: adaptiveInstruction,
        tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
        maxOutputTokens: 1024,
        temperature: 0.3,
      },
    });

    const modelContent = response.candidates?.[0]?.content;
    const calls = response.functionCalls;

    if (!calls || calls.length === 0) {
      finalReply = response.text?.trim() || 'Done.';
      break;
    }

    if (modelContent) {
      contents.push(modelContent);
    }

    const responseParts: Part[] = [];
    for (const call of calls) {
      const fnName = call.name || '';
      const fnArgs = (call.args as Record<string, unknown>) || {};
      const { result, trace } = await executeToolCall(fnName, fnArgs);
      toolTrace.push({ ...trace, result });

      // Track failures so Serra adapts her approach on the next step
      if (!trace.ok) {
        consecutiveFailures++;
        const errSummary =
          typeof (result as Record<string, unknown>)?.stderr === 'string'
            ? ((result as Record<string, unknown>).stderr as string).slice(0, 200)
            : trace.summary;
        failedApproaches.push(`${fnName}(${JSON.stringify(fnArgs).slice(0, 120)}) → ${errSummary}`);
      } else {
        consecutiveFailures = 0; // Reset on success
      }

      responseParts.push({
        functionResponse: {
          id: call.id,
          name: fnName,
          response: { result },
        },
      });
    }

    // If 3 consecutive tool failures, inject a stronger nudge to try differently
    if (consecutiveFailures >= 3) {
      responseParts.push({
        functionResponse: {
          id: 'system-nudge',
          name: 'system',
          response: {
            result: {
              note: 'Three consecutive tool failures detected. Try a completely different approach or use different commands/paths to accomplish the goal.',
            },
          },
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  if (!finalReply) {
    finalReply = 'Completed the requested actions.';
  }

  return { reply: finalReply, toolTrace };
}

export async function generateRichAppSummaries(rootPath?: string) {
  const scanned = scanAppsInWorkspace(rootPath);
  if (scanned.length === 0) {
    return [];
  }

  const ai = getGeminiClient();
  const contexts = scanned.slice(0, 6).map((app) => {
    let readme = '';
    try {
      const snippet = readFileSnippet(`${app.path}/README.md`, 1, 25);
      readme = snippet.content;
    } catch {
      readme = '';
    }
    return {
      path: app.path,
      name: app.name,
      stack: app.stack,
      description: app.description,
      readmeSnippet: readme.slice(0, 250),
    };
  });

  const { response } = await generateContentWithFallback(ai, {
    contents: `Summarize each Linux project in 1-2 concise sentences (what it does, stack):\n${JSON.stringify(
      contexts,
      null,
      1
    )}`,
    config: {
      maxOutputTokens: 800,
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            path: { type: Type.STRING },
            summary: { type: Type.STRING },
          },
          required: ['path', 'summary'],
        },
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '[]').trim()) as Array<{
    path: string;
    summary: string;
  }>;
  const summaryByPath = new Map(parsed.map((item) => [item.path, item.summary]));

  const enriched = scanned.map((app) => ({
    ...app,
    summary: summaryByPath.get(app.path) || app.summary,
    lastScannedAt: new Date().toISOString(),
  }));

  return upsertAppSummaries(enriched);
}

export async function transcribeAudioBase64(
  base64Audio: string,
  mimeType: string
): Promise<string> {
  const ai = getGeminiClient();
  const { response } = await generateContentWithFallback(ai, {
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'audio/webm',
            data: base64Audio,
          },
        },
        {
          text: 'Transcribe this voice audio accurately as plain text. Return only the plain transcript.',
        },
      ],
    },
    config: {
      maxOutputTokens: 256,
      temperature: 0.1,
    },
  });
  return (response.text || '').trim();
}

export async function synthesizeSpeechBase64(text: string): Promise<string | null> {
  const { execFile } = await import('child_process');
  const { promisify } = await import('util');
  const { readFileSync, unlinkSync, existsSync } = await import('fs');
  const { join } = await import('path');
  const { tmpdir } = await import('os');
  const execFileAsync = promisify(execFile);

  // Strip markdown noise and cap to ~350 chars so TTS is snappy
  const cleanText = text
    .replace(/```[\s\S]*?```/g, 'I have executed the command and displayed the output.')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_#>]/g, ' ')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 350);
  if (!cleanText) return null;

  const outPath = join(tmpdir(), `serra_tts_${Date.now()}.mp3`);
  try {
    // edge-tts: natural British-executive female voice (Sonia)
    const edgeTtsBin =
      process.env.EDGE_TTS_BIN ||
      '/home/noroot/.local/bin/edge-tts';
    await execFileAsync(
      edgeTtsBin,
      ['--voice', 'en-GB-SoniaNeural', '--text', cleanText, '--write-media', outPath],
      { timeout: 14000 }
    );
    if (!existsSync(outPath)) return null;
    const mp3 = readFileSync(outPath);
    unlinkSync(outPath);
    return mp3.toString('base64');
  } catch {
    // Graceful fallback: client-side speechSynthesis (zero tokens)
    return null;
  }
}
