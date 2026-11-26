import { Content, FunctionDeclaration, GoogleGenAI, Part, Type } from '@google/genai';
import {
  addMemory,
  addReport,
  loadState,
  removeMemory,
  upsertAppSummaries,
} from './store.ts';
import {
  describePath,
  findFoldersAndFiles,
  getLinuxSystemSummary,
  listDirectory,
  readFileSnippet,
  runSafeLinuxCommand,
  scanAppsInWorkspace,
} from './linuxTools.ts';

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
          description: 'Number of lines to read (default 120, max 260).',
        },
      },
      required: ['filePath'],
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
        return {
          result: data,
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Found ${data.matches.length} item${data.matches.length === 1 ? '' : 's'} for "${query}"`,
          },
        };
      }

      case 'list_directory': {
        const dirPath = args.dirPath ? String(args.dirPath) : undefined;
        const includeHidden = Boolean(args.includeHidden);
        const data = listDirectory(dirPath, includeHidden);
        return {
          result: data,
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Listed ${data.entries.length} entries in ${data.path}`,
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
        const lineCount = typeof args.lineCount === 'number' ? args.lineCount : 120;
        const data = readFileSnippet(filePath, startLine, lineCount);
        return {
          result: data,
          trace: {
            tool: name,
            args,
            ok: true,
            summary: `Read ${filePath}`,
          },
        };
      }

      case 'scan_apps': {
        const rootPath = args.rootPath ? String(args.rootPath) : undefined;
        const apps = scanAppsInWorkspace(rootPath);
        return {
          result: { count: apps.length, apps },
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
        return {
          result: res,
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
        return {
          result: { count: matches.length, memories: matches },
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

  const memorySnapshot =
    state.memories.length > 0
      ? state.memories
          .slice(0, 20)
          .map((m) => `- [${m.category}] (${m.id}): ${m.content}`)
          .join('\n')
      : 'None stored yet.';

  const systemInstruction = `You are Kestrel, a concise, capable Linux-native desktop assistant.
You help the user find folders and files, describe projects or directories, remember notes and preferences, run safe Linux/developer commands, create structured Markdown reports, and summarize the apps they have built.

Current Linux Environment:
- Hostname: ${sys.hostname} (${sys.platform} ${sys.release}, ${sys.arch})
- User: ${sys.user}
- Home directory: ${sys.homeDir}
- Active workspace root: ${sys.workspaceRoot}

Stored User Memories:
${memorySnapshot}

Behavior Rules:
- Always use the provided tools to inspect real files, folders, apps, and command outputs rather than guessing.
- When asked to summarize apps the user has made, call scan_apps first, then inspect key files (README.md, package.json, entry points) with describe_path or read_file if needed, and optionally save a report with create_report if asked for a report.
- When asked to remember something, call remember_fact immediately.
- When asked to make a report, call create_report with well-structured Markdown.
- Keep your final spoken/text response crisp, direct, natural, and free of filler.`;

  const contents: Content[] = [
    ...history.slice(-12).map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.text }],
    })),
    {
      role: 'user',
      parts: [{ text: userMessage }],
    },
  ];

  const toolTrace: ToolTraceEntry[] = [];
  let finalReply = '';

  for (let step = 0; step < 6; step++) {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: TOOL_DECLARATIONS }],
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
      toolTrace.push(trace);
      responseParts.push({
        functionResponse: {
          id: call.id,
          name: fnName,
          response: { result },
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
  const contexts = scanned.slice(0, 12).map((app) => {
    let readme = '';
    try {
      const snippet = readFileSnippet(`${app.path}/README.md`, 1, 60);
      readme = snippet.content;
    } catch {
      readme = '';
    }
    return {
      path: app.path,
      name: app.name,
      stack: app.stack,
      scripts: app.scripts,
      description: app.description,
      readmeSnippet: readme.slice(0, 800),
    };
  });

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Summarize each of these Linux software projects in 2 clear, informative sentences describing what the app does, its tech stack, and key capabilities.\n\nProjects:\n${JSON.stringify(
      contexts,
      null,
      2
    )}`,
    config: {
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
  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'audio/webm',
            data: base64Audio,
          },
        },
        {
          text: 'Transcribe the user voice command accurately as plain text. Return only the transcribed words.',
        },
      ],
    },
  });
  return (response.text || '').trim();
}

export async function synthesizeSpeechBase64(text: string): Promise<string | null> {
  const ai = getGeminiClient();
  const cleanText = text.replace(/[`*_#>-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (!cleanText) return null;

  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: cleanText,
            speechMetadata: {
              style: 'Calm, concise, helpful desktop assistant',
            },
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Kore' },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  return base64Audio || null;
}
