import { useCallback, useEffect, useRef, useState } from 'react';
import { Captions, Mic, MicOff, Volume2, VolumeX, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { voiceOverlayVariants } from '../lib/motionConfig';
import {
  detectSpeechLocale,
  splitSpeechSentences,
  type VoiceLocale,
} from '../lib/voiceUtils';

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

type VoicePhase = 'listening' | 'thinking' | 'speaking' | 'muted';

interface VoiceChatOverlayProps {
  open: boolean;
  modelName: string;
  siteName: string;
  isStreaming: boolean;
  streamingText: string;
  latestReply: { id: number; text: string } | null;
  onSendVoicePrompt: (spokenText: string) => void;
  onStopStreaming: () => void;
  onClose: () => void;
}

export function VoiceChatOverlay({
  open,
  modelName,
  siteName,
  isStreaming,
  streamingText,
  latestReply,
  onSendVoicePrompt,
  onStopStreaming,
  onClose,
}: VoiceChatOverlayProps) {
  const [phase, setPhase] = useState<VoicePhase>('listening');
  const [micMuted, setMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [voiceLang, setVoiceLang] = useState<VoiceLocale>('en-US');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [lastReplyText, setLastReplyText] = useState('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);

  const openRef = useRef(open);
  const micMutedRef = useRef(micMuted);
  const speakerMutedRef = useRef(speakerMuted);
  const voiceLangRef = useRef<VoiceLocale>(voiceLang);
  const isStreamingRef = useRef(isStreaming);
  const phaseRef = useRef<VoicePhase>(phase);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const spokenReplyIdRef = useRef<number>(0);
  const pendingDraftRef = useRef('');
  const speechGenerationRef = useRef(0);

  // Real-time Web Audio microphone amplitude refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
  }, [speakerMuted]);

  useEffect(() => {
    voiceLangRef.current = voiceLang;
  }, [voiceLang]);

  useEffect(() => {
    isStreamingRef.current = isStreaming;
    if (open && isStreaming) {
      setPhase('thinking');
      phaseRef.current = 'thinking';
    }
  }, [isStreaming, open]);

  const clearTimers = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopMicAnalyser = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const startMicAnalyser = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return;
    }
    if (mediaStreamRef.current) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!openRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      mediaStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!openRef.current) return;
        if (phaseRef.current === 'listening' && !micMutedRef.current) {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = sum / data.length;
          const normalized = Math.min(1, Math.max(0, (avg - 8) / 68));
          setAudioLevel((prev) => prev * 0.6 + normalized * 0.4);
        } else {
          setAudioLevel((prev) => (prev > 0.01 ? prev * 0.82 : 0));
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // Fall back gracefully to animated pulse when mic stream cannot be opened
    }
  }, []);

  const stopRecognition = useCallback(() => {
    clearTimers();
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
  }, [clearTimers]);

  const stopSpeechOutput = useCallback(() => {
    speechGenerationRef.current += 1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const startListening = useCallback(() => {
    if (!openRef.current || micMutedRef.current || isStreamingRef.current) {
      return;
    }

    stopRecognition();
    stopSpeechOutput();
    pendingDraftRef.current = '';
    setPhase('listening');
    phaseRef.current = 'listening';

    const SpeechRec = getSpeechRecognitionCtor();
    if (!SpeechRec) {
      setStatusNotice('Live voice listening requires Chrome, Edge, or Safari.');
      return;
    }

    setStatusNotice(null);
    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = voiceLangRef.current;

    const commitSpokenPrompt = (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || !openRef.current || isStreamingRef.current) return;
      pendingDraftRef.current = '';
      stopRecognition();
      setLiveTranscript(trimmed);
      setPhase('thinking');
      phaseRef.current = 'thinking';
      onSendVoicePrompt(trimmed);
    };

    recognition.onresult = (event) => {
      if (!openRef.current || micMutedRef.current) return;
      let combined = '';
      let hasFinal = false;
      for (let i = 0; i < event.results.length; i += 1) {
        combined += event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          hasFinal = true;
        }
      }
      const trimmed = combined.trim();
      if (!trimmed) return;
      pendingDraftRef.current = trimmed;
      setLiveTranscript(trimmed);

      // Auto-detect natural speech pause and send automatically (hands-free like ChatGPT Voice)
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
      }
      silenceTimerRef.current = window.setTimeout(
        () => {
          if (pendingDraftRef.current.trim()) {
            commitSpokenPrompt(pendingDraftRef.current);
          }
        },
        hasFinal ? 1150 : 1800
      );
    };

    recognition.onerror = (ev) => {
      if (!openRef.current) return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        setStatusNotice('Microphone access denied. Allow mic permission in your browser to talk.');
        setMicMuted(true);
        micMutedRef.current = true;
        setPhase('muted');
        phaseRef.current = 'muted';
      } else if (ev.error === 'audio-capture') {
        setStatusNotice('No microphone detected on this device.');
      }
    };

    recognition.onend = () => {
      if (!openRef.current) return;
      const pending = pendingDraftRef.current.trim();
      if (pending && !isStreamingRef.current && !micMutedRef.current) {
        commitSpokenPrompt(pending);
        return;
      }
      // Keep listening continuously until user speaks, mutes, or ends voice mode
      if (
        !micMutedRef.current &&
        !isStreamingRef.current &&
        phaseRef.current === 'listening'
      ) {
        restartTimerRef.current = window.setTimeout(() => {
          if (
            openRef.current &&
            !micMutedRef.current &&
            !isStreamingRef.current &&
            phaseRef.current === 'listening'
          ) {
            startListening();
          }
        }, 280);
      }
    };

    try {
      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setStatusNotice('Tap the sphere or mic button to begin speaking.');
    }
  }, [onSendVoicePrompt, stopRecognition, stopSpeechOutput]);

  const speakReplyAndResumeListening = useCallback(
    (rawText: string) => {
      if (!openRef.current) return;
      setLastReplyText(rawText);

      const chunks = splitSpeechSentences(rawText, 210);
      if (
        speakerMutedRef.current ||
        chunks.length === 0 ||
        typeof window === 'undefined' ||
        !('speechSynthesis' in window)
      ) {
        // Resume listening automatically even if speaker is muted
        restartTimerRef.current = window.setTimeout(() => {
          if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
            startListening();
          }
        }, 450);
        return;
      }

      stopRecognition();
      stopSpeechOutput();
      const gen = speechGenerationRef.current;
      const targetLocale = detectSpeechLocale(rawText, voiceLangRef.current);
      const voices = window.speechSynthesis.getVoices();
      const matchedVoice =
        voices.find((v) => v.lang.toLowerCase() === targetLocale.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(targetLocale.slice(0, 2))) ||
        null;

      setPhase('speaking');
      phaseRef.current = 'speaking';

      const speakIndex = (idx: number) => {
        if (!openRef.current || speechGenerationRef.current !== gen) return;
        if (idx >= chunks.length) {
          // Automatically resume listening as soon as AI finishes answering!
          restartTimerRef.current = window.setTimeout(() => {
            if (openRef.current && !micMutedRef.current && !isStreamingRef.current) {
              startListening();
            } else if (openRef.current && micMutedRef.current) {
              setPhase('muted');
              phaseRef.current = 'muted';
            }
          }, 350);
          return;
        }

        const utterance = new SpeechSynthesisUtterance(chunks[idx]);
        utterance.lang = targetLocale;
        if (matchedVoice) utterance.voice = matchedVoice;
        utterance.rate = 1.03;
        utterance.onend = () => speakIndex(idx + 1);
        utterance.onerror = () => speakIndex(idx + 1);
        window.speechSynthesis.speak(utterance);
      };

      speakIndex(0);
    },
    [startListening, stopRecognition, stopSpeechOutput]
  );

  // Lifecycle when Voice Mode opens or closes
  useEffect(() => {
    if (!open) {
      stopRecognition();
      stopSpeechOutput();
      stopMicAnalyser();
      return;
    }

    setMicMuted(false);
    micMutedRef.current = false;
    setLiveTranscript('');
    setLastReplyText('');
    setStatusNotice(null);
    spokenReplyIdRef.current = latestReply?.id ?? 0;

    void startMicAnalyser();
    const initTimer = window.setTimeout(() => {
      if (openRef.current) {
        startListening();
      }
    }, 180);

    return () => {
      window.clearTimeout(initTimer);
      stopRecognition();
      stopSpeechOutput();
      stopMicAnalyser();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Speak new AI reply automatically when streaming finishes
  useEffect(() => {
    if (!open || !latestReply) return;
    if (latestReply.id === spokenReplyIdRef.current) return;
    spokenReplyIdRef.current = latestReply.id;
    if (latestReply.text.trim()) {
      speakReplyAndResumeListening(latestReply.text);
    } else if (!micMutedRef.current) {
      startListening();
    }
  }, [latestReply, open, speakReplyAndResumeListening, startListening]);

  // Restart listener when switching language inside active Voice Mode
  useEffect(() => {
    if (!open || micMuted || isStreaming || phase === 'speaking') return;
    startListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceLang]);

  // Escape key closes voice mode
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleEndVoice();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleToggleMic = () => {
    if (micMuted) {
      setMicMuted(false);
      micMutedRef.current = false;
      setStatusNotice(null);
      if (phase === 'speaking') {
        stopSpeechOutput();
      }
      if (isStreaming) {
        onStopStreaming();
      }
      startListening();
    } else {
      setMicMuted(true);
      micMutedRef.current = true;
      stopRecognition();
      if (phase === 'listening') {
        setPhase('muted');
        phaseRef.current = 'muted';
      }
    }
  };

  const handleOrbTap = () => {
    if (phase === 'speaking') {
      // Barge-in: interrupt AI immediately and listen to the user
      stopSpeechOutput();
      setMicMuted(false);
      micMutedRef.current = false;
      startListening();
    } else if (phase === 'thinking') {
      onStopStreaming();
      setMicMuted(false);
      micMutedRef.current = false;
      startListening();
    } else if (micMuted) {
      handleToggleMic();
    } else {
      // If user already spoke something and taps orb, force immediate send
      const pending = pendingDraftRef.current.trim();
      if (pending) {
        pendingDraftRef.current = '';
        stopRecognition();
        setPhase('thinking');
        phaseRef.current = 'thinking';
        onSendVoicePrompt(pending);
      } else {
        startListening();
      }
    }
  };

  const handleEndVoice = useCallback(() => {
    stopRecognition();
    stopSpeechOutput();
    stopMicAnalyser();
    if (isStreamingRef.current) {
      onStopStreaming();
    }
    onClose();
  }, [onClose, onStopStreaming, stopMicAnalyser, stopRecognition, stopSpeechOutput]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleEndVoice();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, handleEndVoice]);

  const orbScale =
    phase === 'listening'
      ? 1 + audioLevel * 0.16
      : phase === 'speaking'
        ? 1.06
        : phase === 'thinking'
          ? 0.96
          : 0.94;

  const phaseLabel =
    phase === 'listening'
      ? 'Listening...'
      : phase === 'thinking'
        ? 'Thinking...'
        : phase === 'speaking'
          ? 'Speaking... Tap orb to interrupt'
          : 'Microphone muted';

  const activeCaptionText =
    phase === 'thinking' && streamingText
      ? streamingText
      : phase === 'speaking' && lastReplyText
        ? lastReplyText
        : liveTranscript;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="voice-chat-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Live voice chat"
          variants={voiceOverlayVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          className="fixed inset-0 z-50 flex flex-col justify-between bg-white dark:bg-[#0D0D0F] text-[#0D0D0D] dark:text-white select-none"
        >
      {/* Minimal Top Bar */}
      <div className="w-full max-w-3xl mx-auto px-5 pt-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-semibold tracking-tight text-[#0D0D0D] dark:text-white truncate">
            {modelName || siteName}
          </span>
          <div className="inline-flex items-center rounded-full border border-[#E5E5E5] dark:border-[#2C2C30] bg-[#F7F7F8] dark:bg-[#19191C] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setVoiceLang('en-US')}
              className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                voiceLang === 'en-US'
                  ? 'bg-white dark:bg-[#2E2E33] text-[#0D0D0D] dark:text-white shadow-xs'
                  : 'text-[#6B6B6B] dark:text-[#9A9A9A]'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setVoiceLang('bn-BD')}
              className={`px-2.5 py-1 rounded-full font-medium transition-colors ${
                voiceLang === 'bn-BD'
                  ? 'bg-white dark:bg-[#2E2E33] text-[#0D0D0D] dark:text-white shadow-xs'
                  : 'text-[#6B6B6B] dark:text-[#9A9A9A]'
              }`}
            >
              বাংলা
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowCaptions((prev) => !prev)}
            aria-label={showCaptions ? 'Hide captions' : 'Show captions'}
            title={showCaptions ? 'Hide captions' : 'Show captions'}
            className={`w-10 h-10 rounded-full inline-flex items-center justify-center transition-colors ${
              showCaptions
                ? 'bg-[#F0F0F2] dark:bg-[#242428] text-[#0D0D0D] dark:text-white'
                : 'text-[#737373] dark:text-[#9A9A9A] hover:bg-[#F4F4F5] dark:hover:bg-[#1E1E22]'
            }`}
          >
            <Captions className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (!speakerMuted) stopSpeechOutput();
              setSpeakerMuted((prev) => !prev);
            }}
            aria-label={speakerMuted ? 'Unmute AI voice' : 'Mute AI voice'}
            title={speakerMuted ? 'Unmute AI voice' : 'Mute AI voice'}
            className={`w-10 h-10 rounded-full inline-flex items-center justify-center transition-colors ${
              speakerMuted
                ? 'bg-red-500/10 text-red-600 dark:text-red-400'
                : 'text-[#5C5C5C] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#1E1E22]'
            }`}
          >
            {speakerMuted ? (
              <VolumeX className="w-[18px] h-[18px]" />
            ) : (
              <Volume2 className="w-[18px] h-[18px]" />
            )}
          </button>
        </div>
      </div>

      {/* Center: Iconic ChatGPT-style Fluid Glowing Voice Orb */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
        <div className="relative flex items-center justify-center w-72 h-72 sm:w-80 sm:h-80">
          {/* Outer atmospheric ripple */}
          {(phase === 'listening' || phase === 'speaking') && (
            <span
              className="absolute rounded-full pointer-events-none transition-transform duration-150"
              style={{
                width: '264px',
                height: '264px',
                transform: `scale(${1 + audioLevel * 0.22})`,
                background:
                  phase === 'speaking'
                    ? 'radial-gradient(circle, rgba(56,189,248,0.22) 0%, rgba(59,130,246,0.06) 55%, transparent 74%)'
                    : 'radial-gradient(circle, rgba(96,165,250,0.22) 0%, rgba(14,165,233,0.05) 55%, transparent 74%)',
              }}
            />
          )}

          {/* Swirling ring when thinking */}
          {phase === 'thinking' && (
            <span
              className="absolute w-64 h-64 rounded-full border-2 border-transparent border-t-[#38BDF8] border-r-[#60A5FA]/60 animate-spin pointer-events-none"
              style={{ animationDuration: '1.6s' }}
            />
          )}

          {/* Main Interactive Liquid Cloud Orb */}
          <button
            type="button"
            onClick={handleOrbTap}
            aria-label={
              phase === 'speaking'
                ? 'Interrupt AI and speak'
                : phase === 'muted'
                  ? 'Unmute and start listening'
                  : 'Voice listener orb'
            }
            className={`relative w-52 h-52 sm:w-56 sm:h-56 rounded-full cursor-pointer focus:outline-none transition-transform duration-150 ${
              phase === 'speaking' ? 'animate-pulse' : ''
            }`}
            style={{
              transform: `scale(${orbScale})`,
              background:
                phase === 'muted'
                  ? 'radial-gradient(circle at 35% 30%, #F1F5F9 0%, #CBD5E1 48%, #94A3B8 100%)'
                  : 'radial-gradient(circle at 32% 28%, #FFFFFF 0%, #E0F2FE 26%, #7DD3FC 55%, #3B82F6 82%, #1D4ED8 100%)',
              boxShadow:
                phase === 'muted'
                  ? '0 24px 60px rgba(100,116,139,0.22), inset 0 -16px 32px rgba(15,23,42,0.12)'
                  : '0 28px 72px rgba(59,130,246,0.34), inset 0 14px 28px rgba(255,255,255,0.65), inset 0 -18px 36px rgba(29,78,216,0.35)',
            }}
          >
            {/* Soft inner cloud highlight */}
            <span
              className="absolute inset-4 rounded-full pointer-events-none opacity-75"
              style={{
                background:
                  phase === 'muted'
                    ? 'radial-gradient(circle at 65% 65%, rgba(255,255,255,0.4) 0%, transparent 65%)'
                    : 'radial-gradient(circle at 68% 66%, rgba(255,255,255,0.75) 0%, rgba(186,230,253,0.25) 45%, transparent 70%)',
              }}
            />
          </button>
        </div>

        {/* Crisp Live Status & Subtle Captions */}
        <p className="mt-4 text-sm font-medium tracking-wide text-[#5C5C5C] dark:text-[#A1A1AA]">
          {phaseLabel}
        </p>

        {showCaptions && activeCaptionText && (
          <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-[#1F1F1F] dark:text-[#E5E5E5] line-clamp-3">
            {activeCaptionText}
          </p>
        )}

        {statusNotice && (
          <p className="mt-3 max-w-md text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 rounded-full px-4 py-1.5">
            {statusNotice}
          </p>
        )}
      </div>

      {/* Exact ChatGPT-style Bottom 2-Button Voice Controls Dock */}
      <div className="w-full pb-10 pt-4 flex items-center justify-center gap-6">
        <button
          type="button"
          onClick={handleToggleMic}
          aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          title={micMuted ? 'Unmute microphone' : 'Mute microphone'}
          className={`w-14 h-14 rounded-full inline-flex items-center justify-center transition-all shadow-sm ${
            micMuted
              ? 'bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25'
              : 'bg-[#F0F0F2] dark:bg-[#222226] text-[#0D0D0D] dark:text-white hover:bg-[#E4E4E7] dark:hover:bg-[#2E2E34]'
          }`}
        >
          {micMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
        </button>

        <button
          type="button"
          onClick={handleEndVoice}
          aria-label="End voice chat"
          title="End voice chat"
          className="w-14 h-14 rounded-full inline-flex items-center justify-center bg-[#EF4444] hover:bg-[#DC2626] active:scale-95 text-white transition-all duration-150 shadow-md"
        >
          <X className="w-6 h-6 stroke-[2.2]" />
        </button>
      </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
