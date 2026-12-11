import React, { useMemo } from 'react';
import {
  ChevronDown,
  Clock,
  Download,
  Languages,
  Loader2,
  Mic,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import {
  estimateSentenceSeconds,
  type BrowserVoiceInfo,
} from '../services/audiobookEngine';
import type {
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
  disabled: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  onPrevSentence: () => void;
  onNextSentence: () => void;
  onSeekSentence: (index: number) => void;
  onChangeRate: (rate: number) => void;
  onChangePitch: (pitch: number) => void;
  onChangeVolume: (volume: number) => void;
  onChangePersona: (personaId: string) => void;
  onChangeVoiceMode: (mode: VoiceMode) => void;
  onChangeVoiceURI: (uri: string) => void;
  onChangeSleepOption: (option: SleepTimerOption) => void;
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
  disabled,
  onTogglePlay,
  onStop,
  onPrevSentence,
  onNextSentence,
  onSeekSentence,
  onChangeRate,
  onChangePitch,
  onChangeVolume,
  onChangePersona,
  onChangeVoiceMode,
  onChangeVoiceURI,
  onChangeSleepOption,
  onDownloadAudio,
  onOpenVoiceTranslator,
  onOpenVoiceStudio,
  onOpenCustomize,
}) => {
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
  const showUtilityRow =
    dockModules.showSleepTimer || dockModules.showVoiceTranslator;

  return (
    <footer className="shrink-0 w-full bg-[#FBF9F5] dark:bg-[#1B1815] border-t border-[#D6CEBE] dark:border-[#3A342E] px-3 sm:px-5 py-2 space-y-1.5 z-30">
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

      {/* Row 2: Neural Voice Studio · Speed, Pitch & Volume Sliders */}
      {showSlidersRow && (
        <div className="w-full max-w-[1160px] mx-auto flex flex-wrap items-center justify-center gap-x-4 sm:gap-x-6 gap-y-1">
          <button
            type="button"
            onClick={onOpenVoiceStudio}
            className="text-[10px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#EA580C] hover:underline whitespace-nowrap cursor-pointer"
          >
            Neural Voice Studio
          </button>
          {dockModules.showSpeed && (
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] uppercase tracking-wider text-[#78716C] dark:text-[#B8B0A4] font-medium">
                Speed
              </span>
              <AmberSlider
                min={0.5}
                max={2.0}
                step={0.05}
                value={rate}
                ariaLabel="Narration speed"
                widthClass="w-16 sm:w-20"
                onChange={onChangeRate}
              />
              <span className="text-[11px] font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] w-8">
                {rate.toFixed(1)}x
              </span>
            </div>
          )}

          {dockModules.showPitch && (
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] uppercase tracking-wider text-[#78716C] dark:text-[#B8B0A4] font-medium">
                Pitch
              </span>
              <AmberSlider
                min={0.5}
                max={1.5}
                step={0.05}
                value={pitch}
                ariaLabel="Voice pitch"
                widthClass="w-16 sm:w-20"
                onChange={onChangePitch}
              />
              <span className="text-[11px] font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] w-8">
                {pitch.toFixed(1)}x
              </span>
            </div>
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
    </footer>
  );
};
