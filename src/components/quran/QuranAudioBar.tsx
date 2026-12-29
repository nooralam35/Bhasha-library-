import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Download,
  Headphones,
  Loader2,
  Mic,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
} from 'lucide-react';
import { QARI_RECITERS, type QuranAyahRecord } from '../../data/quranMetadata';
import {
  registerMediaSessionHandlers,
  setBackgroundAudioKeepAlive,
  syncMediaSessionMetadata,
  syncMediaSessionPlaybackState,
} from '../../services/mediaSessionManager';
import {
  downloadSurahTextAndOptionalAudio,
  resolvePlayableQariAudioUrl,
} from '../../services/quranPlatform';
import type {
  QuranAudioEngineMode,
  QuranStudentPreferences,
} from '../../services/quranOfflineStore';
import {
  listBrowserVoices,
  pickBestSpeechVoice,
  type BrowserVoiceInfo,
} from '../../services/speechSynthesisService';
import { stopPhraseAudio, unlockAudioPlayback } from '../../services/audiobookEngine';

export type SleepTimerChoice = 0 | 5 | 10 | 15 | 30 | 60 | -1; // -1 = End of Surah

interface QuranAudioBarProps {
  surahNumber: number;
  surahTitle: string;
  ayahs: QuranAyahRecord[];
  activeAyahIndex: number;
  onChangeAyahIndex: (idx: number) => void;
  audioMode: QuranAudioEngineMode;
  onChangeAudioMode: (mode: QuranAudioEngineMode) => void;
  isPlaying: boolean;
  isPaused: boolean;
  playCommandNonce: number; // incremented externally when clicking Play on an Ayah
  onPlaybackStatusChange: (playing: boolean, paused: boolean) => void;
  prefs: QuranStudentPreferences;
  onUpdatePrefs: (patch: Partial<QuranStudentPreferences>) => void;
  onRecordHistory: (ayah: QuranAyahRecord, mode: QuranAudioEngineMode) => void;
  onOfflineSaved?: () => void;
}

function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const QuranAudioBar: React.FC<QuranAudioBarProps> = ({
  surahNumber,
  surahTitle,
  ayahs,
  activeAyahIndex,
  onChangeAyahIndex,
  audioMode,
  onChangeAudioMode,
  isPlaying,
  isPaused,
  playCommandNonce,
  onPlaybackStatusChange,
  prefs,
  onUpdatePrefs,
  onRecordHistory,
  onOfflineSaved,
}) => {
  const [browserVoices, setBrowserVoices] = useState<BrowserVoiceInfo[]>([]);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [sleepTimer, setSleepTimer] = useState<SleepTimerChoice>(0);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0);
  const [repeatRemaining, setRepeatRemaining] = useState<number>(0);
  const [downloadingOffline, setDownloadingOffline] = useState(false);
  const [downloadProgressPct, setDownloadProgressPct] = useState(0);
  const [downloadStatusMsg, setDownloadStatusMsg] = useState<string | null>(null);
  const [fullSurahMode, setFullSurahMode] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const playSessionRef = useRef(0);
  const readerRepeatLeftRef = useRef(0);
  const onPlaybackStatusRef = useRef(onPlaybackStatusChange);
  onPlaybackStatusRef.current = onPlaybackStatusChange;
  const onChangeAyahRef = useRef(onChangeAyahIndex);
  onChangeAyahRef.current = onChangeAyahIndex;
  const onRecordHistoryRef = useRef(onRecordHistory);
  onRecordHistoryRef.current = onRecordHistory;

  const currentAyah = ayahs[activeAyahIndex] || ayahs[0];
  const currentQari = useMemo(
    () => QARI_RECITERS.find((q) => q.id === prefs.reciterId) || QARI_RECITERS[0],
    [prefs.reciterId]
  );

  // Discover Arabic browser voices for Reader Voice mode
  useEffect(() => {
    const loadVoices = () => {
      const arVoices = listBrowserVoices('ar', 'neural');
      const filtered = arVoices.filter(
        (v) => v.lang.toLowerCase().startsWith('ar') || v.lang.toLowerCase().startsWith('ur')
      );
      setBrowserVoices(filtered.length > 0 ? filtered : arVoices.slice(0, 8));
    };
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      };
    }
  }, []);

  // Sleep timer countdown
  useEffect(() => {
    if (sleepTimer <= 0 || !isPlaying || isPaused) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          stopEverything();
          setSleepTimer(0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sleepTimer, isPlaying, isPaused]);

  const selectSleepTimer = (choice: SleepTimerChoice) => {
    setSleepTimer(choice);
    setSleepRemainingSec(choice > 0 ? choice * 60 : 0);
  };

  const revokeActiveBlobUrl = () => {
    if (activeObjectUrlRef.current) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  };

  const stopEverything = () => {
    playSessionRef.current += 1;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
    }
    revokeActiveBlobUrl();
    stopPhraseAudio();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setBackgroundAudioKeepAlive('narration', false);
    syncMediaSessionPlaybackState('none');
    setLoadingAudio(false);
    setCurrentTimeSec(0);
    onPlaybackStatusRef.current(false, false);
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopEverything();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Register lock-screen MediaSession handlers
  useEffect(() => {
    const unregister = registerMediaSessionHandlers({
      onPlay: () => handlePlayOrResume(),
      onPause: () => handlePause(),
      onStop: () => stopEverything(),
      onPrevTrack: () => handlePrevAyah(),
      onNextTrack: () => handleNextAyah(),
      onSeekBackward: (offset) => {
        if (audioRef.current && audioMode === 'qari') {
          audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - offset);
        }
      },
      onSeekForward: (offset) => {
        if (audioRef.current && audioMode === 'qari') {
          audioRef.current.currentTime = Math.min(
            audioRef.current.duration || 9999,
            audioRef.current.currentTime + offset
          );
        }
      },
      onSeekTo: (t) => {
        if (audioRef.current && audioMode === 'qari') {
          audioRef.current.currentTime = t;
        }
      },
    });
    return unregister;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioMode, activeAyahIndex, ayahs.length, isPlaying, isPaused]);

  const startQariPlaybackAt = async (idx: number, useFullSurah = fullSurahMode) => {
    const targetAyah = ayahs[idx];
    if (!targetAyah && !useFullSurah) return;

    unlockAudioPlayback();
    stopPhraseAudio();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const sessionId = ++playSessionRef.current;
    setAudioError(null);
    setLoadingAudio(true);
    setBackgroundAudioKeepAlive('narration', true);

    try {
      const resolved = await resolvePlayableQariAudioUrl(
        prefs.reciterId,
        surahNumber,
        useFullSurah ? undefined : targetAyah.number
      );
      if (sessionId !== playSessionRef.current) return;

      revokeActiveBlobUrl();
      if (resolved.isOfflineBlob) {
        activeObjectUrlRef.current = resolved.url;
      }

      if (!audioRef.current) {
        audioRef.current = new Audio();
        audioRef.current.setAttribute('playsinline', '');
      }
      const el = audioRef.current;
      el.pause();
      el.src = resolved.url;
      el.playbackRate = prefs.qariPlaybackRate || 1.0;

      syncMediaSessionMetadata({
        title: useFullSurah
          ? `${surahTitle} · Full Surah`
          : `${surahTitle} · Ayah ${targetAyah.numberInSurah}`,
        artist: currentQari.name,
        album: 'Al-Quran Recitation (Tilawat)',
      });
      syncMediaSessionPlaybackState('playing');

      el.onloadedmetadata = () => {
        if (sessionId === playSessionRef.current) {
          setDurationSec(el.duration || 0);
        }
      };
      el.ontimeupdate = () => {
        if (sessionId === playSessionRef.current) {
          setCurrentTimeSec(el.currentTime || 0);
        }
      };
      el.onended = () => {
        if (sessionId !== playSessionRef.current) return;
        if (useFullSurah) {
          if (prefs.qariRepeatMode === 'surah') {
            void startQariPlaybackAt(0, true);
          } else {
            stopEverything();
          }
          return;
        }
        if (prefs.qariRepeatMode === 'ayah') {
          void startQariPlaybackAt(idx, false);
          return;
        }
        if (idx + 1 < ayahs.length) {
          onChangeAyahRef.current(idx + 1);
          void startQariPlaybackAt(idx + 1, false);
        } else if (prefs.qariRepeatMode === 'surah' && sleepTimer !== -1) {
          onChangeAyahRef.current(0);
          void startQariPlaybackAt(0, false);
        } else {
          stopEverything();
        }
      };
      el.onerror = () => {
        if (sessionId !== playSessionRef.current) return;
        setLoadingAudio(false);
        setAudioError(
          'Qari audio stream could not load (check connection or download Surah audio for offline playback).'
        );
        onPlaybackStatusRef.current(false, false);
      };

      await el.play();
      if (sessionId !== playSessionRef.current) return;
      setLoadingAudio(false);
      onPlaybackStatusRef.current(true, false);
      if (targetAyah) {
        onRecordHistoryRef.current(targetAyah, 'qari');
      }
    } catch {
      if (sessionId === playSessionRef.current) {
        setLoadingAudio(false);
        setAudioError('Playback was blocked or audio source is unavailable offline.');
        onPlaybackStatusRef.current(false, false);
      }
    }
  };

  const startReaderVoiceAt = (idx: number, resetRepeat = true) => {
    const targetAyah = ayahs[idx];
    if (!targetAyah) return;

    unlockAudioPlayback();
    if (audioRef.current) {
      audioRef.current.pause();
    }
    stopPhraseAudio();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const sessionId = ++playSessionRef.current;
    setAudioError(null);
    setLoadingAudio(false);
    if (resetRepeat) {
      readerRepeatLeftRef.current = Math.max(1, prefs.readerRepeatAyahCount || 1);
      setRepeatRemaining(readerRepeatLeftRef.current);
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setAudioError('Browser speech synthesis is unavailable on this device.');
      return;
    }

    setBackgroundAudioKeepAlive('narration', true);
    syncMediaSessionMetadata({
      title: `${surahTitle} · Ayah ${targetAyah.numberInSurah}`,
      artist: 'Arabic Reader Voice (Study TTS)',
      album: 'Bhasha Library Quran Study',
    });
    syncMediaSessionPlaybackState('playing');
    onPlaybackStatusRef.current(true, false);
    onRecordHistoryRef.current(targetAyah, 'reader');

    const utter = new SpeechSynthesisUtterance(targetAyah.arabic);
    utter.lang = 'ar-SA';
    utter.rate = Math.max(0.55, Math.min(1.75, prefs.readerSpeed || 0.95));
    utter.pitch = 1.0;

    const chosenVoice = pickBestSpeechVoice('ar-SA', 'neural', prefs.readerVoiceURI);
    if (chosenVoice) {
      utter.voice = chosenVoice;
      utter.lang = chosenVoice.lang || 'ar-SA';
    }

    utter.onend = () => {
      if (sessionId !== playSessionRef.current) return;
      readerRepeatLeftRef.current = Math.max(0, readerRepeatLeftRef.current - 1);
      setRepeatRemaining(readerRepeatLeftRef.current);
      if (readerRepeatLeftRef.current > 0) {
        startReaderVoiceAt(idx, false);
        return;
      }
      if (idx + 1 < ayahs.length) {
        onChangeAyahRef.current(idx + 1);
        startReaderVoiceAt(idx + 1, true);
      } else {
        stopEverything();
      }
    };

    utter.onerror = () => {
      if (sessionId !== playSessionRef.current) return;
      setAudioError('Arabic TTS voice failed on this utterance. Try another browser voice or Qari Tilawat.');
      stopEverything();
    };

    window.speechSynthesis.speak(utter);
  };

  // Triggered when user clicks Play button directly on a verse card
  useEffect(() => {
    if (playCommandNonce === 0) return;
    if (audioMode === 'qari') {
      void startQariPlaybackAt(activeAyahIndex, false);
    } else {
      startReaderVoiceAt(activeAyahIndex, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playCommandNonce]);

  // Update Qari speed live
  useEffect(() => {
    if (audioRef.current && audioMode === 'qari') {
      audioRef.current.playbackRate = prefs.qariPlaybackRate || 1.0;
    }
  }, [prefs.qariPlaybackRate, audioMode]);

  const handlePlayOrResume = () => {
    if (isPaused) {
      if (audioMode === 'qari' && audioRef.current) {
        void audioRef.current.play();
        syncMediaSessionPlaybackState('playing');
        onPlaybackStatusChange(true, false);
        return;
      }
      if (audioMode === 'reader' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.resume();
        syncMediaSessionPlaybackState('playing');
        onPlaybackStatusChange(true, false);
        return;
      }
    }

    if (audioMode === 'qari') {
      void startQariPlaybackAt(activeAyahIndex, fullSurahMode);
    } else {
      startReaderVoiceAt(activeAyahIndex, true);
    }
  };

  const handlePause = () => {
    if (audioMode === 'qari' && audioRef.current) {
      audioRef.current.pause();
    } else if (audioMode === 'reader' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.pause();
    }
    syncMediaSessionPlaybackState('paused');
    onPlaybackStatusChange(true, true);
  };

  const handlePrevAyah = () => {
    const prevIdx = Math.max(0, activeAyahIndex - 1);
    onChangeAyahIndex(prevIdx);
    if (isPlaying) {
      if (audioMode === 'qari') void startQariPlaybackAt(prevIdx, false);
      else startReaderVoiceAt(prevIdx, true);
    }
  };

  const handleNextAyah = () => {
    const nextIdx = Math.min(Math.max(0, ayahs.length - 1), activeAyahIndex + 1);
    onChangeAyahIndex(nextIdx);
    if (isPlaying) {
      if (audioMode === 'qari') void startQariPlaybackAt(nextIdx, false);
      else startReaderVoiceAt(nextIdx, true);
    }
  };

  const handleDownloadOffline = async () => {
    if (downloadingOffline) return;
    setDownloadingOffline(true);
    setDownloadProgressPct(5);
    setDownloadStatusMsg('Preparing Surah download...');
    try {
      const res = await downloadSurahTextAndOptionalAudio(
        surahNumber,
        prefs.reciterId,
        true,
        (pct, status) => {
          setDownloadProgressPct(pct);
          setDownloadStatusMsg(status);
        }
      );
      setDownloadStatusMsg(
        res.audioSaved
          ? `Saved ${res.ayahsSaved} Ayahs + Qari audio offline`
          : `Saved ${res.ayahsSaved} Ayahs offline`
      );
      onOfflineSaved?.();
    } catch {
      setDownloadStatusMsg('Offline download failed. Check network connection.');
    } finally {
      setDownloadingOffline(false);
    }
  };

  return (
    <div className="rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/90 dark:bg-[#201D1A] px-4 py-3.5 space-y-3">
      {/* Row 1: Strict Separation between Authentic Qari Recitation and Arabic Reader Voice + Offline Save */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2.5 border-b border-[#E5DEC9] dark:border-[#2E2924]">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (audioMode !== 'qari') {
                  stopEverything();
                  onChangeAudioMode('qari');
                }
              }}
              className={`h-[34px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                audioMode === 'qari'
                  ? 'bg-[#9A3412] text-[#FBF9F5]'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              <Headphones className="w-3.5 h-3.5" />
              Qari Recitation (Tilawat)
            </button>
            <button
              type="button"
              onClick={() => {
                if (audioMode !== 'reader') {
                  stopEverything();
                  onChangeAudioMode('reader');
                }
              }}
              className={`h-[34px] px-3 rounded-md text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                audioMode === 'reader'
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              Reader Voice (Arabic TTS)
            </button>
          </div>

          <div className="text-xs text-[#1C1917] dark:text-[#F5F2EB] pl-0.5">
            <span className="font-medium">{surahTitle}</span>
            {currentAyah && !fullSurahMode && (
              <span className="text-[#57534E] dark:text-[#B8B0A4] font-mono tabular-nums ml-1.5">
                · Ayah {currentAyah.numberInSurah}/{ayahs.length}
              </span>
            )}
            {audioMode === 'reader' && repeatRemaining > 1 && (
              <span className="text-[#9A3412] dark:text-[#FDBA74] ml-1.5 font-mono tabular-nums">
                · Repeat {repeatRemaining}x left
              </span>
            )}
          </div>
        </div>

        {/* Download Surah & Audio Offline Button */}
        <div className="flex items-center gap-2.5 shrink-0">
          {downloadStatusMsg && (
            <span className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] flex items-center gap-1">
              <Check className="w-3 h-3 text-[#15803D] dark:text-[#4ADE80]" />
              {downloadStatusMsg}
            </span>
          )}
          <button
            type="button"
            disabled={downloadingOffline || ayahs.length === 0}
            onClick={() => void handleDownloadOffline()}
            className="h-[34px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-50 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {downloadingOffline ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#9A3412]" />
            ) : (
              <Download className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />
            )}
            {downloadingOffline ? `Saving ${downloadProgressPct}%` : 'Save Surah Offline'}
          </button>
        </div>
      </div>

      {/* Row 2: Transport Controls + Mode-Specific Voice/Qari & Playback Settings */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-label="Previous Ayah"
            onClick={handlePrevAyah}
            disabled={activeAyahIndex <= 0}
            className="h-[40px] w-[40px] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 flex items-center justify-center text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer shrink-0"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          {isPlaying && !isPaused ? (
            <button
              type="button"
              onClick={handlePause}
              className="h-[40px] px-5 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] text-[#FBF9F5] text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Pause className="w-4 h-4" />
              Pause
            </button>
          ) : (
            <button
              type="button"
              disabled={ayahs.length === 0 || loadingAudio}
              onClick={handlePlayOrResume}
              className="h-[40px] px-5 rounded-lg bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {loadingAudio ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {isPaused ? 'Resume' : audioMode === 'qari' ? 'Play Tilawat' : 'Read Arabic'}
            </button>
          )}

          <button
            type="button"
            aria-label="Stop Audio"
            onClick={stopEverything}
            disabled={!isPlaying && !isPaused}
            className="h-[40px] w-[40px] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 flex items-center justify-center text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer shrink-0"
          >
            <Square className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            aria-label="Next Ayah"
            onClick={handleNextAyah}
            disabled={activeAyahIndex >= ayahs.length - 1}
            className="h-[40px] w-[40px] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 flex items-center justify-center text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer shrink-0"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        {/* Mode-specific Reciter OR TTS Voice + Speed + Repeat + Sleep Timer */}
        <div className="flex flex-wrap items-center gap-2">
          {audioMode === 'qari' ? (
            <>
              <select
                aria-label="Select Verified Qari Reciter"
                value={prefs.reciterId}
                onChange={(e) => {
                  onUpdatePrefs({ reciterId: e.target.value });
                  if (isPlaying) stopEverything();
                }}
                className="h-[36px] max-w-[210px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
              >
                {QARI_RECITERS.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.name} ({q.style})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => {
                  const next = !fullSurahMode;
                  setFullSurahMode(next);
                  if (isPlaying) void startQariPlaybackAt(activeAyahIndex, next);
                }}
                className={`h-[36px] px-3 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  fullSurahMode
                    ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                    : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                {fullSurahMode ? 'Full Surah Stream' : 'Ayat-by-Ayat'}
              </button>

              <select
                aria-label="Repeat Mode"
                value={prefs.qariRepeatMode}
                onChange={(e) =>
                  onUpdatePrefs({
                    qariRepeatMode: e.target.value as QuranStudentPreferences['qariRepeatMode'],
                  })
                }
                className="h-[36px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
              >
                <option value="off">Repeat: Off</option>
                <option value="ayah">Repeat Ayat</option>
                <option value="surah">Repeat Surah</option>
              </select>

              <select
                aria-label="Recitation Playback Speed"
                value={prefs.qariPlaybackRate}
                onChange={(e) => onUpdatePrefs({ qariPlaybackRate: Number(e.target.value) })}
                className="h-[36px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
              >
                {[0.75, 0.85, 1.0, 1.15, 1.25, 1.5].map((r) => (
                  <option key={r} value={r}>
                    {r}x
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              <select
                aria-label="Arabic Reader TTS Voice"
                value={prefs.readerVoiceURI || ''}
                onChange={(e) => onUpdatePrefs({ readerVoiceURI: e.target.value || null })}
                className="h-[36px] max-w-[205px] px-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
              >
                <option value="">Auto Best Arabic Voice</option>
                {browserVoices.map((v) => (
                  <option key={`${v.voiceURI}-${v.lang}`} value={v.voiceURI}>
                    {v.displayLabel}
                  </option>
                ))}
              </select>

              <select
                aria-label="Repeat Ayah Count"
                value={prefs.readerRepeatAyahCount}
                onChange={(e) => onUpdatePrefs({ readerRepeatAyahCount: Number(e.target.value) })}
                className="h-[36px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
              >
                <option value={1}>Repeat: 1x</option>
                <option value={2}>Repeat: 2x</option>
                <option value={3}>Repeat: 3x</option>
                <option value={5}>Repeat: 5x</option>
              </select>

              <label className="flex items-center gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4] px-2 h-[36px] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]">
                <Volume2 className="w-3.5 h-3.5" />
                <input
                  aria-label="Reader Voice Speed"
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  value={prefs.readerSpeed}
                  onChange={(e) => onUpdatePrefs({ readerSpeed: Number(e.target.value) })}
                  className="w-20 accent-[#9A3412] cursor-pointer"
                />
                <span className="font-mono tabular-nums w-9 text-[#1C1917] dark:text-[#F5F2EB]">
                  {prefs.readerSpeed.toFixed(2)}x
                </span>
              </label>
            </>
          )}

          {/* Sleep Timer */}
          <div className="flex items-center gap-1.5 h-[36px] px-2.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412]">
            <Clock className="w-3.5 h-3.5 text-[#57534E] dark:text-[#B8B0A4]" />
            <select
              aria-label="Sleep Timer"
              value={sleepTimer}
              onChange={(e) => selectSleepTimer(Number(e.target.value) as SleepTimerChoice)}
              className="bg-transparent text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer focus:outline-none"
            >
              <option value={0}>Timer: Off</option>
              <option value={5}>Sleep 5m</option>
              <option value={10}>Sleep 10m</option>
              <option value={15}>Sleep 15m</option>
              <option value={30}>Sleep 30m</option>
              <option value={60}>Sleep 60m</option>
              <option value={-1}>End of Surah</option>
            </select>
            {sleepTimer > 0 && sleepRemainingSec > 0 && (
              <span className="text-[11px] font-mono tabular-nums text-[#9A3412] dark:text-[#FDBA74]">
                {formatTimeSec(sleepRemainingSec)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Audio Scrubbing Progress Bar (shown for Qari MP3 mode when loaded/playing) */}
      {audioMode === 'qari' && (durationSec > 0 || isPlaying) && (
        <div className="flex items-center gap-2.5 pt-1 text-[11px] font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4]">
          <span>{formatTimeSec(currentTimeSec)}</span>
          <input
            aria-label="Seek Audio Position"
            type="range"
            min={0}
            max={Math.max(1, durationSec)}
            step={0.5}
            value={Math.min(currentTimeSec, Math.max(1, durationSec))}
            onChange={(e) => {
              const t = Number(e.target.value);
              setCurrentTimeSec(t);
              if (audioRef.current) audioRef.current.currentTime = t;
            }}
            className="flex-1 h-1.5 accent-[#9A3412] cursor-pointer"
          />
          <span>{formatTimeSec(durationSec)}</span>
          {prefs.qariRepeatMode !== 'off' && (
            <Repeat className="w-3 h-3 text-[#9A3412] dark:text-[#FDBA74]" />
          )}
        </div>
      )}

      {audioError && (
        <p className="text-xs text-[#9A3412] dark:text-[#FCA5A5]">{audioError}</p>
      )}
    </div>
  );
};
