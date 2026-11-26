import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  EyeOff,
  Mic,
  MicOff,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ChatMessage } from '../types';

export type OrbStatus = 'idle' | 'listening' | 'thinking' | 'speaking';

interface VoiceOrbProps {
  isAwake: boolean;
  onToggleAwake: (awake: boolean) => void;
  corner: 'bottom-right' | 'bottom-left';
  autoSpeak: boolean;
  onToggleAutoSpeak: () => void;
  messages: ChatMessage[];
  isProcessing: boolean;
  onSendMessage: (text: string) => Promise<string | null>;
  onClearMessages: () => void;
}

export const VoiceOrb: React.FC<VoiceOrbProps> = ({
  isAwake,
  onToggleAwake,
  corner,
  autoSpeak,
  onToggleAutoSpeak,
  messages,
  isProcessing,
  onSendMessage,
  onClearMessages,
}) => {
  const [input, setInput] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [orbStatus, setOrbStatus] = useState<OrbStatus>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafLevelRef = useRef<number | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const levelRef = useRef(0);

  useEffect(() => {
    levelRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    if (isProcessing) {
      setOrbStatus('thinking');
    } else if (orbStatus === 'thinking') {
      setOrbStatus('idle');
    }
  }, [isProcessing]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, drawerOpen, isAwake]);

  // Organic ChatGPT-inspired voice circle canvas animation
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationId = 0;
    let phase = 0;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const size = isAwake ? 76 : 42;
      if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const lvl = levelRef.current;
      const baseRadius = isAwake ? 26 : 14;

      const speed =
        orbStatus === 'thinking'
          ? 0.075
          : orbStatus === 'listening'
            ? 0.055 + lvl * 0.05
            : orbStatus === 'speaking'
              ? 0.06
              : 0.018;
      phase += speed;

      const amplitude =
        orbStatus === 'listening'
          ? 2.2 + lvl * 7.5
          : orbStatus === 'speaking'
            ? 3.2 + Math.abs(Math.sin(phase * 1.7)) * 3.0
            : orbStatus === 'thinking'
              ? 2.6
              : isAwake
                ? 0.9
                : 0.35;

      // Subtle outer halo
      const haloRadius = baseRadius + (isAwake ? 10 : 4) + amplitude * 0.8;
      const haloGrad = ctx.createRadialGradient(cx, cy, baseRadius * 0.3, cx, cy, haloRadius);
      if (orbStatus === 'listening') {
        haloGrad.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
        haloGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      } else if (orbStatus === 'speaking') {
        haloGrad.addColorStop(0, 'rgba(226, 232, 240, 0.26)');
        haloGrad.addColorStop(1, 'rgba(226, 232, 240, 0)');
      } else {
        haloGrad.addColorStop(0, 'rgba(248, 250, 252, 0.14)');
        haloGrad.addColorStop(1, 'rgba(248, 250, 252, 0)');
      }
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
      ctx.fill();

      // Organic deformed circle path
      const points = 72;
      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const angle = (i / points) * Math.PI * 2;
        const wave1 = Math.sin(angle * 3 + phase) * amplitude * 0.55;
        const wave2 = Math.cos(angle * 5 - phase * 1.3) * amplitude * 0.35;
        const wave3 = Math.sin(angle * 2 + phase * 0.7) * amplitude * 0.25;
        const r = baseRadius + wave1 + wave2 + wave3;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();

      const sphereGrad = ctx.createRadialGradient(
        cx - baseRadius * 0.28,
        cy - baseRadius * 0.32,
        baseRadius * 0.1,
        cx,
        cy,
        baseRadius + amplitude
      );

      if (orbStatus === 'listening') {
        sphereGrad.addColorStop(0, '#F0F9FF');
        sphereGrad.addColorStop(0.55, '#7DD3FC');
        sphereGrad.addColorStop(1, '#0284C7');
      } else if (orbStatus === 'thinking') {
        sphereGrad.addColorStop(0, '#FFFFFF');
        sphereGrad.addColorStop(0.6, '#CBD5E1');
        sphereGrad.addColorStop(1, '#475569');
      } else if (orbStatus === 'speaking') {
        sphereGrad.addColorStop(0, '#FFFFFF');
        sphereGrad.addColorStop(0.55, '#E2E8F0');
        sphereGrad.addColorStop(1, '#38BDF8');
      } else {
        sphereGrad.addColorStop(0, '#F8FAFC');
        sphereGrad.addColorStop(0.65, '#CBD5E1');
        sphereGrad.addColorStop(1, '#64748B');
      }

      ctx.fillStyle = sphereGrad;
      ctx.fill();

      // Crisp inner sheen ring
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.restore();
      animationId = requestAnimationFrame(render);
    };

    animationId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animationId);
  }, [isAwake, orbStatus]);

  const stopAudioCleanup = () => {
    if (rafLevelRef.current) {
      cancelAnimationFrame(rafLevelRef.current);
      rafLevelRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  };

  useEffect(() => {
    return () => {
      stopAudioCleanup();
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
      }
    };
  }, []);

  const speakText = async (text: string) => {
    if (!autoSpeak || !text.trim()) return;
    try {
      setOrbStatus('speaking');
      const res = await fetch('/api/assistant/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        setOrbStatus('idle');
        return;
      }
      const data = await res.json();
      if (data.audioBase64) {
        if (audioPlayerRef.current) {
          audioPlayerRef.current.pause();
        }
        const audio = new Audio(`data:audio/wav;base64,${data.audioBase64}`);
        audioPlayerRef.current = audio;
        audio.onended = () => setOrbStatus('idle');
        audio.onerror = () => setOrbStatus('idle');
        await audio.play();
      } else {
        setOrbStatus('idle');
      }
    } catch {
      setOrbStatus('idle');
    }
  };

  const handleStopSpeaking = () => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current = null;
    }
    setOrbStatus('idle');
  };

  const handleSubmit = async (textToSend?: string) => {
    const trimmed = (textToSend ?? input).trim();
    if (!trimmed || isProcessing) return;
    if (!textToSend) setInput('');
    setDrawerOpen(true);
    setVoiceError(null);
    const reply = await onSendMessage(trimmed);
    if (reply && autoSpeak) {
      await speakText(reply);
    }
  };

  const toggleVoiceCapture = async () => {
    setVoiceError(null);
    if (orbStatus === 'speaking') {
      handleStopSpeaking();
      return;
    }

    if (orbStatus === 'listening' && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError('Microphone capture is unavailable in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // Live audio level meter for organic orb reaction
      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const updateLevel = () => {
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        const avg = sum / dataArray.length / 255;
        setAudioLevel(Math.min(1, avg * 2.4));
        rafLevelRef.current = requestAnimationFrame(updateLevel);
      };
      rafLevelRef.current = requestAnimationFrame(updateLevel);

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stopAudioCleanup();
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 400) {
          setOrbStatus('idle');
          return;
        }
        setOrbStatus('thinking');
        try {
          const buffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const base64 = btoa(binary);

          const res = await fetch('/api/assistant/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType }),
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || 'Voice transcription failed');
          }
          if (data.text?.trim()) {
            await handleSubmit(data.text.trim());
          } else {
            setOrbStatus('idle');
          }
        } catch (err: unknown) {
          setVoiceError(err instanceof Error ? err.message : 'Could not transcribe audio');
          setOrbStatus('idle');
        }
      };

      recorder.start();
      setOrbStatus('listening');
      setDrawerOpen(true);
    } catch {
      stopAudioCleanup();
      setVoiceError('Microphone permission denied. Type a command below or allow mic access.');
      setOrbStatus('idle');
    }
  };

  const positionClass =
    corner === 'bottom-left' ? 'left-5 items-start' : 'right-5 items-end';

  // Sleeping / Hidden state in corner
  if (!isAwake) {
    return (
      <div className={`fixed bottom-5 z-50 flex flex-col ${positionClass}`}>
        <button
          type="button"
          onClick={() => {
            onToggleAwake(true);
            setDrawerOpen(true);
          }}
          title="Wake Kestrel (Alt+Space)"
          aria-label="Wake Kestrel assistant"
          className="group relative flex items-center gap-2.5 rounded-full bg-[#12151C]/85 px-2 py-2 backdrop-blur-md border border-white/10 shadow-lg transition-all duration-200 hover:scale-105 hover:border-white/25 hover:bg-[#171B24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <canvas
            ref={canvasRef}
            className="h-[42px] w-[42px] block"
            aria-hidden="true"
          />
          <span className="max-w-0 overflow-hidden whitespace-nowrap text-xs font-medium text-slate-200 transition-all duration-200 group-hover:max-w-[140px] group-hover:pr-2.5">
            Wake Kestrel
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className={`fixed bottom-5 z-50 flex flex-col gap-3 ${positionClass}`}>
      {/* Minimalist Floating Assistant Drawer */}
      {drawerOpen && (
        <div
          className="w-[min(390px,calc(100vw-2.5rem))] rounded-2xl bg-[#12151C]/95 backdrop-blur-xl border border-white/10 shadow-2xl overflow-hidden transition-all duration-200"
          role="dialog"
          aria-label="Kestrel Assistant"
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.07]">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-slate-100">
                Kestrel
              </span>
              <span className="text-xs text-slate-500">·</span>
              <span className="text-xs text-slate-400 capitalize">
                {orbStatus === 'idle' ? 'Ready' : orbStatus}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onToggleAutoSpeak}
                title={autoSpeak ? 'Mute voice replies' : 'Speak replies aloud'}
                aria-label={autoSpeak ? 'Mute voice replies' : 'Speak replies aloud'}
                className={`p-1.5 rounded-lg transition-colors ${
                  autoSpeak
                    ? 'text-sky-300 bg-sky-500/15'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-white/5'
                }`}
              >
                {autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={onClearMessages}
                  title="Clear thread"
                  aria-label="Clear thread"
                  className="px-2 py-1 text-xs text-slate-400 hover:text-slate-200 hover:bg-white/5 rounded-lg transition-colors"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                title="Collapse drawer"
                aria-label="Collapse drawer"
                className="p-1.5 text-slate-400 hover:text-slate-200 hover:bg-white/5 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Conversation */}
          <div
            ref={scrollRef}
            className="max-h-[300px] min-h-[140px] overflow-y-auto px-4 py-3 space-y-3 text-sm"
          >
            {messages.length === 0 ? (
              <div className="space-y-2.5 py-2">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Speak or ask anything about your Linux machine, folders, apps, notes, or commands.
                </p>
                <div className="flex flex-col gap-1.5">
                  {[
                    'Summarize the apps I have built here',
                    'Find all TypeScript files and describe them',
                    'Check disk space and save a system report',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => handleSubmit(prompt)}
                      className="text-left text-xs text-slate-300 hover:text-white px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] transition-colors truncate"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col gap-1 ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[90%] rounded-xl px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'bg-slate-200 text-slate-950 font-medium'
                        : msg.isError
                          ? 'bg-red-500/15 text-red-200 border border-red-500/30'
                          : 'bg-white/[0.05] text-slate-200 border border-white/[0.07]'
                    }`}
                  >
                    {msg.text}
                  </div>
                  {msg.toolTrace && msg.toolTrace.length > 0 && (
                    <div className="text-[11px] text-slate-400 px-1">
                      {msg.toolTrace.map((t) => t.summary).join(' · ')}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {voiceError && (
            <div className="px-4 py-1.5 text-xs text-amber-300 bg-amber-500/10 border-t border-amber-500/20">
              {voiceError}
            </div>
          )}

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
            className="flex items-center gap-2 px-3 py-2.5 border-t border-white/[0.07] bg-[#0E1117]"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                orbStatus === 'listening' ? 'Listening… click orb to send' : 'Ask Kestrel or run a task…'
              }
              disabled={isProcessing}
              className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none px-1.5"
            />
            <button
              type="button"
              onClick={toggleVoiceCapture}
              title={orbStatus === 'listening' ? 'Stop recording' : 'Voice command'}
              aria-label={orbStatus === 'listening' ? 'Stop recording' : 'Voice command'}
              className={`p-2 rounded-lg transition-colors ${
                orbStatus === 'listening'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:bg-white/10'
              }`}
            >
              {orbStatus === 'listening' ? (
                <Square className="w-4 h-4 fill-current" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>
            <button
              type="submit"
              disabled={!input.trim() || isProcessing}
              aria-label="Send message"
              className="p-2 rounded-lg bg-slate-100 text-slate-950 hover:bg-white disabled:opacity-35 disabled:pointer-events-none transition-colors"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Corner Voice Circle + Hide/Wake Controls */}
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => onToggleAwake(false)}
          title="Hide Kestrel to corner (Esc)"
          aria-label="Hide Kestrel to corner"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#12151C]/90 border border-white/10 text-xs text-slate-300 hover:text-white hover:border-white/25 transition-colors backdrop-blur-md"
        >
          <EyeOff className="w-3.5 h-3.5" />
          <span>Hide</span>
        </button>

        {!drawerOpen && (
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#12151C]/90 border border-white/10 text-xs text-slate-300 hover:text-white hover:border-white/25 transition-colors backdrop-blur-md"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Open</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (!drawerOpen) setDrawerOpen(true);
            toggleVoiceCapture();
          }}
          title={
            orbStatus === 'listening'
              ? 'Stop listening and send'
              : orbStatus === 'speaking'
                ? 'Stop speaking'
                : 'Click to speak'
          }
          aria-label="Voice Circle Control"
          className="relative flex items-center justify-center rounded-full bg-[#0E1117]/90 p-1 border border-white/15 shadow-2xl transition-transform duration-200 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <canvas
            ref={canvasRef}
            className="h-[76px] w-[76px] block"
            aria-hidden="true"
          />
          <span className="sr-only">
            {orbStatus === 'listening' ? 'Stop voice capture' : 'Start voice capture'}
          </span>
          {orbStatus === 'listening' && (
            <span className="absolute -top-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-sky-400 text-slate-950 shadow">
              <MicOff className="w-3 h-3" />
            </span>
          )}
        </button>
      </div>
    </div>
  );
};
