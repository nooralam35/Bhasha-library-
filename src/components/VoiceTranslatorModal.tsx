import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  AudioLines,
  Check,
  Copy,
  Download,
  ExternalLink,
  Languages,
  Loader2,
  Mic,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { findWorldLanguage, isIndianLanguageCode } from '../data/languages';
import { downloadChapterAudioMp3 } from '../services/audioDownloader';
import {
  resolveSpeechLang,
  speakPhraseOnce,
  stopPhraseAudio,
  unlockAudioPlayback,
} from '../services/audiobookEngine';
import {
  acquireMicrophoneStream,
  describeMicrophoneAccessError,
  isMobileSpeechDevice,
  pauseMicrophoneStream,
  releaseMicrophoneStream,
  subscribeMicrophonePermission,
  warmUpMicrophoneIfGranted,
  type MicPermissionState,
} from '../services/microphonePipeline';
import { resolveVoiceProfileBinding } from '../services/customizationStore';
import { loadSessionPrefs, saveSessionPrefs } from '../services/sessionStateStore';
import { translateParagraphsAligned } from '../services/translator';
import type {
  LanguageOption,
  StudioTone,
  StudioVoiceCategory,
  TranslationMode,
  VoiceMode,
  VoicePersona,
} from '../types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface VoiceTranslatorModalProps {
  open: boolean;
  languages: LanguageOption[];
  defaultTargetLang: string;
  voiceMode: VoiceMode;
  rate: number;
  pitch?: number;
  volume?: number;
  persona?: VoicePersona;
  studioCategory?: StudioVoiceCategory;
  studioTone?: StudioTone;
  autoTone?: boolean;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  simpleOutput?: boolean;
  onToggleSimpleOutput?: () => void;
  onChangeTranslationMode?: (mode: TranslationMode) => void;
  onClose: () => void;
  onChangeVoiceMode: (mode: VoiceMode) => void;
}

interface HistoryEntry {
  id: string;
  sourceText: string;
  translatedText: string;
  sourceLang: string;
  targetLang: string;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Unable to read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

function pickSupportedRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  return candidates.find((type) => {
    try {
      return MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  });
}

function inferLangFromTextScript(text: string): string {
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0600-\u06FF]/.test(text)) return /[\u0679\u0688\u0691\u06BA\u06BE\u06C1\u06D2]/.test(text) ? 'ur' : 'ar';
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te';
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu';
  if (/[\u0A00-\u0A7F]/.test(text)) return 'pa';
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml';
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh-CN';
  if (/[\u3040-\u30FF]/.test(text)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';
  if (/[\u0400-\u04FF]/.test(text)) return 'ru';
  return 'en';
}

export const VoiceTranslatorModal: React.FC<VoiceTranslatorModalProps> = ({
  open,
  languages,
  defaultTargetLang,
  voiceMode,
  rate,
  pitch,
  volume,
  persona,
  studioCategory,
  studioTone,
  autoTone = true,
  translationMode,
  keepTechTerms,
  simpleOutput = false,
  onToggleSimpleOutput,
  onChangeTranslationMode,
  onClose,
  onChangeVoiceMode,
}) => {
  const [sourceLang, setSourceLang] = useState<string>(
    () => loadSessionPrefs().voiceTranslatorSourceLang
  );
  const [targetLang, setTargetLang] = useState<string>(
    () => loadSessionPrefs().voiceTranslatorTargetLang || defaultTargetLang || 'hi'
  );
  const [langScope, setLangScope] = useState<'all' | 'indian'>(
    () => loadSessionPrefs().voiceTranslatorLangScope
  );
  const [localSimple, setLocalSimple] = useState<boolean>(simpleOutput);
  const [autoAiMode, setAutoAiMode] = useState<boolean>(
    () => loadSessionPrefs().voiceTranslatorAutoAi
  );
  const [sourceText, setSourceText] = useState<string>('');
  const [translatedText, setTranslatedText] = useState<string>('');
  const [aiGeneratedText, setAiGeneratedText] = useState<string>('');
  const [isOutputManuallyEdited, setIsOutputManuallyEdited] = useState<boolean>(false);
  const [listening, setListening] = useState<boolean>(false);
  const [listenMode, setListenMode] = useState<'speech' | 'recorder' | null>(null);
  const [listenSeconds, setListenSeconds] = useState<number>(0);
  const [transcribing, setTranscribing] = useState<boolean>(false);
  const [translating, setTranslating] = useState<boolean>(false);
  const [speaking, setSpeaking] = useState<boolean>(false);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(
    () => loadSessionPrefs().voiceTranslatorAutoSpeak
  );
  const [downloadingMp3, setDownloadingMp3] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [micPermissionBlocked, setMicPermissionBlocked] = useState<boolean>(false);
  const [micCanOpenTopTab, setMicCanOpenTopTab] = useState<boolean>(false);
  const [micPermState, setMicPermState] = useState<MicPermissionState>('prompt');
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const latestVoiceTextRef = useRef<string>('');
  const manualStopRef = useRef<boolean>(false);
  const translateAbortRef = useRef<AbortController | null>(null);
  const lastExplicitRequestKeyRef = useRef<string>('');
  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const audioUploadRef = useRef<HTMLInputElement | null>(null);

  const effectiveSimple = onToggleSimpleOutput ? simpleOutput : localSimple;

  useEffect(() => {
    setLocalSimple(simpleOutput);
  }, [simpleOutput]);

  useEffect(() => {
    saveSessionPrefs({
      voiceTranslatorSourceLang: sourceLang,
      voiceTranslatorTargetLang: targetLang,
      voiceTranslatorLangScope: langScope,
      voiceTranslatorAutoAi: autoAiMode,
      voiceTranslatorAutoSpeak: autoSpeak,
    });
  }, [sourceLang, targetLang, langScope, autoAiMode, autoSpeak]);

  useEffect(() => {
    const persisted = loadSessionPrefs().voiceTranslatorTargetLang;
    if (!persisted && defaultTargetLang && open) {
      setTargetLang(defaultTargetLang);
    }
  }, [defaultTargetLang, open]);

  const scopedLanguages = useMemo(() => {
    if (langScope === 'all') return languages;
    return languages.filter((l) => Boolean(l.isIndian) || isIndianLanguageCode(l.code));
  }, [languages, langScope]);

  const selectLanguageList = (currentCode: string) => {
    if (scopedLanguages.some((l) => l.code === currentCode) || currentCode === 'auto') {
      return scopedLanguages;
    }
    const found = languages.find((l) => l.code === currentCode);
    return found ? [found, ...scopedLanguages] : scopedLanguages;
  };

  useEffect(() => {
    if (!open) return;
    const unsubscribe = subscribeMicrophonePermission((nextState) => {
      setMicPermState(nextState);
      if (nextState === 'granted') {
        setMicPermissionBlocked(false);
        setMicCanOpenTopTab(false);
      }
    });
    if (!isMobileSpeechDevice()) {
      warmUpMicrophoneIfGranted().catch(() => {});
    }
    return unsubscribe;
  }, [open]);

  useEffect(() => {
    if (!listening) {
      setListenSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setListenSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [listening]);

  const cleanupMediaCapture = (releaseHardware = true) => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current) {
      try {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      mediaRecorderRef.current = null;
    }
    if (releaseHardware) {
      releaseMicrophoneStream();
    } else {
      pauseMicrophoneStream();
    }
  };

  useEffect(() => {
    if (!open) {
      manualStopRef.current = true;
      cleanupMediaCapture(true);
      translateAbortRef.current?.abort();
      stopPhraseAudio();
      setListening(false);
      setListenMode(null);
      setTranscribing(false);
      setSpeaking(false);
      setMicPermissionBlocked(false);
      setMicCanOpenTopTab(false);
      setErrorMsg(null);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      manualStopRef.current = true;
      cleanupMediaCapture(true);
      translateAbortRef.current?.abort();
      stopPhraseAudio();
    };
  }, []);

  const targetMeta = useMemo(() => findWorldLanguage(targetLang), [targetLang]);
  const sourceMeta = useMemo(() => findWorldLanguage(sourceLang), [sourceLang]);

  const voiceBinding = useMemo(
    () => resolveVoiceProfileBinding(persona, studioCategory, studioTone),
    [persona, studioCategory, studioTone]
  );

  const speakTextInLang = async (textToSpeak: string, langCode: string) => {
    const clean = textToSpeak.trim();
    if (!clean) return;
    unlockAudioPlayback();
    setSpeaking(true);
    try {
      await speakPhraseOnce(clean, langCode, rate, voiceMode, {
        pitch: pitch ?? voiceBinding.pitch,
        volume: volume ?? voiceBinding.volume,
        persona,
        studioCategory: voiceBinding.category,
        studioTone: voiceBinding.tone,
        autoTone,
        onEnd: () => setSpeaking(false),
      });
    } catch {
      setSpeaking(false);
    }
  };

  const runTranslateAndSpeak = async (
    textOverride?: string,
    speakResult = true,
    recordHistory = true,
    modeOverride?: TranslationMode,
    srcOverride?: string,
    dstOverride?: string
  ) => {
    const raw = (textOverride ?? sourceText).trim();
    if (!raw) {
      setErrorMsg('Speak with Voice or type/paste text first to translate.');
      sourceTextareaRef.current?.focus();
      return;
    }

    const activeSrc = srcOverride ?? sourceLang;
    const activeDst = dstOverride ?? targetLang;
    const activeMode = modeOverride ?? translationMode;
    const requestKey = `${activeSrc}::${activeDst}::${activeMode}::${keepTechTerms}::${effectiveSimple}::${raw}`;
    if (recordHistory || speakResult) {
      lastExplicitRequestKeyRef.current = requestKey;
    }

    if (speakResult) {
      unlockAudioPlayback();
    }

    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;

    setTranslating(true);
    setErrorMsg(null);
    setMicPermissionBlocked(false);

    try {
      const paras = raw.split(/\n{2,}/);
      const outParas = await translateParagraphsAligned(
        paras,
        activeSrc,
        activeDst,
        () => {},
        controller.signal,
        { mode: activeMode, keepTechTerms, simple: effectiveSimple }
      );
      if (controller.signal.aborted) return;

      const joined = outParas.join('\n\n').trim();
      setAiGeneratedText(joined);
      setTranslatedText(joined);
      setIsOutputManuallyEdited(false);
      setTranslating(false);

      if (recordHistory && joined) {
        setHistory((prev) => {
          const top = prev[0];
          if (
            top &&
            top.sourceText === raw &&
            top.translatedText === joined &&
            top.targetLang === activeDst
          ) {
            return prev;
          }
          return [
            {
              id: `vt-${Date.now()}`,
              sourceText: raw,
              translatedText: joined,
              sourceLang: activeSrc,
              targetLang: activeDst,
            },
            ...prev.slice(0, 9),
          ];
        });
      }

      if (speakResult && joined) {
        await speakTextInLang(joined, activeDst);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setTranslating(false);
      setErrorMsg(err instanceof Error ? err.message : 'Translation failed. Please try again.');
    }
  };

  // Auto-translate cleanly on manual typing / target language changes when Auto AI mode is enabled
  useEffect(() => {
    if (!open || listening || transcribing || !autoAiMode) return;
    const trimmed = sourceText.trim();
    if (!trimmed) {
      setTranslatedText('');
      setAiGeneratedText('');
      setIsOutputManuallyEdited(false);
      return;
    }
    const requestKey = `${sourceLang}::${targetLang}::${translationMode}::${keepTechTerms}::${effectiveSimple}::${trimmed}`;
    if (lastExplicitRequestKeyRef.current === requestKey) {
      return;
    }

    const timer = window.setTimeout(() => {
      runTranslateAndSpeak(trimmed, false, false);
    }, 550);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceText, sourceLang, targetLang, translationMode, keepTechTerms, effectiveSimple, autoAiMode, open, listening, transcribing]);

  if (!open) return null;

  const transcribeRecordedBlob = async (blob: Blob) => {
    setTranscribing(true);
    setErrorMsg(null);
    setMicPermissionBlocked(false);
    try {
      const audioBase64 = await blobToBase64(blob);
      const res = await fetch('/api/transcribe-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType: blob.type || 'audio/webm',
          langHint: sourceLang,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        empty?: boolean;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(
          data.error ||
            'Could not transcribe recorded audio. Type or paste text below to translate & speak.'
        );
      }
      const text = (data.text || '').trim();
      if (!text) {
        setTranscribing(false);
        setErrorMsg(
          'No clear speech was detected in the recording. Hold closer to your mic and speak again, or type/paste text below.'
        );
        return;
      }
      setSourceText(text);
      setTranscribing(false);
      await runTranslateAndSpeak(text, autoSpeak, true);
    } catch (err) {
      setTranscribing(false);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Voice transcription unavailable. Type or paste text below and click Translate & Speak.'
      );
    }
  };

  const startMediaRecorderVoice = async (existingStream?: MediaStream | null) => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      setListening(false);
      setListenMode(null);
      setMicPermissionBlocked(false);
      setMicCanOpenTopTab(false);
      setErrorMsg(
        'Microphone recording is unavailable in this browser. Type/paste text or upload an audio clip.'
      );
      return;
    }

    try {
      const hasLiveTrack =
        existingStream &&
        existingStream.active &&
        existingStream.getAudioTracks().some((track) => track.readyState === 'live');
      const stream = hasLiveTrack ? existingStream : await acquireMicrophoneStream();
      stream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      setMicPermState('granted');

      recordedChunksRef.current = [];
      const preferredMime = pickSupportedRecorderMime();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const chunks = recordedChunksRef.current;
        const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
        mediaRecorderRef.current = null;
        // Keep persistent microphone stream muted/warm while modal remains open on desktop;
        // release hardware on mobile so SpeechRecognition or OS audio stays conflict-free.
        if (isMobileSpeechDevice()) {
          releaseMicrophoneStream();
        } else {
          pauseMicrophoneStream();
        }
        setListening(false);
        setListenMode(null);
        if (chunks.length > 0) {
          const audioBlob = new Blob(chunks, { type: mimeType });
          if (audioBlob.size >= 256) {
            transcribeRecordedBlob(audioBlob);
            return;
          }
        }
        setErrorMsg('No audio was captured. Speak a bit longer before tapping Stop, or type text below.');
      };

      setErrorMsg(null);
      setMicPermissionBlocked(false);
      setMicCanOpenTopTab(false);
      setListenMode('recorder');
      setListening(true);
      recorder.start(250);
    } catch (err) {
      setListening(false);
      setListenMode(null);
      const info = describeMicrophoneAccessError(err);
      setMicPermissionBlocked(info.isPermissionIssue);
      setMicCanOpenTopTab(info.canOpenTopTab);
      if (info.isPermissionIssue) setMicPermState('denied');
      setErrorMsg(info.message);
    }
  };

  const handleEnablePersistentMic = async () => {
    unlockAudioPlayback();
    setErrorMsg(null);
    try {
      await acquireMicrophoneStream();
      setMicPermState('granted');
      setMicPermissionBlocked(false);
      setMicCanOpenTopTab(false);
      if (isMobileSpeechDevice()) {
        releaseMicrophoneStream();
      } else {
        pauseMicrophoneStream();
      }
    } catch (err) {
      const info = describeMicrophoneAccessError(err);
      setMicPermissionBlocked(info.isPermissionIssue);
      setMicCanOpenTopTab(info.canOpenTopTab);
      if (info.isPermissionIssue) setMicPermState('denied');
      setErrorMsg(info.message);
    }
  };

  const startVoiceCapture = async () => {
    stopPhraseAudio();
    setSpeaking(false);
    setErrorMsg(null);
    setMicPermissionBlocked(false);
    setMicCanOpenTopTab(false);
    manualStopRef.current = false;
    latestVoiceTextRef.current = '';

    let micStream: MediaStream;
    try {
      // Acquire or reuse persistent microphone stream directly inside user click gesture
      micStream = await acquireMicrophoneStream();
      setMicPermState('granted');
    } catch (err) {
      setListening(false);
      setListenMode(null);
      const info = describeMicrophoneAccessError(err);
      setMicPermissionBlocked(info.isPermissionIssue);
      setMicCanOpenTopTab(info.canOpenTopTab);
      if (info.isPermissionIssue) setMicPermState('denied');
      setErrorMsg(info.message);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      await startMediaRecorderVoice(micStream);
      return;
    }

    // On mobile devices, release hardware track before starting Web SpeechRecognition to prevent audio-focus lock;
    // on desktop, keep persistent stream paused so permission remains active without re-prompting.
    if (isMobileSpeechDevice()) {
      releaseMicrophoneStream();
    } else {
      pauseMicrophoneStream();
    }

    try {
      const rec = new SpeechRec();
      const recLangCode =
        sourceLang === 'auto'
          ? navigator.language?.split('-')[0] || 'en'
          : sourceLang;
      rec.lang = resolveSpeechLang(recLangCode);
      rec.interimResults = true;
      rec.continuous = true;

      let switchedToFallback = false;

      rec.onresult = (event) => {
        let combined = '';
        for (let i = 0; i < event.results.length; i++) {
          combined += event.results[i][0].transcript + ' ';
        }
        const cleaned = combined.replace(/\s+/g, ' ').trim();
        if (cleaned) {
          latestVoiceTextRef.current = cleaned;
          setSourceText(cleaned);
        }
      };

      rec.onerror = (ev) => {
        const errCode = ev.error || '';
        // Since acquireMicrophoneStream() succeeded above, SpeechRecognition engine failures safely fall back to MediaRecorder.
        if (
          !switchedToFallback &&
          (errCode === 'service-not-allowed' ||
            errCode === 'network' ||
            errCode === 'not-allowed' ||
            errCode === 'audio-capture' ||
            errCode === 'language-not-supported')
        ) {
          switchedToFallback = true;
          try {
            rec.onresult = null;
            rec.onerror = null;
            rec.onend = null;
            rec.abort();
          } catch {
            // ignore
          }
          recognitionRef.current = null;
          startMediaRecorderVoice(isMobileSpeechDevice() ? null : micStream);
          return;
        }

        setListening(false);
        setListenMode(null);
        if (errCode && errCode !== 'aborted' && errCode !== 'no-speech') {
          setErrorMsg(`Voice capture notice (${errCode}). Tap Voice again or type text below.`);
        }
      };

      rec.onend = () => {
        if (switchedToFallback) return;
        recognitionRef.current = null;
        setListening(false);
        setListenMode(null);
        const captured = latestVoiceTextRef.current.trim();
        if (captured) {
          runTranslateAndSpeak(captured, autoSpeak, true);
        } else if (manualStopRef.current) {
          setErrorMsg('No speech was heard. Tap Voice to try again or upload an audio clip.');
        }
      };

      recognitionRef.current = rec;
      setListenMode('speech');
      setListening(true);
      rec.start();
    } catch {
      await startMediaRecorderVoice(isMobileSpeechDevice() ? null : micStream);
    }
  };

  const handleToggleVoice = async () => {
    unlockAudioPlayback();

    if (listening) {
      manualStopRef.current = true;
      if (listenMode === 'recorder' && mediaRecorderRef.current) {
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
        return;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          setListening(false);
          setListenMode(null);
        }
      }
      return;
    }

    await startVoiceCapture();
  };

  const handleUploadVoiceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await transcribeRecordedBlob(file);
  };

  const handleSwapLanguages = () => {
    const prevSource = sourceLang === 'auto' ? 'en' : sourceLang;
    setSourceLang(targetLang);
    setTargetLang(prevSource);
    if (translatedText.trim()) {
      setSourceText(translatedText);
      setTranslatedText(sourceText);
    }
  };

  const handleCopyOutput = async () => {
    if (!translatedText.trim()) return;
    await navigator.clipboard.writeText(translatedText).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadVoiceMp3 = async () => {
    const content = translatedText.trim() || sourceText.trim();
    if (!content) {
      setErrorMsg('Enter or speak text first to export MP3 audio.');
      return;
    }
    setDownloadingMp3(true);
    setErrorMsg(null);
    try {
      await downloadChapterAudioMp3(
        content.split(/(?<=[.!?।\n])\s+/).filter(Boolean),
        translatedText.trim() ? targetLang : sourceLang,
        'voice-translation',
        undefined,
        {
          personaId: voiceBinding.personaId,
          voice: voiceBinding.neuralVoiceName,
          gender: persona?.gender || 'female',
          category: voiceBinding.category,
          tone: voiceBinding.tone,
          autoTone,
        }
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to download voice MP3.');
    } finally {
      setDownloadingMp3(false);
    }
  };

  const formatTimer = (sec: number) =>
    `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-translator-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/55 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#EA580C]">
              All-Language Speech &amp; Text Engine
            </p>
            <h2 id="voice-translator-title" className="font-serif text-lg font-bold truncate">
              Natural Voice Translator ({languages.length} Languages)
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5">
              <button
                type="button"
                onClick={() => onChangeVoiceMode('neural')}
                className={`h-[26px] px-2 rounded text-[11px] font-medium cursor-pointer ${
                  voiceMode === 'neural'
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                Neural
              </button>
              <button
                type="button"
                onClick={() => onChangeVoiceMode('system')}
                className={`h-[26px] px-2 rounded text-[11px] font-medium cursor-pointer ${
                  voiceMode === 'system'
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                System
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close voice translator"
              className="w-8 h-8 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {/* Quick Controls Bar: All vs Indian, Simple & Clear, Auto AI vs Manual, Arabic/Urdu → Devanagari */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setLangScope('all')}
                className={`h-[30px] px-2.5 rounded font-medium cursor-pointer transition-colors ${
                  langScope === 'all'
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                All Languages
              </button>
              <button
                type="button"
                onClick={() => setLangScope('indian')}
                className={`h-[30px] px-2.5 rounded font-medium cursor-pointer transition-colors ${
                  langScope === 'indian'
                    ? 'bg-[#9A3412] text-[#FBF9F5]'
                    : 'text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                Indian Languages
              </button>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={effectiveSimple}
              onClick={() => {
                if (onToggleSimpleOutput) {
                  onToggleSimpleOutput();
                } else {
                  setLocalSimple((v) => !v);
                }
              }}
              className={`h-[34px] px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                effectiveSimple
                  ? 'border-[#9A3412] bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                  : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#44403C] dark:text-[#D6CFC4]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Simple &amp; Clear
            </button>

            <div className="inline-flex rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setAutoAiMode(true)}
                className={`h-[30px] px-2.5 rounded font-medium cursor-pointer transition-colors ${
                  autoAiMode
                    ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                Auto AI
              </button>
              <button
                type="button"
                onClick={() => setAutoAiMode(false)}
                className={`h-[30px] px-2.5 rounded font-medium cursor-pointer transition-colors ${
                  !autoAiMode
                    ? 'bg-[#B45309] text-[#FBF9F5]'
                    : 'text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                Manual
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                const nextSrc = sourceLang === 'ar' ? 'ar' : 'ur';
                setSourceLang(nextSrc);
                setTargetLang('hi');
                onChangeTranslationMode?.('transliterate');
                if (sourceText.trim()) {
                  void runTranslateAndSpeak(sourceText, false, true, 'transliterate', nextSrc, 'hi');
                }
              }}
              className="h-[34px] px-3 rounded-md border border-[#9A3412]/40 bg-[#9A3412]/10 hover:bg-[#9A3412]/20 text-[#9A3412] dark:text-[#FDBA74] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5" />
              Arabic/Urdu → Devanagari
            </button>
          </div>

          {/* Language Pair Row */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <select
              aria-label="Speak or source language"
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value)}
              className="flex-1 min-w-[140px] h-[40px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium cursor-pointer"
            >
              <option value="auto">Auto Detect Source</option>
              {selectLanguageList(sourceLang).map((l) => (
                <option key={`vt-src-${l.code}`} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleSwapLanguages}
              aria-label="Swap languages"
              className="h-[40px] w-[40px] rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#2A2622] hover:bg-[#EBE6DF] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>

            <select
              aria-label="Target voice language"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
              className="flex-1 min-w-[140px] h-[40px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium cursor-pointer"
            >
              {selectLanguageList(targetLang).map((l) => (
                <option key={`vt-dst-${l.code}`} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          {micPermState === 'prompt' && !errorMsg && (
            <div className="rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/75 dark:bg-[#2A2622] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#57534E] dark:text-[#B8B0A4]">
                Enable persistent microphone access once for instant 1-tap voice translation.
              </span>
              <button
                type="button"
                onClick={handleEnablePersistentMic}
                className="h-[28px] px-2.5 rounded bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Mic className="w-3 h-3" />
                Enable Mic Access
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="text-xs text-[#9A3412] dark:text-[#FDBA74] bg-[#9A3412]/10 px-3 py-2.5 rounded-md flex flex-wrap items-center justify-between gap-2">
              <p className="flex-1 min-w-[200px] leading-relaxed">{errorMsg}</p>
              {micPermissionBlocked && (
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => startVoiceCapture()}
                    className="h-[28px] px-2.5 rounded border border-[#9A3412]/40 bg-[#FBF9F5] dark:bg-[#201D1A] text-[#9A3412] dark:text-[#FDBA74] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry Mic
                  </button>
                  {micCanOpenTopTab && typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] font-medium inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Open Full Tab
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => audioUploadRef.current?.click()}
                    className="h-[28px] px-2.5 rounded bg-[#9A3412] text-[#FBF9F5] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    Upload Audio
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Input + Translated Output Panels */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] overflow-hidden flex flex-col">
              <div className="px-3 py-2 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#F3EFE6] dark:bg-[#2A2622] flex items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                <span className="truncate font-medium">
                  {sourceLang === 'auto' ? 'Voice or Text Input' : sourceMeta.label}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    ref={audioUploadRef}
                    type="file"
                    accept="audio/*"
                    onChange={handleUploadVoiceFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={transcribing}
                    onClick={() => audioUploadRef.current?.click()}
                    title="Upload voice audio file"
                    aria-label="Upload audio file"
                    className="p-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#3A342E] disabled:opacity-35 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      speakTextInLang(
                        sourceText,
                        sourceLang === 'auto' ? inferLangFromTextScript(sourceText) : sourceLang
                      )
                    }
                    disabled={!sourceText.trim()}
                    title="Speak source text"
                    aria-label="Listen to input text"
                    className="p-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#3A342E] disabled:opacity-35 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!sourceText}
                    onClick={() => {
                      setSourceText('');
                      setTranslatedText('');
                      setErrorMsg(null);
                    }}
                    title="Clear text"
                    aria-label="Clear source text"
                    className="p-1 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#3A342E] disabled:opacity-35 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <textarea
                ref={sourceTextareaRef}
                dir={sourceMeta?.rtl ? 'rtl' : 'ltr'}
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                rows={4}
                placeholder="Click 'Voice' to speak or type/paste anything to translate & speak naturally…"
                className="w-full p-3 bg-transparent font-serif text-sm leading-relaxed focus:outline-none resize-y"
              />
            </div>

            <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F6F2EA] dark:bg-[#161412] overflow-hidden flex flex-col">
              <div className="px-3 py-2 border-b border-[#E5DEC9] dark:border-[#2E2924] bg-[#EFEAE0] dark:bg-[#2A2622] flex items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate font-medium">
                    Natural Voice · {targetMeta.label}
                    {translating ? ' · Translating…' : ''}
                  </span>
                  {isOutputManuallyEdited && (
                    <span className="px-1.5 py-0.5 rounded bg-[#B45309]/15 text-[#9A3412] dark:text-[#FDBA74] text-[10px] font-medium shrink-0">
                      Edited by You
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isOutputManuallyEdited && aiGeneratedText && (
                    <button
                      type="button"
                      onClick={() => {
                        setTranslatedText(aiGeneratedText);
                        setIsOutputManuallyEdited(false);
                      }}
                      title="Reset to AI translation"
                      aria-label="Reset to AI translation"
                      className="p-1 rounded hover:bg-[#E5DEC9] dark:hover:bg-[#3A342E] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleCopyOutput}
                    disabled={!translatedText.trim()}
                    title="Copy translation"
                    aria-label="Copy translation"
                    className="p-1 rounded hover:bg-[#E5DEC9] dark:hover:bg-[#3A342E] disabled:opacity-35 cursor-pointer"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-[#15803D]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => speakTextInLang(translatedText, targetLang)}
                    disabled={!translatedText.trim()}
                    title="Speak translated voice"
                    aria-label="Speak translated voice"
                    className="p-1 rounded hover:bg-[#E5DEC9] dark:hover:bg-[#3A342E] disabled:opacity-35 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <textarea
                dir={targetMeta.rtl ? 'rtl' : 'ltr'}
                value={translatedText}
                onChange={(e) => {
                  setTranslatedText(e.target.value);
                  setIsOutputManuallyEdited(true);
                }}
                rows={4}
                placeholder="Translated natural speech output appears here — you can edit words directly before speaking…"
                className="w-full p-3 bg-transparent font-serif text-base leading-relaxed focus:outline-none resize-y"
              />
            </div>
          </div>

          {/* Primary Action Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={transcribing}
              onClick={handleToggleVoice}
              className={`h-[40px] px-3.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                listening
                  ? 'bg-[#9A3412] text-[#FBF9F5]'
                  : 'border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#2A2622] hover:bg-[#EBE6DF] text-[#1C1917] dark:text-[#F5F2EB]'
              }`}
            >
              {transcribing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412]" />
              ) : (
                <AudioLines
                  className={`w-3.5 h-3.5 ${
                    listening ? 'text-[#FBF9F5] animate-pulse' : 'text-[#9A3412] dark:text-[#EA580C]'
                  }`}
                />
              )}
              {transcribing
                ? 'Converting Voice…'
                : listening
                ? `Listening ${formatTimer(listenSeconds)} · Stop`
                : 'Voice'}
            </button>

            <button
              type="button"
              disabled={translating || transcribing}
              onClick={() => runTranslateAndSpeak(undefined, autoSpeak, true)}
              className="h-[40px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-50 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {translating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Languages className="w-3.5 h-3.5" />
              )}
              {translating ? 'Translating…' : autoSpeak ? 'Translate & Speak' : 'Translate'}
            </button>

            <button
              type="button"
              disabled={!translatedText.trim() && !sourceText.trim()}
              onClick={() => {
                if (speaking) {
                  stopPhraseAudio();
                  setSpeaking(false);
                } else if (translatedText.trim()) {
                  speakTextInLang(translatedText, targetLang);
                } else {
                  runTranslateAndSpeak(undefined, true, true);
                }
              }}
              className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] disabled:opacity-45 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {speaking ? (
                <Square className="w-3.5 h-3.5 text-[#9A3412]" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
              {speaking ? 'Stop Voice' : 'Replay Voice'}
            </button>

            <button
              type="button"
              disabled={downloadingMp3 || (!translatedText.trim() && !sourceText.trim())}
              onClick={handleDownloadVoiceMp3}
              className="h-[38px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] disabled:opacity-45 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {downloadingMp3 ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              MP3 Audio
            </button>

            <label className="ml-auto flex items-center gap-1.5 text-xs text-[#57534E] dark:text-[#B8B0A4] cursor-pointer">
              <input
                type="checkbox"
                checked={autoSpeak}
                onChange={(e) => setAutoSpeak(e.target.checked)}
                className="rounded border-[#D6CEBE] accent-[#B45309]"
              />
              Auto-speak result
            </label>
          </div>

          {/* Recent Spoken Translations (Can replay or remove individually) */}
          {history.length > 0 && (
            <div className="pt-3 border-t border-[#D6CEBE] dark:border-[#3A342E] space-y-2">
              <p className="text-[11px] uppercase tracking-wider font-medium text-[#57534E] dark:text-[#B8B0A4]">
                Recent Voice Translations
              </p>
              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-md border border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1 text-xs">
                      <p className="truncate text-[#57534E] dark:text-[#B8B0A4]">
                        {item.sourceText}
                      </p>
                      <p className="truncate font-serif font-medium text-[#1C1917] dark:text-[#F5F2EB] mt-0.5">
                        {item.translatedText}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => speakTextInLang(item.translatedText, item.targetLang)}
                        aria-label="Replay translation"
                        className="p-1.5 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistory((prev) => prev.filter((h) => h.id !== item.id))}
                        aria-label="Remove entry"
                        className="p-1.5 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[#78716C] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
