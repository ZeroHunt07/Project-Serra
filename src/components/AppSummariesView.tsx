import React, { useState } from 'react';
import { FileCheck2, FolderGit2, RefreshCw, Sparkles } from 'lucide-react';
import { AppSummaryItem } from '../types';

interface AppSummariesViewProps {
  apps: AppSummaryItem[];
  workspaceRoot: string;
  onAppsUpdated: (apps: AppSummaryItem[]) => void;
  onAskAssistant: (prompt: string) => void;
}

export const AppSummariesView: React.FC<AppSummariesViewProps> = ({
  apps,
  workspaceRoot,
  onAppsUpdated,
  onAskAssistant,
}) => {
  const [scanRoot, setScanRoot] = useState(workspaceRoot);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleScan = async (summarizeWithAi: boolean) => {
    setScanning(true);
    setError(null);
    try {
      const res = await fetch('/api/apps/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootPath: scanRoot, summarizeWithAi }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to scan apps');
      onAppsUpdated(data.apps || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'App scan failed');
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Apps You Have Built
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Discover codebases across your Linux directories and generate crisp architectural summaries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={scanning}
            onClick={() => handleScan(false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#151922] border border-white/10 rounded-lg hover:bg-[#1C222E] disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            Quick Scan
          </button>
          <button
            type="button"
            disabled={scanning}
            onClick={() => handleScan(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {scanning ? 'Summarizing…' : 'Scan & Summarize with AI'}
          </button>
        </div>
      </div>

      {/* Root Path Selector + Report CTA */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
        <div className="flex-1 flex items-center gap-3 min-w-0">
          <span className="text-xs font-medium text-slate-400 whitespace-nowrap">
            Scan root
          </span>
          <input
            type="text"
            value={scanRoot}
            onChange={(e) => setScanRoot(e.target.value)}
            className="flex-1 bg-[#0B0D11] border border-white/10 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-400/60"
          />
        </div>

        <button
          type="button"
          onClick={() =>
            onAskAssistant(
              'Scan all apps I have built, summarize each one clearly, and create a comprehensive Markdown Portfolio Report.'
            )
          }
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-sky-200 bg-sky-500/10 border border-sky-400/25 rounded-lg hover:bg-sky-500/20 transition-colors whitespace-nowrap shrink-0"
        >
          <FileCheck2 className="w-3.5 h-3.5" />
          Make Portfolio Report
        </button>
      </div>

      {error && (
        <div className="px-4 py-3 text-sm text-red-200 bg-red-500/10 border border-red-500/25 rounded-lg">
          {error}
        </div>
      )}

      {apps.length === 0 ? (
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl px-6 py-14 text-center space-y-3">
          <FolderGit2 className="w-8 h-8 text-slate-500 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-medium text-slate-200">No apps scanned yet</h2>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Run a scan to inspect your workspace and Linux project directories (Node, Python, Rust, Go) and build a live summary catalog.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleScan(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Scan & Summarize Apps
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {apps.map((app) => (
            <article
              key={app.id}
              className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-100 truncate">
                      {app.name}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                      <span>{app.stack.join(' / ')}</span>
                      {app.gitBranch && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-300">branch: {app.gitBranch}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{app.fileCount} items</span>
                    </div>
                  </div>
                </div>

                <p className="text-sm text-slate-300 leading-relaxed">
                  {app.summary}
                </p>
              </div>

              <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-3">
                <span className="text-xs font-mono text-slate-500 truncate">
                  {app.path}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onAskAssistant(
                      `Inspect the app at ${app.path}, describe its architecture and scripts, and suggest improvements.`
                    )
                  }
                  className="text-xs font-medium text-sky-300 hover:text-sky-200 whitespace-nowrap shrink-0"
                >
                  Deep dive
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
