import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createServer as createViteServer } from 'vite';

const execFileAsync = promisify(execFile);
import {
  addMemory,
  addReport,
  loadState,
  removeMemory,
  removeReport,
  updateSettings,
} from './server/store.ts';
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
} from './server/linuxTools.ts';
import {
  generateRichAppSummaries,
  runAssistantTurn,
  synthesizeSpeechBase64,
  transcribeAudioBase64,
} from './server/geminiAssistant.ts';
import { shutdownNeedle } from './server/needleClient.ts';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '15mb' }));

  // Bootstrap state & Linux host info
  app.get('/api/state', (_req, res) => {
    try {
      const state = loadState();
      const system = getLinuxSystemSummary();
      res.json({ state, system });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load state' });
    }
  });

  app.patch('/api/settings', (req, res) => {
    try {
      const updated = updateSettings(req.body || {});
      res.json({ settings: updated, system: getLinuxSystemSummary() });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid settings' });
    }
  });

  // Filesystem & folder discovery
  app.get('/api/fs/list', (req, res) => {
    try {
      const dirPath = typeof req.query.path === 'string' ? req.query.path : undefined;
      const includeHidden = req.query.hidden === 'true';
      res.json(listDirectory(dirPath, includeHidden));
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to list directory' });
    }
  });

  app.get('/api/fs/find', (req, res) => {
    try {
      const query = typeof req.query.q === 'string' ? req.query.q : '';
      const rootPath = typeof req.query.root === 'string' ? req.query.root : undefined;
      const typeFilter =
        req.query.type === 'dir' || req.query.type === 'file' ? req.query.type : 'all';
      res.json(findFoldersAndFiles(query, rootPath, typeFilter));
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Search failed' });
    }
  });

  app.get('/api/fs/describe', (req, res) => {
    try {
      const targetPath = typeof req.query.path === 'string' ? req.query.path : '.';
      res.json(describePath(targetPath));
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to describe path' });
    }
  });

  app.get('/api/fs/read', (req, res) => {
    try {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      const startLine = Number(req.query.startLine) || 1;
      const lineCount = Number(req.query.lineCount) || 140;
      res.json(readFileSnippet(filePath, startLine, lineCount));
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to read file' });
    }
  });

  app.post('/api/fs/write', (req, res) => {
    try {
      const filePath = String(req.body?.filePath || '');
      const content = String(req.body?.content ?? '');
      const append = Boolean(req.body?.append);
      const data = writeFileContent(filePath, content, append);
      res.json(data);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to write file' });
    }
  });

  app.post('/api/fs/mkdir', (req, res) => {
    try {
      const dirPath = String(req.body?.dirPath || '');
      const data = createDirectory(dirPath);
      res.json(data);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create directory' });
    }
  });

  app.delete('/api/fs/delete', (req, res) => {
    try {
      const targetPath = String(req.body?.targetPath || req.query.path || '');
      const data = deletePath(targetPath);
      res.json(data);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete path' });
    }
  });

  // Command execution
  app.post('/api/commands/run', async (req, res) => {
    try {
      const command = String(req.body?.command || '');
      const cwd = req.body?.cwd ? String(req.body.cwd) : undefined;
      const result = await runSafeLinuxCommand(command, cwd);
      res.json({ result, history: loadState().commandHistory });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Command rejected' });
    }
  });

  // Apps discovery & AI summaries
  app.post('/api/apps/scan', async (req, res) => {
    try {
      const rootPath = req.body?.rootPath ? String(req.body.rootPath) : undefined;
      const summarizeWithAi = Boolean(req.body?.summarizeWithAi);
      const apps = summarizeWithAi
        ? await generateRichAppSummaries(rootPath)
        : scanAppsInWorkspace(rootPath);
      res.json({ apps });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'App scan failed' });
    }
  });

  // Memories CRUD
  app.post('/api/memories', (req, res) => {
    try {
      const content = String(req.body?.content || '').trim();
      if (!content) {
        res.status(400).json({ error: 'Memory content is required' });
        return;
      }
      const category = req.body?.category || 'general';
      const tags = Array.isArray(req.body?.tags) ? req.body.tags.map(String) : [];
      const item = addMemory(content, category, tags);
      res.json({ memory: item, memories: loadState().memories });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save memory' });
    }
  });

  app.delete('/api/memories/:id', (req, res) => {
    const removed = removeMemory(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Memory not found' });
      return;
    }
    res.json({ memories: loadState().memories });
  });

  // Reports CRUD
  app.post('/api/reports', (req, res) => {
    try {
      const title = String(req.body?.title || '').trim();
      const summary = String(req.body?.summary || '').trim();
      const contentMarkdown = String(req.body?.contentMarkdown || '').trim();
      if (!title || !contentMarkdown) {
        res.status(400).json({ error: 'Report title and content are required' });
        return;
      }
      const report = addReport(title, summary, contentMarkdown, req.body?.category || 'general', true);
      res.json({ report, reports: loadState().reports });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create report' });
    }
  });

  app.delete('/api/reports/:id', (req, res) => {
    const removed = removeReport(req.params.id);
    if (!removed) {
      res.status(404).json({ error: 'Report not found' });
      return;
    }
    res.json({ reports: loadState().reports });
  });

  // Gemini AI Assistant Chat + Tool Orchestration
  app.post('/api/assistant/chat', async (req, res) => {
    try {
      const message = String(req.body?.message || '').trim();
      if (!message) {
        res.status(400).json({ error: 'Message is required' });
        return;
      }
      const history = Array.isArray(req.body?.history) ? req.body.history : [];
      const result = await runAssistantTurn(message, history);
      res.json({
        reply: result.reply,
        toolTrace: result.toolTrace,
        state: loadState(),
      });
    } catch (err: unknown) {
      console.error('Assistant error:', err);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Assistant request failed',
      });
    }
  });

  // Gemini Audio Transcription for Voice Circle
  app.post('/api/assistant/transcribe', async (req, res) => {
    try {
      const audioBase64 = String(req.body?.audioBase64 || '');
      const mimeType = String(req.body?.mimeType || 'audio/webm');
      if (!audioBase64) {
        res.status(400).json({ error: 'Audio payload is required' });
        return;
      }
      const text = await transcribeAudioBase64(audioBase64, mimeType);
      res.json({ text });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Transcription failed',
      });
    }
  });

  // Gemini TTS for Voice Circle spoken responses
  app.post('/api/assistant/speak', async (req, res) => {
    try {
      const text = String(req.body?.text || '');
      if (!text.trim()) {
        res.status(400).json({ error: 'Text is required' });
        return;
      }
      const audioBase64 = await synthesizeSpeechBase64(text);
      // edge-tts outputs MP3 — always send mpeg MIME so client plays it correctly
      res.json({ audioBase64, mimeType: audioBase64 ? 'audio/mpeg' : 'audio/wav' });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Speech synthesis failed',
      });
    }
  });

  // Native Linux Desktop App bundle download (.tar.gz)
  app.get('/api/desktop/bundle.tar.gz', async (_req, res) => {
    const tmpArchive = path.join(os.tmpdir(), `kestrel-linux-desktop-${Date.now()}.tar.gz`);
    try {
      const rootDir = process.cwd();
      const candidates = [
        'desktop',
        'server',
        'src',
        'server.ts',
        'package.json',
        'index.html',
        'tsconfig.json',
        'vite.config.ts',
        'metadata.json',
        '.env.example',
      ].filter((item) => fs.existsSync(path.join(rootDir, item)));

      await execFileAsync(
        'tar',
        [
          '-czf',
          tmpArchive,
          '--exclude=node_modules',
          '--exclude=.kestrel-data',
          '--exclude=.git',
          '--exclude=.env',
          ...candidates,
        ],
        { cwd: rootDir, timeout: 15000 }
      );

      res.download(tmpArchive, 'kestrel-linux-desktop.tar.gz', (err) => {
        if (fs.existsSync(tmpArchive)) {
          fs.unlink(tmpArchive, () => {});
        }
        if (err && !res.headersSent) {
          res.status(500).json({ error: 'Failed to send desktop bundle' });
        }
      });
    } catch (err: unknown) {
      if (fs.existsSync(tmpArchive)) {
        fs.unlink(tmpArchive, () => {});
      }
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not package Linux desktop app',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Serra Executive Assistant running at http://localhost:${PORT}`);
  });

  // Gracefully shut down the Needle sidecar on exit
  process.on('SIGTERM', () => { shutdownNeedle(); process.exit(0); });
  process.on('SIGINT',  () => { shutdownNeedle(); process.exit(0); });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
