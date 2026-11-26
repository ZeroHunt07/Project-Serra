import React, { useState } from 'react';
import { Check, Copy, Download, Play, Terminal } from 'lucide-react';
import { CommandLogItem, LinuxSystemSummary } from '../types';

interface CommandsViewProps {
  history: CommandLogItem[];
  workspaceRoot: string;
  onHistoryUpdated: (history: CommandLogItem[]) => void;
}

export const CommandsView: React.FC<CommandsViewProps> = ({
  history,
  workspaceRoot,
  onHistoryUpdated,
}) => {
  const [command, setCommand] = useState('');
  const [cwd, setCwd] = useState(workspaceRoot);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runCmd = async (cmdToRun?: string) => {
    const target = (cmdToRun ?? command).trim();
    if (!target || running) return;
    setRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/commands/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: target, cwd }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Command failed');
      onHistoryUpdated(data.history || []);
      if (!cmdToRun) setCommand('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not run command');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
          Linux Command Runner
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          Run direct Linux and developer commands inside your workspace or ask Kestrel via voice to execute tasks.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          runCmd();
        }}
        className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4 space-y-3"
      >
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Terminal className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="e.g. ls -la, git status, df -h, uname -a, npm run lint"
              className="w-full pl-10 pr-4 py-2.5 text-sm font-mono bg-[#0B0D11] border border-white/10 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400/60"
            />
          </div>
          <input
            type="text"
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            aria-label="Working directory"
            className="sm:w-56 px-3 py-2.5 text-xs font-mono bg-[#0B0D11] border border-white/10 rounded-lg text-slate-300 focus:outline-none focus:border-sky-400/60"
          />
          <button
            type="submit"
            disabled={running || !command.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {running ? 'Running…' : 'Run'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Quick commands:</span>
          {['ls -la', 'uname -a', 'df -h', 'free -h', 'git status'].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => runCmd(preset)}
              className="px-2.5 py-1 font-mono text-slate-300 hover:text-white bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] rounded-md transition-colors"
            >
              {preset}
            </button>
          ))}
        </div>
      </form>

      {error && (
        <div className="px-4 py-3 text-sm text-red-200 bg-red-500/10 border border-red-500/25 rounded-lg">
          {error}
        </div>
      )}

      {history.length === 0 ? (
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl px-6 py-12 text-center text-sm text-slate-400">
          No commands executed yet. Try running <span className="font-mono text-slate-200">uname -a</span> or <span className="font-mono text-slate-200">ls -la</span> above.
        </div>
      ) : (
        <div className="space-y-3">
          {history.map((item) => (
            <div
              key={item.id}
              className="bg-[#12151C] border border-white/[0.08] rounded-xl overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-white/[0.06] text-xs">
                <div className="flex items-center gap-2 font-mono text-slate-100">
                  <span>$ {item.command}</span>
                </div>
                <div className="flex items-center gap-2 text-slate-400 tabular-nums">
                  <span
                    className={
                      item.exitCode === 0 ? 'text-emerald-400' : 'text-red-400'
                    }
                  >
                    exit {item.exitCode}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{item.durationMs} ms</span>
                  <span aria-hidden="true">·</span>
                  <span>{new Date(item.executedAt).toLocaleTimeString()}</span>
                </div>
              </div>
              <pre className="p-4 text-xs font-mono text-slate-300 bg-[#0B0D11] overflow-x-auto max-h-64 whitespace-pre-wrap">
                {item.stdout || item.stderr || '(no output)'}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface LinuxNativeViewProps {
  system: LinuxSystemSummary | null;
  orbCorner: 'bottom-right' | 'bottom-left';
  onUpdateCorner: (corner: 'bottom-right' | 'bottom-left') => void;
  onEnableCornerOverlay: () => void;
}

export const LinuxNativeView: React.FC<LinuxNativeViewProps> = ({
  system,
  orbCorner,
  onUpdateCorner,
  onEnableCornerOverlay,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const installCmd = `tar -xzf kestrel-linux-desktop.tar.gz -C ~/kestrel
cd ~/kestrel
export GEMINI_API_KEY="your_key_here"
chmod +x desktop/install-linux.sh
./desktop/install-linux.sh`;

  const packageCmd = `cd ~/kestrel/desktop
npm install
npm run package:linux
# Outputs AppImage & .deb into ~/kestrel/dist-linux/`;

  const copyBlock = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Native Linux Desktop Application
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Run Kestrel as a true native Linux desktop app — a transparent, always-on-top corner voice circle with a system tray icon, global Alt+Space wake/hide shortcut, and AppImage / .deb packaging.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onEnableCornerOverlay}
            className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#151922] border border-white/10 rounded-lg hover:bg-[#1C222E] transition-colors whitespace-nowrap"
          >
            Preview Corner Mode
          </button>
          <a
            href="/api/desktop/bundle.tar.gz"
            download="kestrel-linux-desktop.tar.gz"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-100 text-slate-950 rounded-lg hover:bg-white transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download Linux App (.tar.gz)
          </a>
        </div>
      </div>

      {/* Native Capabilities Summary */}
      <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Corner Voice Circle Position</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Native Electron window (<span className="font-mono text-slate-200">desktop/main.cjs</span>) stays transparent over your desktop. Press <span className="font-mono text-slate-200">Alt + Space</span> to wake or hide from any app.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-[#0B0D11] border border-white/10 rounded-lg w-fit">
          {(['bottom-right', 'bottom-left'] as const).map((pos) => (
            <button
              key={pos}
              type="button"
              onClick={() => {
                onUpdateCorner(pos);
                window.kestrelDesktop?.setCorner(pos);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                orbCorner === pos
                  ? 'bg-slate-200 text-slate-950'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {pos === 'bottom-right' ? 'Bottom Right' : 'Bottom Left'}
            </button>
          ))}
        </div>
      </div>

      {/* Host Telemetry */}
      {system && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
            <div className="text-xs text-slate-400">Host</div>
            <div className="mt-1 text-sm font-mono text-slate-100 truncate">{system.hostname}</div>
          </div>
          <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
            <div className="text-xs text-slate-400">Kernel</div>
            <div className="mt-1 text-sm font-mono text-slate-100 truncate">
              {system.platform} {system.release.split('-')[0]}
            </div>
          </div>
          <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
            <div className="text-xs text-slate-400">CPU Threads</div>
            <div className="mt-1 text-sm font-mono tabular-nums text-slate-100">{system.cpus}</div>
          </div>
          <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-4">
            <div className="text-xs text-slate-400">User</div>
            <div className="mt-1 text-sm font-mono text-slate-100 truncate">{system.user}</div>
          </div>
        </div>
      )}

      {/* Install & Packaging Instructions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                1. Install & Run Native Electron Desktop App
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Builds the app, installs the transparent corner window + tray icon, and adds Kestrel to your GNOME/KDE app launcher.
              </p>
            </div>
            <button
              type="button"
              onClick={() => copyBlock('install', installCmd)}
              className="p-2 text-slate-300 hover:text-white bg-white/[0.05] rounded-lg shrink-0"
              title="Copy install steps"
            >
              {copiedKey === 'install' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <pre className="p-3.5 rounded-lg bg-[#0B0D11] border border-white/[0.06] text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap">
            {installCmd}
          </pre>
        </div>

        <div className="bg-[#12151C] border border-white/[0.08] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">
                2. Build Standalone .AppImage / .deb
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Package a standalone Linux binary with electron-builder for Debian, Ubuntu, Fedora, or Arch.
              </p>
            </div>
            <button
              type="button"
              onClick={() => copyBlock('package', packageCmd)}
              className="p-2 text-slate-300 hover:text-white bg-white/[0.05] rounded-lg shrink-0"
              title="Copy build commands"
            >
              {copiedKey === 'package' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <pre className="p-3.5 rounded-lg bg-[#0B0D11] border border-white/[0.06] text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap">
            {packageCmd}
          </pre>
        </div>
      </div>
    </div>
  );
};
