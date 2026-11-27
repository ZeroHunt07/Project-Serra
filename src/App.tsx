import React, { useEffect, useState } from 'react';
import {
  Brain,
  FileText,
  FolderSearch,
  Layers,
  LayoutDashboard,
  Maximize2,
  Minimize2,
  Monitor,
  Sparkles,
  Terminal,
} from 'lucide-react';
import {
  AppSummaryItem,
  ChatMessage,
  CommandLogItem,
  LinuxSystemSummary,
  MemoryItem,
  PersistentState,
  ReportItem,
} from './types';
import { VoiceOrb } from './components/VoiceOrb';
import { FolderExplorer } from './components/FolderExplorer';
import { AppSummariesView } from './components/AppSummariesView';
import { MemoriesView, ReportsView } from './components/ReportsAndMemoryView';
import { CommandsView, LinuxNativeView } from './components/CommandAndNativeView';

type TabId =
  | 'overview'
  | 'folders'
  | 'apps'
  | 'reports'
  | 'memories'
  | 'commands'
  | 'native';

function formatGb(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export default function App() {
  const searchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const initialCornerMode = searchParams?.get('mode') === 'corner';
  const isNativeWindow =
    searchParams?.get('native') === '1' || Boolean(typeof window !== 'undefined' && window.kestrelDesktop?.isNativeDesktop);

  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [cornerMode, setCornerMode] = useState<boolean>(initialCornerMode);
  const [orbAwake, setOrbAwake] = useState<boolean>(true);
  const [state, setState] = useState<PersistentState | null>(null);
  const [system, setSystem] = useState<LinuxSystemSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [overviewInput, setOverviewInput] = useState('');
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      );
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  // Global keyboard shortcuts: Alt+S, Ctrl+Shift+S, Alt+Space, or Ctrl+K to toggle wake/hide Serra
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isWakeKey =
        (e.altKey && (e.code === 'KeyS' || e.key.toLowerCase() === 's')) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === 'KeyS' || e.key.toLowerCase() === 's')) ||
        (e.altKey && e.code === 'Space') ||
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k');

      if (isWakeKey) {
        e.preventDefault();
        setOrbAwake((prev) => !prev);
      } else if (e.key === 'Escape' && orbAwake) {
        if (isNativeWindow && window.kestrelDesktop) {
          window.kestrelDesktop.hideOrb();
        } else {
          setOrbAwake(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [orbAwake, isNativeWindow]);

  useEffect(() => {
    if (!isNativeWindow || !window.kestrelDesktop?.onWakeSignal) return;
    return window.kestrelDesktop.onWakeSignal(() => {
      setOrbAwake(true);
    });
  }, [isNativeWindow]);

  useEffect(() => {
    if (isNativeWindow && cornerMode) {
      document.documentElement.style.background = 'transparent';
      document.body.style.background = 'transparent';
    } else {
      document.documentElement.style.background = '';
      document.body.style.background = '';
    }
  }, [isNativeWindow, cornerMode]);

  useEffect(() => {
    const bootstrap = async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = await fetch('/api/state');
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load desktop state');
        setState(data.state);
        setSystem(data.system);
        if (data.state?.settings?.startMinimized) {
          setOrbAwake(false);
        }
      } catch (err: unknown) {
        setLoadError(err instanceof Error ? err.message : 'Unable to connect to Serra server');
      } finally {
        setLoading(false);
      }
    };
    bootstrap();
  }, []);

  const sendToAssistant = async (text: string): Promise<string | null> => {
    const trimmed = text.trim();
    if (!trimmed) return null;

    setOrbAwake(true);
    const userMsg: ChatMessage = {
      id: `${Date.now()}-u`,
      role: 'user',
      text: trimmed,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setIsProcessing(true);

    try {
      const historyPayload = messages.slice(-6).map((m) => ({
        role: m.role,
        text: m.text.length > 400 ? m.text.slice(0, 400) + '...' : m.text,
      }));
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed, history: historyPayload }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Assistant request failed');
      }

      if (data.state) {
        setState(data.state);
      }
      const assistantMsg: ChatMessage = {
        id: `${Date.now()}-a`,
        role: 'assistant',
        text: data.reply,
        toolTrace: data.toolTrace,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      return data.reply as string;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Request failed';
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-err`,
          role: 'assistant',
          text: msg,
          createdAt: new Date().toISOString(),
          isError: true,
        },
      ]);
      return null;
    } finally {
      setIsProcessing(false);
    }
  };

  const updateSettingsPatch = async (patch: Partial<PersistentState['settings']>) => {
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = await res.json();
        setState((prev) => (prev ? { ...prev, settings: data.settings } : prev));
        if (data.system) setSystem(data.system);
      }
    } catch {
      // Ignore settings persistence error
    }
  };

  const navItems: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'folders', label: 'Folders', icon: FolderSearch },
    { id: 'apps', label: 'My Apps', icon: Layers },
    { id: 'reports', label: 'Reports', icon: FileText },
    { id: 'memories', label: 'Memories', icon: Brain },
    { id: 'commands', label: 'Commands', icon: Terminal },
    { id: 'native', label: 'Desktop App', icon: Monitor },
  ];

  const handleOrbToggle = (awake: boolean) => {
    if (!awake && isNativeWindow && window.kestrelDesktop) {
      window.kestrelDesktop.hideOrb();
      return;
    }
    setOrbAwake(awake);
  };

  // Transparent native Electron / GTK3 corner window mode
  if (cornerMode && isNativeWindow) {
    return (
      <div className="min-h-screen bg-transparent text-slate-100 relative overflow-hidden">
        <div className="fixed top-3 right-5 z-40">
          <button
            type="button"
            onClick={() => window.kestrelDesktop?.openWorkspace()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-slate-200 bg-[#12151C]/90 border border-white/10 rounded-lg hover:bg-[#191E29] transition-colors backdrop-blur-md"
          >
            <Maximize2 className="w-3 h-3" />
            Workspace
          </button>
        </div>

        <VoiceOrb
          isAwake={orbAwake}
          onToggleAwake={handleOrbToggle}
          corner={state?.settings.orbCorner || 'bottom-right'}
          autoSpeak={Boolean(state?.settings.autoSpeak)}
          onToggleAutoSpeak={() =>
            updateSettingsPatch({ autoSpeak: !state?.settings.autoSpeak })
          }
          messages={messages}
          isProcessing={isProcessing}
          onSendMessage={sendToAssistant}
          onClearMessages={() => setMessages([])}
        />
      </div>
    );
  }

  // Minimalist Desktop Overlay Mode (Browser Preview)
  if (cornerMode) {
    return (
      <div className="min-h-screen bg-[#0e0e10] text-zinc-100 relative overflow-hidden flex flex-col justify-between p-8">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3 text-xs text-zinc-400">
            <span className="font-semibold text-zinc-200 text-sm tracking-wider uppercase">Serra</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{system?.hostname || 'linux'}</span>
          </div>
          <button
            type="button"
            onClick={() => setCornerMode(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-300 bg-zinc-900 border border-zinc-800 rounded-lg hover:bg-zinc-800 hover:text-white transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Open Workspace
          </button>
        </div>

        <div className="my-auto max-w-md space-y-3 select-none">
          <div className="text-6xl font-light tracking-tight text-zinc-200 tabular-nums">
            {clockText}
          </div>
          <p className="text-sm text-zinc-400 leading-relaxed">
            Minimal voice interface active on the right. Tap the center orb, or press{' '}
            <span className="font-mono text-zinc-200 bg-zinc-900 px-1.5 py-0.5 rounded border border-zinc-800">Space</span> /{' '}
            <span className="font-mono text-zinc-200 bg-zinc-900 px-1.5 py-0.5 rounded border border-zinc-800">Alt+S</span> to speak to Serra.
          </p>
        </div>

        <div className="text-xs text-zinc-600 font-mono truncate">
          {system?.workspaceRoot || ''}
        </div>

        <VoiceOrb
          isAwake={orbAwake}
          onToggleAwake={setOrbAwake}
          corner={state?.settings.orbCorner || 'bottom-right'}
          autoSpeak={Boolean(state?.settings.autoSpeak)}
          onToggleAutoSpeak={() =>
            updateSettingsPatch({ autoSpeak: !state?.settings.autoSpeak })
          }
          messages={messages}
          isProcessing={isProcessing}
          onSendMessage={sendToAssistant}
          onClearMessages={() => setMessages([])}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0D11] text-[#F2F4F8] flex flex-col md:flex-row">
      {/* Left Navigation Sidebar */}
      <aside className="w-full md:w-[244px] shrink-0 bg-[#0E1117] border-b md:border-b-0 md:border-r border-white/[0.07] flex flex-col justify-between">
        <div className="p-4 space-y-6">
          <div className="flex items-center justify-between px-2 pt-1">
            <span className="font-display text-lg font-semibold tracking-tight text-slate-100 whitespace-nowrap">
              Serra
            </span>
            <button
              type="button"
              onClick={() => setCornerMode(true)}
              title="Switch to minimal corner overlay"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] rounded-md transition-colors whitespace-nowrap"
            >
              <Minimize2 className="w-3 h-3" />
              Corner
            </button>
          </div>

          <nav className="flex md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white/[0.08] text-slate-100'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.04]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden md:block p-4 border-t border-white/[0.07] space-y-2 text-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span>Voice circle</span>
            <button
              type="button"
              onClick={() => setOrbAwake((v) => !v)}
              className="text-sky-300 hover:text-sky-200 font-medium"
            >
              {orbAwake ? 'Hide' : 'Wake'}
            </button>
          </div>
          {system && (
            <div className="text-[11px] font-mono text-slate-500 truncate" title={system.workspaceRoot}>
              {system.workspaceRoot}
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 px-5 py-6 md:px-10 md:py-8 pb-28">
        <div className="max-w-5xl mx-auto">
          {loading ? (
            <div className="space-y-4 py-8">
              <div className="h-8 w-56 bg-white/[0.05] rounded animate-pulse" />
              <div className="h-32 bg-white/[0.04] rounded-xl animate-pulse" />
            </div>
          ) : loadError ? (
            <div className="bg-red-500/10 border border-red-500/25 rounded-xl p-5 text-sm text-red-200">
              {loadError}
            </div>
          ) : (
            <>
              {activeTab === 'overview' && (
                <div className="space-y-8">
                  {/* Hero Header + Direct Prompt */}
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-100">
                          Linux Desktop Assistant
                        </h1>
                        <p className="mt-1 text-sm text-slate-400">
                          Find folders, describe codebases, remember details, run commands, and summarize your built apps.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
                        <a
                          href="/api/desktop/bundle.tar.gz"
                          download="kestrel-linux-desktop.tar.gz"
                          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#151922] border border-white/10 rounded-lg hover:bg-[#1C222E] transition-colors whitespace-nowrap"
                        >
                          <Monitor className="w-3.5 h-3.5" />
                          Get Native Linux App
                        </a>
                        <button
                          type="button"
                          onClick={() => setOrbAwake((v) => !v)}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white transition-colors whitespace-nowrap"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {orbAwake ? 'Hide Corner Circle' : 'Wake Corner Circle'}
                        </button>
                      </div>
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!overviewInput.trim()) return;
                        sendToAssistant(overviewInput);
                        setOverviewInput('');
                      }}
                      className="flex flex-col sm:flex-row gap-2.5 bg-[#12151C] border border-white/[0.08] rounded-xl p-3"
                    >
                      <input
                        type="text"
                        value={overviewInput}
                        onChange={(e) => setOverviewInput(e.target.value)}
                        placeholder="Ask Serra to do work (e.g. Find my app folders, summarize what I built, or run commands)…"
                        className="flex-1 bg-transparent px-2.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!overviewInput.trim() || isProcessing}
                        className="px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white disabled:opacity-40 transition-colors whitespace-nowrap"
                      >
                        {isProcessing ? 'Working…' : 'Ask Serra'}
                      </button>
                    </form>
                  </div>

                  {/* Real Linux Host Summary Strip */}
                  {system && (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
                        <div className="text-xs text-slate-400">Linux Machine</div>
                        <div className="mt-1 text-base font-medium text-slate-100 truncate font-mono">
                          {system.hostname}
                        </div>
                        <div className="mt-1 text-xs text-slate-500">
                          {system.arch} · {system.cpus} cores
                        </div>
                      </div>
                      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
                        <div className="text-xs text-slate-400">Available Memory</div>
                        <div className="mt-1 text-base font-medium text-slate-100 tabular-nums font-mono">
                          {formatGb(system.freeMemBytes)}
                        </div>
                        <div className="mt-1 text-xs text-slate-500 tabular-nums">
                          of {formatGb(system.totalMemBytes)} total
                        </div>
                      </div>
                      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
                        <div className="text-xs text-slate-400">Saved Memories</div>
                        <div className="mt-1 text-base font-medium text-slate-100 tabular-nums font-mono">
                          {state?.memories.length || 0}
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('memories')}
                          className="mt-1 text-xs text-sky-300 hover:text-sky-200"
                        >
                          Open notebook
                        </button>
                      </div>
                      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
                        <div className="text-xs text-slate-400">Apps & Reports</div>
                        <div className="mt-1 text-base font-medium text-slate-100 tabular-nums font-mono">
                          {state?.appSummaries.length || 0} apps · {state?.reports.length || 0} reports
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('apps')}
                          className="mt-1 text-xs text-sky-300 hover:text-sky-200"
                        >
                          Inspect apps
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Quick Capability Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <button
                      type="button"
                      onClick={() => setActiveTab('folders')}
                      className="text-left bg-[#12151C] border border-white/[0.08] hover:border-white/20 rounded-xl p-5 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                        <FolderSearch className="w-4 h-4 text-sky-400" />
                        <span>Find Folders & Describe Projects</span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Browse your Linux directories, search recursively for folders or files, and ask Serra to inspect any folder.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('apps')}
                      className="text-left bg-[#12151C] border border-white/[0.08] hover:border-white/20 rounded-xl p-5 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                        <Layers className="w-4 h-4 text-sky-400" />
                        <span>Summarize Apps You Made</span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Automatically detect Node, Python, Rust, and Go projects across your folders and generate concise summaries.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('reports')}
                      className="text-left bg-[#12151C] border border-white/[0.08] hover:border-white/20 rounded-xl p-5 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                        <FileText className="w-4 h-4 text-sky-400" />
                        <span>Create & Export Reports</span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Generate structured Markdown reports for system audits, folders, or app portfolios saved directly on Linux.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setActiveTab('commands')}
                      className="text-left bg-[#12151C] border border-white/[0.08] hover:border-white/20 rounded-xl p-5 transition-colors space-y-1.5"
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                        <Terminal className="w-4 h-4 text-sky-400" />
                        <span>Run Commands & Do Work</span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Execute Linux inspection and developer tools via the corner voice circle or direct terminal runner.
                      </p>
                    </button>
                  </div>

                  {/* Recent Activity Split */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-slate-100">Recent Memories</h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('memories')}
                          className="text-xs text-slate-400 hover:text-slate-200"
                        >
                          View all
                        </button>
                      </div>
                      {!state?.memories.length ? (
                        <p className="text-xs text-slate-500 py-4">
                          No memories saved yet. Ask Serra to remember anything for you.
                        </p>
                      ) : (
                        <div className="divide-y divide-white/[0.06]">
                          {state.memories.slice(0, 4).map((m) => (
                            <div key={m.id} className="py-2.5 text-xs space-y-0.5">
                              <div className="text-slate-200">{m.content}</div>
                              <div className="text-slate-500 capitalize">
                                {m.category} · {new Date(m.createdAt).toLocaleDateString()}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h2 className="text-sm font-semibold text-slate-100">Recent Reports</h2>
                        <button
                          type="button"
                          onClick={() => setActiveTab('reports')}
                          className="text-xs text-slate-400 hover:text-slate-200"
                        >
                          View all
                        </button>
                      </div>
                      {!state?.reports.length ? (
                        <p className="text-xs text-slate-500 py-4">
                          No reports generated yet. Ask Serra to write a report on your workspace or apps.
                        </p>
                      ) : (
                        <div className="divide-y divide-white/[0.06]">
                          {state.reports.slice(0, 4).map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => setActiveTab('reports')}
                              className="w-full text-left py-2.5 text-xs space-y-0.5 hover:bg-white/[0.02] transition-colors"
                            >
                              <div className="text-slate-200 font-medium truncate">{r.title}</div>
                              <div className="text-slate-500 truncate">{r.summary}</div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'folders' && (
                <FolderExplorer
                  workspaceRoot={system?.workspaceRoot || '.'}
                  onAskAssistant={sendToAssistant}
                />
              )}

              {activeTab === 'apps' && (
                <AppSummariesView
                  apps={state?.appSummaries || []}
                  workspaceRoot={system?.workspaceRoot || '.'}
                  onAppsUpdated={(apps: AppSummaryItem[]) =>
                    setState((prev) => (prev ? { ...prev, appSummaries: apps } : prev))
                  }
                  onAskAssistant={sendToAssistant}
                />
              )}

              {activeTab === 'reports' && (
                <ReportsView
                  reports={state?.reports || []}
                  onReportsUpdated={(reports: ReportItem[]) =>
                    setState((prev) => (prev ? { ...prev, reports } : prev))
                  }
                  onAskAssistant={sendToAssistant}
                />
              )}

              {activeTab === 'memories' && (
                <MemoriesView
                  memories={state?.memories || []}
                  onMemoriesUpdated={(memories: MemoryItem[]) =>
                    setState((prev) => (prev ? { ...prev, memories } : prev))
                  }
                />
              )}

              {activeTab === 'commands' && (
                <CommandsView
                  history={state?.commandHistory || []}
                  workspaceRoot={system?.workspaceRoot || '.'}
                  onHistoryUpdated={(commandHistory: CommandLogItem[]) =>
                    setState((prev) => (prev ? { ...prev, commandHistory } : prev))
                  }
                />
              )}

              {activeTab === 'native' && (
                <LinuxNativeView
                  system={system}
                  orbCorner={state?.settings.orbCorner || 'bottom-right'}
                  onUpdateCorner={(orbCorner) => updateSettingsPatch({ orbCorner })}
                  onEnableCornerOverlay={() => setCornerMode(true)}
                />
              )}
            </>
          )}
        </div>
      </main>

      {/* Persistent Minimalist Corner Voice Circle */}
      <VoiceOrb
        isAwake={orbAwake}
        onToggleAwake={setOrbAwake}
        corner={state?.settings.orbCorner || 'bottom-right'}
        autoSpeak={Boolean(state?.settings.autoSpeak)}
        onToggleAutoSpeak={() =>
          updateSettingsPatch({ autoSpeak: !state?.settings.autoSpeak })
        }
        messages={messages}
        isProcessing={isProcessing}
        onSendMessage={sendToAssistant}
        onClearMessages={() => setMessages([])}
      />
    </div>
  );
}
