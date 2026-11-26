import React, { useEffect, useState } from 'react';
import {
  ArrowUp,
  FileText,
  Folder,
  FolderSearch,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { DirectoryEntry } from '../types';

interface FolderExplorerProps {
  workspaceRoot: string;
  onAskAssistant: (prompt: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const FolderExplorer: React.FC<FolderExplorerProps> = ({
  workspaceRoot,
  onAskAssistant,
}) => {
  const [currentPath, setCurrentPath] = useState(workspaceRoot);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'dir' | 'file'>('all');
  const [isSearching, setIsSearching] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedInfo, setSelectedInfo] = useState<Record<string, unknown> | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const loadDir = async (targetPath: string) => {
    setLoading(true);
    setError(null);
    setIsSearching(false);
    try {
      const res = await fetch(`/api/fs/list?path=${encodeURIComponent(targetPath)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not load folder');
      setCurrentPath(data.path);
      setParentPath(data.parentPath);
      setEntries(data.entries || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load directory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (workspaceRoot) {
      loadDir(workspaceRoot);
    }
  }, [workspaceRoot]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      loadDir(currentPath);
      return;
    }
    setLoading(true);
    setError(null);
    setIsSearching(true);
    try {
      const res = await fetch(
        `/api/fs/find?q=${encodeURIComponent(searchQuery.trim())}&root=${encodeURIComponent(
          currentPath
        )}&type=${typeFilter}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Search failed');
      setEntries(data.matches || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setLoading(false);
    }
  };

  const inspectItem = async (entry: DirectoryEntry) => {
    setInspectLoading(true);
    try {
      const res = await fetch(`/api/fs/describe?path=${encodeURIComponent(entry.path)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Inspect failed');
      setSelectedInfo(data);
    } catch (err: unknown) {
      setSelectedInfo({ error: err instanceof Error ? err.message : 'Could not inspect item' });
    } finally {
      setInspectLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Folders and Files
          </h1>
          <p className="mt-1 text-sm text-slate-400 font-mono truncate max-w-2xl">
            {currentPath}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {parentPath && (
            <button
              type="button"
              onClick={() => loadDir(parentPath)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#151922] border border-white/10 rounded-lg hover:bg-[#1C222E] transition-colors whitespace-nowrap"
            >
              <ArrowUp className="w-3.5 h-3.5" />
              Up
            </button>
          )}
          <button
            type="button"
            onClick={() => loadDir(currentPath)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-[#151922] border border-white/10 rounded-lg hover:bg-[#1C222E] transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Search & Filter Row */}
      <form
        onSubmit={handleSearch}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
      >
        <div className="relative flex-1">
          <FolderSearch className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Find folders or files by name (e.g. server, readme, config)…"
            className="w-full pl-10 pr-4 py-2.5 text-sm bg-[#12151C] border border-white/10 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#12151C] border border-white/10 rounded-lg shrink-0">
          {(['all', 'dir', 'file'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                typeFilter === t
                  ? 'bg-slate-200 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t === 'all' ? 'All' : t === 'dir' ? 'Folders' : 'Files'}
            </button>
          ))}
        </div>

        <button
          type="submit"
          className="px-4 py-2.5 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white transition-colors whitespace-nowrap shrink-0"
        >
          Find
        </button>
      </form>

      {error && (
        <div className="px-4 py-3 text-sm text-red-200 bg-red-500/10 border border-red-500/25 rounded-lg">
          {error}
        </div>
      )}

      {/* Split Layout: Directory Table + Quick Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.07] text-xs text-slate-400">
            <span>
              {isSearching
                ? `Search matches (${entries.length})`
                : `Directory entries (${entries.length})`}
            </span>
            <button
              type="button"
              onClick={() =>
                onAskAssistant(`Describe the folder ${currentPath} and its structure.`)
              }
              className="inline-flex items-center gap-1.5 text-sky-300 hover:text-sky-200 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Describe current folder
            </button>
          </div>

          {loading ? (
            <div className="p-6 space-y-3">
              {[1, 2, 3, 4, 5].map((n) => (
                <div key={n} className="h-9 rounded bg-white/[0.04] animate-pulse" />
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-400">
              No matching folders or files found in this location.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05] max-h-[520px] overflow-y-auto">
              {entries.map((entry) => (
                <div
                  key={entry.path}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-white/[0.03] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (entry.type === 'dir') {
                        loadDir(entry.path);
                      } else {
                        inspectItem(entry);
                      }
                    }}
                    className="flex items-center gap-3 min-w-0 text-left flex-1"
                  >
                    {entry.type === 'dir' ? (
                      <Folder className="w-4 h-4 text-sky-400 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm text-slate-100 truncate font-medium">
                        {entry.name}
                      </div>
                      {isSearching && (
                        <div className="text-xs text-slate-500 font-mono truncate">
                          {entry.path}
                        </div>
                      )}
                    </div>
                  </button>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      {entry.type === 'dir' ? 'dir' : formatBytes(entry.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      onClick={() => inspectItem(entry)}
                      className="px-2.5 py-1 text-xs text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.09] rounded-md transition-colors"
                    >
                      Inspect
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Inspector Pane */}
        <div className="lg:col-span-5 bg-[#12151C] border border-white/[0.08] rounded-xl p-5">
          {inspectLoading ? (
            <div className="space-y-3">
              <div className="h-5 w-40 bg-white/[0.06] rounded animate-pulse" />
              <div className="h-32 bg-white/[0.04] rounded animate-pulse" />
            </div>
          ) : !selectedInfo ? (
            <div className="py-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-200">Select an item to inspect</p>
              <p className="text-xs text-slate-400">
                Click Inspect on any folder or file to view metadata, package details, or file contents.
              </p>
            </div>
          ) : 'error' in selectedInfo ? (
            <p className="text-sm text-red-300">{String(selectedInfo.error)}</p>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-100 truncate">
                    {String(selectedInfo.name || '')}
                  </h2>
                  <p className="text-xs text-slate-400 font-mono break-all mt-0.5">
                    {String(selectedInfo.path || '')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onAskAssistant(
                      `Describe ${String(selectedInfo.path)} in detail and summarize its purpose.`
                    )
                  }
                  className="px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-950 rounded-lg hover:bg-white transition-colors whitespace-nowrap shrink-0"
                >
                  Ask Kestrel
                </button>
              </div>

              {selectedInfo.kind === 'directory' ? (
                <div className="space-y-3 text-xs text-slate-300">
                  <div className="flex items-center gap-2 text-slate-400 tabular-nums">
                    <span>{Number(selectedInfo.subdirectoryCount || 0)} folders</span>
                    <span>·</span>
                    <span>{Number(selectedInfo.fileCount || 0)} files</span>
                    {Boolean(selectedInfo.hasGit) && (
                      <>
                        <span>·</span>
                        <span>Git repository</span>
                      </>
                    )}
                  </div>
                  {Array.isArray(selectedInfo.subdirectories) &&
                    selectedInfo.subdirectories.length > 0 && (
                      <div>
                        <div className="text-xs font-medium text-slate-400 mb-1.5">
                          Subfolders
                        </div>
                        <p className="font-mono text-xs text-slate-300 leading-relaxed">
                          {(selectedInfo.subdirectories as string[]).join(', ')}
                        </p>
                      </div>
                    )}
                  {typeof selectedInfo.readmePreview === 'string' &&
                    selectedInfo.readmePreview && (
                      <div>
                        <div className="text-xs font-medium text-slate-400 mb-1.5">
                          README excerpt
                        </div>
                        <pre className="p-3 rounded-lg bg-[#0B0D11] border border-white/[0.06] text-xs font-mono text-slate-300 whitespace-pre-wrap max-h-56 overflow-y-auto">
                          {selectedInfo.readmePreview}
                        </pre>
                      </div>
                    )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                    <span>{formatBytes(Number(selectedInfo.sizeBytes || 0))}</span>
                    <span>·</span>
                    <span>{Number(selectedInfo.totalLines || 0)} lines</span>
                  </div>
                  <pre className="p-3 rounded-lg bg-[#0B0D11] border border-white/[0.06] text-xs font-mono text-slate-300 whitespace-pre-wrap max-h-[380px] overflow-y-auto">
                    {String(selectedInfo.preview || '(empty file)')}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
