import React, { useState } from 'react';
import {
  Brain,
  Check,
  Copy,
  Download,
  FileText,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { MemoryItem, ReportItem } from '../types';

interface ReportsViewProps {
  reports: ReportItem[];
  onReportsUpdated: (reports: ReportItem[]) => void;
  onAskAssistant: (prompt: string) => void;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  reports,
  onReportsUpdated,
  onAskAssistant,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(reports[0]?.id || null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [creatingPrompt, setCreatingPrompt] = useState('');

  const activeReport = reports.find((r) => r.id === selectedId) || reports[0] || null;

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/reports/${id}`, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      onReportsUpdated(data.reports || []);
      if (selectedId === id) {
        setSelectedId(data.reports?.[0]?.id || null);
      }
    }
  };

  const handleCopy = async (report: ReportItem) => {
    await navigator.clipboard.writeText(`# ${report.title}\n\n${report.contentMarkdown}`);
    setCopiedId(report.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleDownload = (report: ReportItem) => {
    const blob = new Blob([`# ${report.title}\n\n${report.contentMarkdown}\n`], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'report'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">Reports</h1>
          <p className="mt-1 text-sm text-slate-400">
            Structured Markdown reports saved locally in your Linux workspace and ready to export.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!creatingPrompt.trim()) return;
            onAskAssistant(`Create a detailed Markdown report on: ${creatingPrompt.trim()}`);
            setCreatingPrompt('');
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={creatingPrompt}
            onChange={(e) => setCreatingPrompt(e.target.value)}
            placeholder="Report topic (e.g. disk usage & project health)…"
            className="w-64 sm:w-72 px-3 py-2 text-xs bg-[#12151C] border border-white/10 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
          />
          <button
            type="submit"
            disabled={!creatingPrompt.trim()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Generate
          </button>
        </form>
      </div>

      {reports.length === 0 ? (
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl px-6 py-14 text-center space-y-3">
          <FileText className="w-8 h-8 text-slate-500 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-base font-medium text-slate-200">No reports generated yet</h2>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Ask Kestrel to audit a folder, summarize your built apps, or inspect Linux system metrics and save it as a report.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onAskAssistant(
                'Inspect this Linux system and workspace, then create a clean System & Workspace Status Report.'
              )
            }
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Generate First Report
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 bg-[#12151C] border border-white/[0.08] rounded-xl divide-y divide-white/[0.06] overflow-hidden">
            {reports.map((report) => {
              const selected = activeReport?.id === report.id;
              return (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => setSelectedId(report.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    selected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="text-sm font-medium text-slate-100 truncate">
                    {report.title}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                    <span className="capitalize">{report.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(report.createdAt).toLocaleDateString()}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {activeReport && (
            <div className="lg:col-span-8 bg-[#12151C] border border-white/[0.08] rounded-xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-white/[0.07]">
                <div className="space-y-1 min-w-0">
                  <h2 className="text-lg font-semibold text-slate-100">
                    {activeReport.title}
                  </h2>
                  <p className="text-sm text-slate-400">{activeReport.summary}</p>
                  {activeReport.filePath && (
                    <p className="text-xs font-mono text-slate-500 truncate pt-1">
                      Saved on Linux: {activeReport.filePath}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopy(activeReport)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-200 bg-[#181C26] border border-white/10 rounded-lg hover:bg-[#212735] transition-colors"
                  >
                    {copiedId === activeReport.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(activeReport)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-200 bg-[#181C26] border border-white/10 rounded-lg hover:bg-[#212735] transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    .md
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(activeReport.id)}
                    aria-label="Delete report"
                    className="p-1.5 text-slate-400 hover:text-red-300 bg-[#181C26] border border-white/10 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <pre className="text-sm text-slate-200 font-sans whitespace-pre-wrap leading-relaxed max-h-[520px] overflow-y-auto">
                {activeReport.contentMarkdown}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface MemoriesViewProps {
  memories: MemoryItem[];
  onMemoriesUpdated: (memories: MemoryItem[]) => void;
}

export const MemoriesView: React.FC<MemoriesViewProps> = ({
  memories,
  onMemoriesUpdated,
}) => {
  const [content, setContent] = useState('');
  const [category, setCategory] = useState<MemoryItem['category']>('general');
  const [filter, setFilter] = useState<'all' | MemoryItem['category']>('all');
  const [saving, setSaving] = useState(false);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    setSaving(true);
    try {
      const res = await fetch('/api/memories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: content.trim(), category }),
      });
      if (res.ok) {
        const data = await res.json();
        onMemoriesUpdated(data.memories || []);
        setContent('');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/memories/${id}`, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      onMemoriesUpdated(data.memories || []);
    }
  };

  const filtered =
    filter === 'all' ? memories : memories.filter((m) => m.category === filter);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100">Memories</h1>
        <p className="mt-1 text-sm text-slate-400">
          Persistent notes, preferences, reminders, and context Kestrel recalls across every conversation.
        </p>
      </div>

      {/* Add Memory Form */}
      <form
        onSubmit={handleAdd}
        className="flex flex-col sm:flex-row gap-3 bg-[#12151C] border border-white/[0.08] rounded-xl p-4"
      >
        <input
          type="text"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Tell Kestrel something to remember (e.g. My Python apps live in ~/Projects/ml)…"
          className="flex-1 px-3.5 py-2 text-sm bg-[#0B0D11] border border-white/10 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as MemoryItem['category'])}
          aria-label="Memory category"
          className="px-3 py-2 text-xs font-medium bg-[#0B0D11] border border-white/10 rounded-lg text-slate-200 focus:outline-none"
        >
          <option value="general">General</option>
          <option value="project">Project</option>
          <option value="preference">Preference</option>
          <option value="reminder">Reminder</option>
          <option value="system">System</option>
        </select>
        <button
          type="submit"
          disabled={saving || !content.trim()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white disabled:opacity-40 transition-colors whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          Remember
        </button>
      </form>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1 p-1 bg-[#12151C] border border-white/10 rounded-lg w-fit overflow-x-auto">
        {(['all', 'project', 'preference', 'reminder', 'system', 'general'] as const).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setFilter(cat)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
              filter === cat
                ? 'bg-slate-200 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl px-6 py-12 text-center space-y-2">
          <Brain className="w-7 h-7 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-200">No memories in this view</p>
          <p className="text-xs text-slate-400">
            Add a note above or say "Remember that…" to the corner voice circle.
          </p>
        </div>
      ) : (
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl divide-y divide-white/[0.06]">
          {filtered.map((mem) => (
            <div
              key={mem.id}
              className="flex items-start justify-between gap-4 px-5 py-4 hover:bg-white/[0.02] transition-colors"
            >
              <div className="space-y-1 min-w-0">
                <p className="text-sm text-slate-100 leading-relaxed">{mem.content}</p>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span className="capitalize">{mem.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{new Date(mem.createdAt).toLocaleString()}</span>
                  {mem.tags.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-400">{mem.tags.join(', ')}</span>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(mem.id)}
                aria-label="Forget memory"
                className="p-1.5 text-slate-500 hover:text-red-300 rounded-lg hover:bg-white/5 transition-colors shrink-0"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
