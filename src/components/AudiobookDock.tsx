import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Clock,
  CloudRain,
  Download,
  Flame,
  Languages,
  Loader2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import {
  estimateSentenceSeconds,
  type BrowserVoiceInfo,
} from '../services/audiobookEngine';
import { formatPitchDisplay } from '../services/pitchShiftProcessor';
import type {
  AmbientSoundSettings,
  DockModuleConfig,
  SleepTimerOption,
  VoiceMode,
  VoicePersona,
} from '../types';

interface AmberSliderProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  disabled?: boolean;
  ariaLabel: string;
  widthClass?: string;
  segments?: number;
  onChange: (val: number) => void;
}

const AmberSlider: React.FC<AmberSliderProps> = ({
  min,
  max,
  step = 1,
  value,
  disabled = false,
  ariaLabel,
  widthClass = 'w-16 sm:w-20',
  segments = 0,
  onChange,
}) => {
  const span = Math.max(0.0001, max - min);
  const pct = Math.max(0, Math.min(100, ((value - min) / span) * 100));

  return (
    <div
      className={`relative h-5 flex items-center select-none ${widthClass} ${
        disabled ? 'opacity-45' : ''
      }`}
    >
      {/* Background rail */}
      <div className="w-full h-1.5 rounded-full bg-[#E5DEC9] dark:bg-[#3A342E] overflow-hidden relative">
        <div
          className="h-full bg-[#B45309] dark:bg-[#EA580C] rounded-full"
          style={{ width: `${pct}%` }}
        />
        {segments > 1 && (
          <div className="absolute inset-0 pointer-events-none flex justify-between px-[8%]">
            {Array.from({ length: Math.min(10, segments) }).map((_, i) => (
              <span
                key={i}
                className="w-[1.5px] h-full bg-[#FBF9F5]/80 dark:bg-[#1B1815]/80"
              />
            ))}
          </div>
        )}
      </div>

      {/* Thumb knob */}
      <span
        aria-hidden="true"
        className="w-3 h-3 rounded-full bg-[#B45309] dark:bg-[#EA580C] border border-[#FBF9F5] dark:border-[#1B1815] shadow-xs pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2"
        style={{ left: `${pct}%` }}
      />

      {/* Interactive range input overlay */}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-default"
      />
    </div>
  );
};

interface AudiobookDockProps {
  chapterTitle: string;
  sentences: string[];
  sentenceIndex: number;
  isPlaying: boolean;
  isTranslatedAudio: boolean;
  activeSpeechLangCode: string;
  rate: number;
  pitch: number;
  volume: number;
  personaId: string;
  personas: VoicePersona[];
  voiceMode: VoiceMode;
  selectedVoiceURI: string;
  availableVoices: BrowserVoiceInfo[];
  sleepOption: SleepTimerOption;
  sleepMinutes: number[];
  sleepRemainingSeconds: number | null;
  downloadingAudioPct: number | null;
  dockModules: DockModuleConfig;
  ambientSettings: AmbientSoundSettings;
  isOnline?: boolean;
  offlineCachePct?: number | null;
  hasSeparateAudioResume?: boolean;
  audioResumeLabel?: string;
  disabled: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  onPrevSentence: () => void;
  onNextSentence: () => void;
  onSeekSentence: (index: number) => void;
  onResumeAudio?: () => void;
  onCacheChapterOffline?: () => void;
  onChangeRate: (rate: number) => void;
  onChangePitch: (pitch: number) => void;
  onChangeVolume: (volume: number) => void;
  onChangePersona: (personaId: string) => void;
  onChangeVoiceMode: (mode: VoiceMode) => void;
  onChangeVoiceURI: (uri: string) => void;
  onChangeSleepOption: (option: SleepTimerOption) => void;
  onChangeAmbientSettings: (next: AmbientSoundSettings) => void;
  onDownloadAudio: () => void;
  onOpenVoiceTranslator: () => void;
  onOpenVoiceStudio: () => void;
  onOpenCustomize: () => void;
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const AudiobookDock: React.FC<AudiobookDockProps> = ({
  chapterTitle,
  sentences,
  sentenceIndex,
  isPlaying,
  isTranslatedAudio,
  activeSpeechLangCode,
  rate,
  pitch,
  volume,
  personaId,
  personas,
  voiceMode,
  selectedVoiceURI,
  availableVoices,
  sleepOption,
  sleepMinutes,
  sleepRemainingSeconds,
  downloadingAudioPct,
  dockModules,
  ambientSettings,
  isOnline = true,
  offlineCachePct = null,
  hasSeparateAudioResume = false,
  audioResumeLabel,
  disabled,
  onTogglePlay,
  onStop,
  onPrevSentence,
  onNextSentence,
  onSeekSentence,
  onResumeAudio,
  onCacheChapterOffline,
  onChangeRate,
  onChangePitch,
  onChangeVolume,
  onChangePersona,
  onChangeVoiceMode,
  onChangeVoiceURI,
  onChangeSleepOption,
  onChangeAmbientSettings,
  onDownloadAudio,
  onOpenVoiceTranslator,
  onOpenVoiceStudio,
  onOpenCustomize,
}) => {
  const [ambientOpen, setAmbientOpen] = useState(false);
  const ambientPopoverRef = useRef<HTMLDivElement | null>(null);
  const ambientTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!ambientOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        ambientPopoverRef.current?.contains(target) ||
        ambientTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setAmbientOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAmbientOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [ambientOpen]);

  const activePersona = personas.find((p) => p.id === personaId) || personas[0];
  const totalSentences = sentences.length;
  const maxVal = Math.max(0, totalSentences - 1);
  const safeIndex = Math.max(0, Math.min(sentenceIndex, maxVal));
  const displayCurrent = totalSentences > 0 ? safeIndex + 1 : 0;

  const langMeta = useMemo(
    () => findWorldLanguage(activeSpeechLangCode || 'en'),
    [activeSpeechLangCode]
  );

  const timing = useMemo(() => {
    if (totalSentences === 0) {
      return { elapsed: 0, remaining: 0, total: 0, pct: 0 };
    }
    let elapsed = 0;
    let total = 0;
    for (let i = 0; i < totalSentences; i++) {
      const sec = estimateSentenceSeconds(sentences[i], rate);
      total += sec;
      if (i < safeIndex) elapsed += sec;
    }
    const remaining = Math.max(0, total - elapsed);
    const pct = total > 0 ? Math.min(100, Math.round((elapsed / total) * 100)) : 0;
    return { elapsed, remaining, total, pct };
  }, [sentences, totalSentences, safeIndex, rate]);

  const showSlidersRow =
    dockModules.showSpeed || dockModules.showPitch || dockModules.showVolume;
  const showAmbientBtn = dockModules.showAmbientMixer !== false;
  const showUtilityRow =
    dockModules.showSleepTimer || dockModules.showVoiceTranslator || showAmbientBtn;

  const hasAmbientLevels =
    ambientSettings.rain > 0.01 ||
    ambientSettings.library > 0.01 ||
    ambientSettings.fireplace > 0.01;
  const isAmbientAudible =
    ambientSettings.enabled &&
    hasAmbientLevels &&
    (!ambientSettings.onlyDuringNarration || isPlaying);

  const activeAmbientNames = [
    ambientSettings.rain > 0.01 ? 'Rain' : null,
    ambientSettings.library > 0.01 ? 'Library' : null,
    ambientSettings.fireplace > 0.01 ? 'Hearth' : null,
  ].filter(Boolean) as string[];

  const updateAmbientChannel = (key: 'rain' | 'library' | 'fireplace', nextVal: number) => {
    const clamped = Math.max(0, Math.min(1, Number(nextVal.toFixed(2))));
    const updated: AmbientSoundSettings = {
      ...ambientSettings,
      [key]: clamped,
      enabled:
        clamped > 0.01
          ? true
          : ambientSettings.enabled &&
            ((key !== 'rain' && ambientSettings.rain > 0.01) ||
              (key !== 'library' && ambientSettings.library > 0.01) ||
              (key !== 'fireplace' && ambientSettings.fireplace > 0.01)),
    };
    onChangeAmbientSettings(updated);
  };

  return (
    <footer className="relative shrink-0 w-full bg-[#FBF9F5] dark:bg-[#1B1815] border-t border-[#D6CEBE] dark:border-[#3A342E] px-3 sm:px-5 py-2 space-y-1.5 z-30">
      {/* Row 1: Elapsed + Title + Segmented Scrubber + Remaining / Total · % */}
      {dockModules.showTimeline && (
        <div className="w-full max-w-[1160px] mx-auto flex items-center gap-2 sm:gap-3 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
          <div className="flex items-center gap-2 shrink-0 max-w-[175px] sm:max-w-[260px]">
            <span className="font-mono tabular-nums font-medium text-[#1C1917] dark:text-[#F5F2EB]">
              {formatClock(timing.elapsed)}
            </span>
            <span className="truncate">
              {chapterTitle || 'No chapter loaded'}
              {isTranslatedAudio ? ' (Translated)' : ''}
            </span>
          </div>

          <AmberSlider
            min={0}
            max={Math.max(1, maxVal)}
            step={1}
            value={totalSentences > 1 ? safeIndex : 0}
            disabled={disabled || totalSentences <= 1}
            ariaLabel="Seek audiobook sentence"
            widthClass="flex-1 min-w-[70px]"
            segments={Math.min(8, Math.max(4, Math.floor(totalSentences / 3)))}
            onChange={onSeekSentence}
          />

          <div className="flex items-center gap-1.5 font-mono tabular-nums shrink-0">
            <span>
              -{formatClock(timing.remaining)} / {formatClock(timing.total)}
            </span>
            <span className="text-[#9A3412] dark:text-[#EA580C] font-semibold">
              · {timing.pct}%
            </span>
          </div>
        </div>
      )}

      {/* Row 2: Neural Voice Studio · Independent Speed, Pitch & Volume Sliders */}
      {showSlidersRow && (
        <div className="w-full max-w-[1160px] mx-auto flex flex-wrap items-center justify-center gap-x-4 sm:gap-x-5 gap-y-1.5">
          <button
            type="button"
            onClick={onOpenVoiceStudio}
            className="text-[10px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#EA580C] hover:underline whitespace-nowrap cursor-pointer"
          >
            Neural Voice Studio
          </button>

          {dockModules.showSpeed && (
            <div className="flex items-center gap-1.5 shrink-0" title="Adjusts reading pace only without changing voice pitch">
              <span className="text-[10px] uppercase tracking-wider text-[#78716C] dark:text-[#B8B0A4] font-medium">
                Speed
              </span>
              <AmberSlider
                min={0.75}
                max={1.3}
                step={0.05}
                value={Math.max(0.75, Math.min(1.3, rate))}
                ariaLabel="Narration speed"
                widthClass="w-16 sm:w-20"
                onChange={onChangeRate}
              />
              <button
                type="button"
                onClick={() => onChangeRate(1.0)}
                title="Reset Speed to 1.0x Normal"
                className={`text-[11px] font-mono tabular-nums w-10 text-left cursor-pointer hover:underline ${
                  Math.abs(rate - 1.0) >= 0.02
                    ? 'text-[#9A3412] dark:text-[#FDBA74] font-semibold'
                    : 'text-[#1C1917] dark:text-[#F5F2EB]'
                }`}
              >
                {Math.max(0.75, Math.min(1.3, rate)).toFixed(2).replace(/0$/, '')}x
              </button>
            </div>
          )}

          {dockModules.showPitch && (
            <div className="flex items-center gap-1.5 shrink-0" title="Adjusts voice depth & tone only without changing speed">
              <span className="text-[10px] uppercase tracking-wider text-[#78716C] dark:text-[#B8B0A4] font-medium">
                Pitch
              </span>
              <AmberSlider
                min={0.8}
                max={1.2}
                step={0.02}
                value={Math.max(0.8, Math.min(1.2, pitch))}
                ariaLabel="Voice pitch"
                widthClass="w-16 sm:w-20"
                onChange={onChangePitch}
              />
              <button
                type="button"
                onClick={() => onChangePitch(1.0)}
                title="Reset Pitch to Normal"
                className={`text-[11px] font-mono tabular-nums min-w-[46px] text-left cursor-pointer hover:underline ${
                  Math.abs(pitch - 1.0) >= 0.02
                    ? 'text-[#9A3412] dark:text-[#FDBA74] font-semibold'
                    : 'text-[#1C1917] dark:text-[#F5F2EB]'
                }`}
              >
                {formatPitchDisplay(pitch)}
              </button>
            </div>
          )}

          {(dockModules.showSpeed || dockModules.showPitch) &&
            (Math.abs(rate - 1.0) >= 0.02 || Math.abs(pitch - 1.0) >= 0.02) && (
              <button
                type="button"
                onClick={() => {
                  onChangeRate(1.0);
                  onChangePitch(1.0);
                }}
                title="Reset Speed & Pitch to Normal natural voice"
                className="h-[22px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[10px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-2.5 h-2.5 text-[#9A3412] dark:text-[#EA580C]" />
                Normal
              </button>
            )}

          {dockModules.showVolume && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onChangeVolume(volume > 0 ? 0 : 1)}
                aria-label={volume > 0 ? 'Mute audio' : 'Unmute audio'}
                className="text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
              >
                {volume === 0 ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
              <AmberSlider
                min={0}
                max={1}
                step={0.05}
                value={volume}
                ariaLabel="Narration volume"
                widthClass="w-16 sm:w-20"
                onChange={onChangeVolume}
              />
              <span className="text-[11px] font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] w-9">
                {Math.round(volume * 100)}%
              </span>
            </div>
          )}
        </div>
      )}

      {/* Row 3: Transport + Persona + Neural|System + Voice + Counter + Audio Download */}
      <div className="w-full max-w-[1160px] mx-auto flex items-center justify-start sm:justify-center gap-2 sm:gap-2.5 overflow-x-auto no-scrollbar py-0.5">
        {/* Transport Cluster */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={disabled || totalSentences === 0}
            onClick={onPrevSentence}
            aria-label="Previous sentence"
            className="h-[34px] w-[30px] flex items-center justify-center rounded text-[#44403C] dark:text-[#D6CEBE] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-35 cursor-pointer"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={disabled || totalSentences === 0}
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause audiobook' : 'Play audiobook'}
            className="h-[36px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-40 text-[#FBF9F5] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {isPlaying ? 'Pause' : 'Play'}
          </button>

          <button
            type="button"
            disabled={disabled || totalSentences === 0}
            onClick={onNextSentence}
            aria-label="Next sentence"
            className="h-[34px] w-[30px] flex items-center justify-center rounded text-[#44403C] dark:text-[#D6CEBE] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-35 cursor-pointer"
          >
            <SkipForward className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={disabled || totalSentences === 0}
            onClick={onStop}
            aria-label="Stop audiobook"
            className="h-[34px] w-[30px] flex items-center justify-center rounded text-[#44403C] dark:text-[#D6CEBE] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-35 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Voice Persona Selector -> Opens Neural Voice Studio */}
        {dockModules.showPersona && activePersona && (
          <button
            type="button"
            onClick={onOpenVoiceStudio}
            aria-label="Open Neural Voice Studio"
            className="h-[34px] px-2.5 max-w-[215px] rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
            <span className="truncate">{activePersona.label}</span>
            <ChevronDown className="w-3.5 h-3.5 text-[#78716C] shrink-0" />
          </button>
        )}

        {/* Neural | System Toggle */}
        {dockModules.showVoiceModeToggle && (
          <div className="flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onChangeVoiceMode('neural')}
              className={`h-[26px] px-2.5 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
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
              className={`h-[26px] px-2.5 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                voiceMode === 'system'
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                  : 'text-[#57534E] dark:text-[#B8B0A4]'
              }`}
            >
              System
            </button>
          </div>
        )}

        {/* Speech Engine / Locale Voice Dropdown */}
        {dockModules.showVoiceSelector && (
          <div className="flex items-center gap-1.5 shrink-0">
            <Mic className="w-3.5 h-3.5 text-[#78716C] shrink-0" />
            <select
              aria-label="Natural voice or local speech voice"
              value={selectedVoiceURI}
              onChange={(e) => onChangeVoiceURI(e.target.value)}
              className="h-[34px] max-w-[185px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer truncate"
            >
              <option value="">
                {voiceMode === 'neural'
                  ? `${langMeta.name} (${langMeta.speechLang.replace('-', '_')}) · Neural`
                  : `${langMeta.name} (${langMeta.speechLang.replace('-', '_')}) · Local`}
              </option>
              {availableVoices.map((v, idx) => (
                <option key={`${v.voiceURI}::${v.lang}::${idx}`} value={v.voiceURI}>
                  {v.displayLabel}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Sentence Counter + Audio Download */}
        {(dockModules.showCounter || dockModules.showAudioDownload) && (
          <div className="flex items-center gap-2 shrink-0">
            {dockModules.showCounter && (
              <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4]">
                {displayCurrent}/{totalSentences}
              </span>
            )}

            {dockModules.showAudioDownload && (
              <button
                type="button"
                disabled={disabled || totalSentences === 0 || downloadingAudioPct !== null}
                onClick={onDownloadAudio}
                className="h-[34px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-45 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {downloadingAudioPct !== null ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B45309]" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {downloadingAudioPct !== null ? `${downloadingAudioPct}%` : 'Audio'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Row 4: Centered Sleep Timer + Natural Voice Translator + Modular Customize (+/-) */}
      <div className="w-full max-w-[1160px] mx-auto flex flex-wrap items-center justify-center gap-2.5 text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
        {dockModules.showSleepTimer && (
          <div className="flex items-center gap-1.5">
            <Clock className="w-3 h-3" />
            <select
              aria-label="Sleep timer"
              value={sleepOption}
              onChange={(e) => onChangeSleepOption(e.target.value as SleepTimerOption)}
              className="h-[26px] px-2 rounded border border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[11px] text-[#44403C] dark:text-[#D6CEBE] cursor-pointer"
            >
              <option value="off">Sleep: Off</option>
              {sleepMinutes.map((mins) => (
                <option key={mins} value={String(mins)}>
                  Sleep: {mins} min
                </option>
              ))}
              <option value="chapter">Sleep: End of Chapter</option>
            </select>
            {sleepRemainingSeconds !== null && sleepRemainingSeconds > 0 && (
              <span className="font-mono tabular-nums text-[#9A3412] dark:text-[#EA580C]">
                ({formatClock(sleepRemainingSeconds)})
              </span>
            )}
          </div>
        )}

        {dockModules.showVoiceTranslator && (
          <button
            type="button"
            onClick={onOpenVoiceTranslator}
            className="h-[26px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Languages className="w-3 h-3 text-[#9A3412] dark:text-[#EA580C]" />
            Voice Translator
          </button>
        )}

        {showAmbientBtn && (
          <button
            ref={ambientTriggerRef}
            type="button"
            aria-expanded={ambientOpen}
            aria-haspopup="dialog"
            onClick={() => setAmbientOpen((v) => !v)}
            title="Ambient sound mixer for rain, library murmur, and fireplace crackle"
            className={`h-[26px] px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              ambientOpen || ambientSettings.enabled
                ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB]'
            }`}
          >
            <CloudRain className="w-3 h-3 text-[#9A3412] dark:text-[#EA580C]" />
            <span>
              {ambientSettings.enabled && activeAmbientNames.length > 0
                ? `Ambient · ${activeAmbientNames.join(' + ')}`
                : 'Ambient'}
            </span>
            {ambientSettings.enabled && (
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full ${
                  isAmbientAudible ? 'bg-[#15803D] dark:bg-[#22C55E]' : 'bg-[#B45309] dark:bg-[#EA580C]'
                }`}
              />
            )}
          </button>
        )}

        {!isOnline && (
          <span
            title="Offline mode active — cached Neural clips & local browser voice keep playing continuously"
            className="h-[26px] px-2 rounded border border-[#9A3412]/40 dark:border-[#EA580C]/50 bg-[#9A3412]/10 text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <WifiOff className="w-3 h-3" aria-hidden="true" />
            <span>Offline · Local Voice</span>
          </span>
        )}

        {onCacheChapterOffline && isOnline && totalSentences > 0 && (
          <button
            type="button"
            disabled={offlineCachePct !== null}
            onClick={onCacheChapterOffline}
            title="Pre-cache current chapter Neural Voice clips into local storage for seamless offline playback"
            className="h-[26px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-60 text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {offlineCachePct !== null ? (
              <Loader2 className="w-3 h-3 animate-spin text-[#B45309]" />
            ) : (
              <Download className="w-3 h-3 text-[#9A3412] dark:text-[#EA580C]" />
            )}
            <span>
              {offlineCachePct !== null ? `Caching ${offlineCachePct}%` : 'Save Offline'}
            </span>
          </button>
        )}

        {showUtilityRow && (
          <span aria-hidden="true" className="text-[#D6CEBE] dark:text-[#3A342E]">
            ·
          </span>
        )}

        <button
          type="button"
          onClick={onOpenCustomize}
          title="Add or remove voices, languages, sleep presets, and dock controls"
          className="h-[26px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#57534E] dark:text-[#D6CEBE] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="w-3 h-3" />
          Add / Remove
        </button>
      </div>

      {/* Ambient Sound Mixer Popover */}
      {ambientOpen && (
        <div
          ref={ambientPopoverRef}
          role="dialog"
          aria-label="Ambient sound mixer"
          className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2.5 w-[320px] sm:w-[364px] max-w-[calc(100vw-24px)] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] shadow-2xl p-3.5 space-y-3 z-50 text-xs"
        >
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#E5DEC9] dark:border-[#2E2924]">
            <div className="min-w-0">
              <div className="font-serif text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                Ambient Sound Mixer
              </div>
              <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
                {!ambientSettings.enabled
                  ? 'Off · Turn on to layer background soundscapes'
                  : !hasAmbientLevels
                    ? 'Raise any channel below to blend soundscape'
                    : ambientSettings.onlyDuringNarration && !isPlaying
                      ? 'Ready · Fades in automatically during narration'
                      : ambientSettings.onlyDuringNarration
                        ? 'Playing alongside narration'
                        : 'Playing continuously'}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  onChangeAmbientSettings({
                    ...ambientSettings,
                    enabled: !ambientSettings.enabled,
                  })
                }
                className={`h-[26px] px-2.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                  ambientSettings.enabled
                    ? 'bg-[#9A3412] text-[#FBF9F5]'
                    : 'border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                {ambientSettings.enabled ? 'On' : 'Off'}
              </button>
              <button
                type="button"
                aria-label="Close ambient sound mixer"
                onClick={() => setAmbientOpen(false)}
                className="h-[26px] w-[26px] rounded flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {(
              [
                {
                  id: 'rain',
                  label: 'Rain',
                  hint: 'Soft rainfall on glass',
                  defaultVal: 0.4,
                  icon: <CloudRain className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />,
                },
                {
                  id: 'library',
                  label: 'Library Murmur',
                  hint: 'Quiet reading room & page rustle',
                  defaultVal: 0.25,
                  icon: <BookOpen className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />,
                },
                {
                  id: 'fireplace',
                  label: 'Fireplace Crackle',
                  hint: 'Warm hearth embers',
                  defaultVal: 0.35,
                  icon: <Flame className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />,
                },
              ] as const
            ).map((ch) => {
              const val = ambientSettings[ch.id];
              const pct = Math.round(val * 100);
              return (
                <div key={ch.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => updateAmbientChannel(ch.id, val > 0.01 ? 0 : ch.defaultVal)}
                      className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
                    >
                      <span className="w-6 h-6 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] flex items-center justify-center shrink-0">
                        {ch.icon}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] group-hover:text-[#9A3412] dark:group-hover:text-[#EA580C]">
                          {ch.label}
                        </span>
                        <span className="block text-[10px] text-[#78716C] dark:text-[#A8A095]">
                          {ch.hint}
                        </span>
                      </span>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <AmberSlider
                        min={0}
                        max={1}
                        step={0.05}
                        value={val}
                        ariaLabel={`${ch.label} volume`}
                        widthClass="w-24 sm:w-28"
                        onChange={(v) => updateAmbientChannel(ch.id, v)}
                      />
                      <span className="text-[11px] font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] w-9 text-right">
                        {pct}%
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-[#E5DEC9] dark:border-[#2E2924] space-y-2">
            <button
              type="button"
              role="checkbox"
              aria-checked={ambientSettings.onlyDuringNarration}
              onClick={() =>
                onChangeAmbientSettings({
                  ...ambientSettings,
                  onlyDuringNarration: !ambientSettings.onlyDuringNarration,
                })
              }
              className="w-full h-[30px] px-2 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] flex items-center justify-between text-left cursor-pointer"
            >
              <span className="text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                Play only during narration
              </span>
              <span
                className={`w-4 h-4 rounded-xs border flex items-center justify-center ${
                  ambientSettings.onlyDuringNarration
                    ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                    : 'border-[#D6CEBE] dark:border-[#3A342E]'
                }`}
              >
                {ambientSettings.onlyDuringNarration && <Check className="w-3 h-3" />}
              </span>
            </button>

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onChangeAmbientSettings({
                    ...ambientSettings,
                    enabled: true,
                    rain: 0.45,
                    library: 0.25,
                    fireplace: 0,
                  })
                }
                className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
              >
                Rainy Study
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeAmbientSettings({
                    ...ambientSettings,
                    enabled: true,
                    rain: 0.15,
                    library: 0,
                    fireplace: 0.5,
                  })
                }
                className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
              >
                Cozy Hearth
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeAmbientSettings({
                    ...ambientSettings,
                    enabled: false,
                  })
                }
                className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
              >
                Mute All
              </button>
            </div>
          </div>
        </div>
      )}
    </footer>
  );
};
