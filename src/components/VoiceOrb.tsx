import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  EyeOff,
  Mic,
  MicOff,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ChatMessage, ToolTraceEntry } from '../types';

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

/**
 * Clean text from markdown so speech sounds natural and executive
 */
function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, 'I have executed the command and displayed the terminal output on screen.')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_#>-]/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 360);
}

/**
 * Select the highest quality natural human voice
 */
function getBestExecutiveVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  const preferred = [
    'Google UK English Female',
    'Google US English',
    'Samantha',
    'Victoria',
    'Serena',
    'Karen',
    'Moira',
    'en-GB',
    'en-US',
  ];

  for (const name of preferred) {
    const found = voices.find(
      (v) =>
        v.name.toLowerCase().includes(name.toLowerCase()) ||
        v.lang.toLowerCase().includes(name.toLowerCase())
    );
    if (found) return found;
  }
  return voices.find((v) => v.lang.startsWith('en')) || voices[0] || null;
}

/**
 * Minimalist ChatGPT-style command execution result card
 */
const CommandResultCard: React.FC<{ trace: ToolTraceEntry }> = ({ trace }) => {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const command = (trace.args?.command as string) || '';
  const resultObj = trace.result as Record<string, unknown> | undefined;
  const stdout = (resultObj?.stdout as string) || '';
  const stderr = (resultObj?.stderr as string) || '';
  const exitCode = typeof resultObj?.exitCode === 'number' ? resultObj.exitCode : trace.ok ? 0 : 1;

  const handleCopy = () => {
    const textToCopy = stdout || stderr || command;
    navigator.clipboard?.writeText(textToCopy);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  if (trace.tool === 'run_linux_command') {
    return (
      <div className="w-full mt-2 rounded-xl border border-zinc-800 bg-zinc-950/80 overflow-hidden text-xs font-mono">
        <div className="flex items-center justify-between px-3 py-2 bg-zinc-900/60 border-b border-zinc-800/80">
          <div className="flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-zinc-400" />
            <span className="font-medium text-zinc-300 truncate max-w-[200px]">$ {command}</span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                exitCode === 0
                  ? 'bg-zinc-800 text-zinc-300'
                  : 'bg-red-950 text-red-300 border border-red-800/50'
              }`}
            >
              Exit {exitCode}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleCopy}
              className="p-1 text-zinc-400 hover:text-white rounded transition-colors"
              title="Copy output"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-zinc-200" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setExpanded(!expanded)}
              className="p-1 text-zinc-400 hover:text-white rounded transition-colors"
              title={expanded ? 'Collapse' : 'Expand'}
            >
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {expanded && (
          <div className="p-3 max-h-48 overflow-y-auto bg-black text-zinc-300 text-[11px] leading-relaxed whitespace-pre-wrap select-text">
            {stdout && <div>{stdout}</div>}
            {stderr && <div className="text-zinc-400 mt-1">{stderr}</div>}
            {!stdout && !stderr && <div className="text-zinc-600 italic">(Executed with no output)</div>}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full mt-1.5 rounded-lg border border-zinc-800/80 bg-zinc-900/50 px-3 py-1.5 text-xs text-zinc-300 flex items-center justify-between">
      <span className="text-zinc-300 truncate">{trace.summary}</span>
      <span className="text-[10px] font-mono text-zinc-500 shrink-0 ml-2">{trace.tool}</span>
    </div>
  );
};

export const VoiceOrb: React.FC<VoiceOrbProps> = ({
  isAwake,
  onToggleAwake,
  autoSpeak,
  onToggleAutoSpeak,
  messages,
  isProcessing,
  onSendMessage,
  onClearMessages,
}) => {
  const [input, setInput] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [orbStatus, setOrbStatus] = useState<OrbStatus>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);

  // Live spoken text highlighting & disappearing
  const [liveSpokenWords, setLiveSpokenWords] = useState<string[]>([]);
  const [currentWordIndex, setCurrentWordIndex] = useState(-1);
  const [spokenTextVisible, setSpokenTextVisible] = useState(false);
  const [userSpeechPreview, setUserSpeechPreview] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafLevelRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const fadeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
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
  }, [messages, showHistory]);

  // Keyboard shortcut Space to toggle talk when awake
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.code === 'Space' && isAwake) {
        e.preventDefault();
        toggleVoiceCapture();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAwake, orbStatus]);

  // Clean, Minimalist Organic ChatGPT Voice Sphere Animation (No Neon)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationId = 0;
    let phase = 0;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const size = 140; // Centerpiece size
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
      const baseRadius = 42;

      const speed =
        orbStatus === 'thinking'
          ? 0.04
          : orbStatus === 'listening'
            ? 0.035 + lvl * 0.05
            : orbStatus === 'speaking'
              ? 0.04
              : 0.015;
      phase += speed;

      const amplitude =
        orbStatus === 'listening'
          ? 3.0 + lvl * 9.0
          : orbStatus === 'speaking'
            ? 3.8 + Math.abs(Math.sin(phase * 1.6)) * 4.0
            : orbStatus === 'thinking'
              ? 2.5
              : 0.8;

      // Subtle monochromatic diffused glow (pure zinc/white - NO NEON)
      const haloRadius = baseRadius + 14 + amplitude * 0.6;
      const haloGrad = ctx.createRadialGradient(cx, cy, baseRadius * 0.4, cx, cy, haloRadius);
      haloGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
      haloGrad.addColorStop(0.5, 'rgba(244, 244, 245, 0.03)');
      haloGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');

      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloRadius, 0, Math.PI * 2);
      ctx.fill();

      // Fluid deformed organic circle path (ChatGPT voice mode harmonics)
      const points = 72;
      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const angle = (i / points) * Math.PI * 2;
        const wave1 = Math.sin(angle * 3 + phase) * amplitude * 0.55;
        const wave2 = Math.cos(angle * 5 - phase * 1.2) * amplitude * 0.35;
        const wave3 = Math.sin(angle * 2 + phase * 0.7) * amplitude * 0.2;
        const r = baseRadius + wave1 + wave2 + wave3;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();

      // Monochrome Titanium / Charcoal / Off-White gradient
      const sphereGrad = ctx.createRadialGradient(
        cx - baseRadius * 0.28,
        cy - baseRadius * 0.32,
        baseRadius * 0.1,
        cx,
        cy,
        baseRadius + amplitude
      );

      if (orbStatus === 'listening') {
        sphereGrad.addColorStop(0, '#FFFFFF');
        sphereGrad.addColorStop(0.5, '#E4E4E7');
        sphereGrad.addColorStop(1, '#71717A');
      } else if (orbStatus === 'thinking') {
        sphereGrad.addColorStop(0, '#F4F4F5');
        sphereGrad.addColorStop(0.55, '#A1A1AA');
        sphereGrad.addColorStop(1, '#52525B');
      } else if (orbStatus === 'speaking') {
        sphereGrad.addColorStop(0, '#FFFFFF');
        sphereGrad.addColorStop(0.5, '#D4D4D8');
        sphereGrad.addColorStop(1, '#3F3F46');
      } else {
        sphereGrad.addColorStop(0, '#E4E4E7');
        sphereGrad.addColorStop(0.65, '#71717A');
        sphereGrad.addColorStop(1, '#27272A');
      }

      ctx.fillStyle = sphereGrad;
      ctx.fill();

      // Subtle edge sheen
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.restore();
      animationId = requestAnimationFrame(render);
    };

    animationId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animationId);
  }, [orbStatus]);

  const stopAudioCleanup = () => {
    if (rafLevelRef.current) {
      cancelAnimationFrame(rafLevelRef.current);
      rafLevelRef.current = null;
    }
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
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
      if (fadeTimeoutRef.current) {
        clearTimeout(fadeTimeoutRef.current);
      }
    };
  }, []);

  /**
   * Speak response and highlight word-by-word with smooth fade-out
   */
  const speakText = async (text: string) => {
    if (!autoSpeak || !text.trim()) return;

    if (fadeTimeoutRef.current) {
      clearTimeout(fadeTimeoutRef.current);
      fadeTimeoutRef.current = null;
    }

    const clean = cleanTextForSpeech(text);
    if (!clean) return;

    const words = clean.split(/\s+/).filter(Boolean);
    setLiveSpokenWords(words);
    setCurrentWordIndex(0);
    setSpokenTextVisible(true);
    setOrbStatus('speaking');

    const finishSpeech = () => {
      setOrbStatus('idle');
      fadeTimeoutRef.current = setTimeout(() => {
        setSpokenTextVisible(false);
        setTimeout(() => {
          setLiveSpokenWords([]);
          setCurrentWordIndex(-1);
        }, 700);
      }, 1400);
    };

    // --- Try edge-TTS (server-synthesized natural voice) first ---
    try {
      const ttsRes = await fetch('/api/assistant/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean }),
      });
      if (ttsRes.ok) {
        const ttsData = await ttsRes.json();
        if (ttsData.audioBase64 && ttsData.mimeType === 'audio/mpeg') {
          if (audioPlayerRef.current) {
            audioPlayerRef.current.pause();
          }
          const audio = new Audio(`data:audio/mpeg;base64,${ttsData.audioBase64}`);
          audioPlayerRef.current = audio;

          // Tick word highlight roughly in sync with speech timing (~150ms/word avg)
          const msPerWord = Math.max(120, Math.min(240, (clean.length / words.length) * 55));
          let wordIdx = 0;
          const wordTicker = setInterval(() => {
            wordIdx++;
            if (wordIdx < words.length) {
              setCurrentWordIndex(wordIdx);
            } else {
              clearInterval(wordTicker);
            }
          }, msPerWord);

          audio.onended = () => {
            clearInterval(wordTicker);
            finishSpeech();
          };
          audio.onerror = () => {
            clearInterval(wordTicker);
            // Fallback to browser TTS on audio error
            fallbackSpeechSynthesis(clean, words, finishSpeech);
          };
          await audio.play();
          return; // Edge-TTS succeeded — done
        }
      }
    } catch {
      // Network error — fall through to browser TTS
    }

    // --- Fallback: browser speechSynthesis ---
    fallbackSpeechSynthesis(clean, words, finishSpeech);
  };

  /**
   * Browser-native speech synthesis with word-boundary highlighting (fallback)
   */
  const fallbackSpeechSynthesis = (
    clean: string,
    words: string[],
    onDone: () => void
  ) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setOrbStatus('idle');
      setSpokenTextVisible(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    const voice = getBestExecutiveVoice();
    if (voice) utterance.voice = voice;
    utterance.rate = 0.96;
    utterance.pitch = 1.0;

    utterance.onboundary = (e) => {
      if (e.name === 'word') {
        let charSum = 0;
        for (let i = 0; i < words.length; i++) {
          if (charSum + words[i].length >= e.charIndex) {
            setCurrentWordIndex(i);
            break;
          }
          charSum += words[i].length + 1;
        }
      }
    };
    utterance.onend = onDone;
    utterance.onerror = () => {
      setOrbStatus('idle');
      setSpokenTextVisible(false);
    };
    window.speechSynthesis.speak(utterance);
  };

  const handleStopSpeaking = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current = null;
    }
    setOrbStatus('idle');
    setSpokenTextVisible(false);
  };

  const handleSubmit = async (textToSend?: string) => {
    const trimmed = (textToSend ?? input).trim();
    if (!trimmed || isProcessing) return;
    if (!textToSend) setInput('');
    setUserSpeechPreview('');
    setVoiceError(null);

    const reply = await onSendMessage(trimmed);
    if (reply && autoSpeak) {
      await speakText(reply);
    }
  };

  /**
   * Voice capture with Voice Activity Detection (silence auto-send)
   * Avoids chunked_data_pipe_upload_data_stream errors completely
   */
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
      setVoiceError('Microphone not supported in this environment.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      // Audio level meter + Voice Activity Detection (silence auto-stop)
      let hadVoice = false;
      const updateLevel = () => {
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
        const avg = sum / dataArray.length / 255;
        const currentLvl = Math.min(1, avg * 2.8);
        setAudioLevel(currentLvl);

        // If user spoke above threshold
        if (currentLvl > 0.06) {
          hadVoice = true;
          if (silenceTimerRef.current) {
            clearTimeout(silenceTimerRef.current);
            silenceTimerRef.current = null;
          }
        } else if (hadVoice && !silenceTimerRef.current) {
          // 1.3s of silence after speaking automatically finishes recording!
          silenceTimerRef.current = setTimeout(() => {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
              mediaRecorderRef.current.stop();
            }
          }, 1300);
        }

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
            throw new Error(data.error || 'Transcription failed');
          }

          if (data.text?.trim()) {
            setUserSpeechPreview(data.text.trim());
            await handleSubmit(data.text.trim());
          } else {
            setOrbStatus('idle');
          }
        } catch (err: unknown) {
          setVoiceError(err instanceof Error ? err.message : 'Transcription failed');
          setOrbStatus('idle');
        }
      };

      recorder.start();
      setOrbStatus('listening');
    } catch {
      stopAudioCleanup();
      setVoiceError('Microphone permission required.');
      setOrbStatus('idle');
    }
  };

  // Sleeping state in corner
  if (!isAwake) {
    return (
      <div className="fixed bottom-6 right-6 z-50">
        <button
          type="button"
          onClick={() => onToggleAwake(true)}
          title="Wake Serra (Alt+S)"
          className="group flex items-center gap-2.5 rounded-full bg-zinc-900/90 px-3 py-2 border border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-700 shadow-xl backdrop-blur-xl transition-all hover:scale-105"
        >
          <span className="w-2.5 h-2.5 rounded-full bg-zinc-400 group-hover:bg-white transition-colors" />
          <span className="text-xs font-medium tracking-wide">Wake Serra</span>
          <span className="text-[10px] font-mono text-zinc-500">Alt+S</span>
        </button>
      </div>
    );
  }

  // The Whole Right Side - ChatGPT Style Minimalist Voice Interface
  return (
    <div
      className="fixed top-0 right-0 h-screen w-[420px] max-w-full z-50 flex flex-col justify-between bg-[#0e0e10]/95 backdrop-blur-2xl border-l border-zinc-800/80 shadow-2xl select-none"
      role="dialog"
      aria-label="Serra Executive Voice Assistant"
    >
      {/* Minimalist Top Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800/60">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold tracking-widest uppercase text-zinc-300">
            Serra
          </span>
          <span className="text-[10px] font-mono text-zinc-500">· Voice</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleAutoSpeak}
            title={autoSpeak ? 'Voice output is active' : 'Voice output is muted'}
            className={`p-2 rounded-lg transition-colors ${
              autoSpeak ? 'text-zinc-200 bg-zinc-800/80' : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {autoSpeak ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setShowHistory(!showHistory)}
            title={showHistory ? 'Show voice view' : 'Show message history'}
            className={`px-2.5 py-1 text-xs rounded-lg transition-colors ${
              showHistory
                ? 'bg-zinc-800 text-white'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
            }`}
          >
            {showHistory ? 'Voice' : 'Logs'}
          </button>

          <button
            type="button"
            onClick={() => onToggleAwake(false)}
            title="Minimize (Esc)"
            className="p-2 text-zinc-400 hover:text-white rounded-lg transition-colors ml-1"
          >
            <EyeOff className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Center Stage: ChatGPT Voice Orb or History Stream */}
      {!showHistory ? (
        <div className="flex-1 flex flex-col items-center justify-center relative px-6 py-4 overflow-hidden">
          {/* Centered Voice Circle */}
          <div className="relative flex items-center justify-center my-auto">
            <button
              type="button"
              onClick={toggleVoiceCapture}
              className="relative rounded-full focus:outline-none transition-transform hover:scale-102 active:scale-98"
              title={
                orbStatus === 'listening'
                  ? 'Listening... tap to send'
                  : orbStatus === 'speaking'
                    ? 'Speaking... tap to stop'
                    : 'Tap to speak (or press Space)'
              }
            >
              <canvas
                ref={canvasRef}
                className="w-[140px] h-[140px] block cursor-pointer"
                aria-hidden="true"
              />
              {orbStatus === 'listening' && (
                <span className="absolute -top-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-zinc-100 text-zinc-950 shadow-md">
                  <Mic className="w-3.5 h-3.5" />
                </span>
              )}
            </button>
          </div>

          {/* Subtitle / Spoken Text: Words Highlighted and Disappearing */}
          <div className="w-full min-h-[90px] flex items-center justify-center text-center px-4 my-2">
            {spokenTextVisible && liveSpokenWords.length > 0 ? (
              <p
                className={`text-sm sm:text-base leading-relaxed tracking-normal max-w-sm transition-opacity duration-700 ease-out ${
                  spokenTextVisible ? 'opacity-100' : 'opacity-0'
                }`}
              >
                {liveSpokenWords.map((word, idx) => (
                  <span
                    key={`${word}-${idx}`}
                    className={`inline-block mr-1 transition-all duration-150 ${
                      idx === currentWordIndex
                        ? 'text-white font-semibold scale-105'
                        : idx < currentWordIndex
                          ? 'text-zinc-300'
                          : 'text-zinc-600'
                    }`}
                  >
                    {word}
                  </span>
                ))}
              </p>
            ) : userSpeechPreview ? (
              <p className="text-sm text-zinc-400 italic max-w-sm">&ldquo;{userSpeechPreview}&rdquo;</p>
            ) : (
              <p className="text-xs font-mono text-zinc-500 uppercase tracking-widest">
                {orbStatus === 'listening'
                  ? 'Listening...'
                  : orbStatus === 'thinking'
                    ? 'Processing...'
                    : orbStatus === 'speaking'
                      ? 'Speaking...'
                      : 'Tap orb or press Space'}
              </p>
            )}
          </div>

          {/* Most Recent Command Result Card if available */}
          {messages.length > 0 && messages[messages.length - 1].toolTrace && (
            <div className="w-full max-w-sm mb-2">
              {messages[messages.length - 1].toolTrace!.map((trace, i) => (
                <CommandResultCard key={`last-${trace.tool}-${i}`} trace={trace} />
              ))}
            </div>
          )}

          {voiceError && (
            <div className="w-full py-1.5 px-3 rounded-lg text-xs text-zinc-400 bg-zinc-900 border border-zinc-800 text-center">
              {voiceError}
            </div>
          )}
        </div>
      ) : (
        /* Conversation / Logs Drawer */
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-6 py-4 space-y-4 text-xs select-text"
        >
          {messages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center text-zinc-500">
              No conversations yet. Speak or type below.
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
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2 leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-zinc-800 text-zinc-100 font-medium'
                      : msg.isError
                        ? 'bg-red-950/60 text-red-200 border border-red-800/40'
                        : 'bg-zinc-900/80 text-zinc-300 border border-zinc-800'
                  }`}
                >
                  {msg.text}
                </div>

                {msg.toolTrace && msg.toolTrace.length > 0 && (
                  <div className="w-full max-w-[95%]">
                    {msg.toolTrace.map((trace, i) => (
                      <CommandResultCard key={`${trace.tool}-${i}`} trace={trace} />
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Minimalist Bottom Input Area */}
      <div className="px-6 py-4 border-t border-zinc-800/60 bg-[#0e0e10]">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit();
          }}
          className="flex items-center gap-2 bg-zinc-900/90 border border-zinc-800 rounded-full px-4 py-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              orbStatus === 'listening' ? 'Listening... type or press Enter' : 'Ask Serra or type command...'
            }
            disabled={isProcessing}
            className="flex-1 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />

          <button
            type="button"
            onClick={toggleVoiceCapture}
            title={orbStatus === 'listening' ? 'Stop recording' : 'Voice capture'}
            className={`p-1.5 rounded-full transition-colors ${
              orbStatus === 'listening'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            {orbStatus === 'listening' ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Mic className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="submit"
            disabled={!input.trim() || isProcessing}
            aria-label="Send"
            className="p-1.5 rounded-full bg-zinc-200 text-zinc-950 hover:bg-white disabled:opacity-30 disabled:pointer-events-none transition-colors"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="flex items-center justify-between pt-2 px-1 text-[10px] text-zinc-500 font-mono">
          <span>Space or Alt+S to talk</span>
          <span>Serra v2.0</span>
        </div>
      </div>
    </div>
  );
};
