import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudRain,
  Download,
  Flame,
  Languages,
  Loader2,
  Mic,
  Minimize2,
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
import { resolveVoiceProfileBinding } from '../services/customizationStore';
import { formatPitchDisplay } from '../services/pitchShiftProcessor';
import { useAsyncActionLock } from '../utils/actionLock';
import type {
  AmbientSoundSettings,
  DockModuleConfig,
  SleepTimerOption,
  StudioTone,
  StudioVoiceCategory,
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
  studioCategory?: StudioVoiceCategory;
  studioTone?: StudioTone;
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
  studioCategory,
  studioTone,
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
  const [studioExpanded, setStudioExpanded] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const ambientPopoverRef = useRef<HTMLDivElement | null>(null);
  const ambientTriggerRef = useRef<HTMLButtonElement | null>(null);
  const studioDrawerRef = useRef<HTMLDivElement | null>(null);
  const studioTriggerRef = useRef<HTMLButtonElement | null>(null);
  const { runLocked, isPending } = useAsyncActionLock();

  useEffect(() => {
    if (!ambientOpen && !studioExpanded) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ambientOpen) {
        if (
          ambientPopoverRef.current?.contains(target) ||
          ambientTriggerRef.current?.contains(target)
        ) {
          return;
        }
        setAmbientOpen(false);
        return;
      }
      if (
        studioExpanded &&
        !studioDrawerRef.current?.contains(target) &&
        !studioTriggerRef.current?.contains(target)
      ) {
        setStudioExpanded(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (ambientOpen) {
          setAmbientOpen(false);
        } else if (studioExpanded) {
          setStudioExpanded(false);
        }
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [ambientOpen, studioExpanded]);

  const activePersona = personas.find((p) => p.id === personaId) || personas[0];
  const activeVoiceBinding = useMemo(
    () => (activePersona ? resolveVoiceProfileBinding(activePersona, studioCategory, studioTone) : null),
    [activePersona, studioCategory, studioTone]
  );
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

  if (dockCollapsed) {
    return (
      <footer className="relative shrink-0 w-full bg-[#FBF9F5] dark:bg-[#1B1815] border-t border-[#D6CEBE] dark:border-[#3A342E] px-3 sm:px-5 py-1.5 z-30">
        <div className="w-full max-w-[1160px] mx-auto flex items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              disabled={disabled}
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause audiobook' : 'Play audiobook'}
              className="w-8 h-8 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-45 text-[#FBF9F5] flex items-center justify-center shrink-0 cursor-pointer"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            </button>
            <span className="truncate font-serif font-medium text-[#1C1917] dark:text-[#F5F2EB]">
              {chapterTitle || 'Audiobook Ready'}
            </span>
            <span className="font-mono tabular-nums text-[11px] text-[#57534E] dark:text-[#B8B0A4] shrink-0">
              {displayCurrent}/{totalSentences}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setDockCollapsed(false)}
            aria-label="Expand audiobook controls"
            className="h-[30px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ChevronUp className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />
            Audio Bar
          </button>
        </div>
      </footer>
    );
  }

  return (
    <footer className="relative shrink-0 w-full bg-[#FBF9F5] dark:bg-[#1B1815] border-t border-[#D6CEBE] dark:border-[#3A342E] px-3 sm:px-5 py-2 space-y-1.5 z-30">
      {/* Collapsible Neural Voice Studio Drawer (expands cleanly above the pinned dock) */}
      {studioExpanded && (
        <div
          id="audiobook-studio-drawer"
          ref={studioDrawerRef}
          className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-[calc(100%-24px)] max-w-[920px] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] shadow-xl p-3 space-y-2.5 z-40"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E5DEC9] dark:border-[#2E2924]">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setStudioExpanded(false);
                  onOpenVoiceStudio();
                }}
                className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[11px] font-semibold text-[#9A3412] dark:text-[#EA580C] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Natural Voice Studio
              </button>

              {dockModules.showVoiceModeToggle && (
                <div className="flex items-center rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onChangeVoiceMode('neural')}
                    className={`h-[24px] px-2 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      voiceMode === 'neural'
                        ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    Natural
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeVoiceMode('system')}
                    className={`h-[24px] px-2 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      voiceMode === 'system'
                        ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    Device
                  </button>
                </div>
              )}

              {dockModules.showVoiceSelector && (
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <Mic className="w-3.5 h-3.5 text-[#78716C] shrink-0" />
                  {voiceMode === 'neural' ? (
                    <>
                      <select
                        aria-label="Select Natural Voice profile"
                        value={personaId}
                        onChange={(e) => onChangePersona(e.target.value)}
                        className="h-[28px] max-w-[225px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer truncate"
                      >
                        {personas.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      {activeVoiceBinding && (
                        <span className="text-[11px] font-medium text-[#78716C] dark:text-[#B8B0A4] whitespace-nowrap">
                          {activeVoiceBinding.roleProfile === 'teacher'
                            ? 'Teacher · Breaths'
                            : activeVoiceBinding.roleProfile === 'narrator'
                            ? 'Narrator · Deep'
                            : 'Balanced · Steady'}{' '}
                          · ID {activeVoiceBinding.neuralVoiceName}
                        </span>
                      )}
                    </>
                  ) : (
                    <select
                      aria-label="Device speech voice"
                      value={selectedVoiceURI}
                      onChange={(e) => onChangeVoiceURI(e.target.value)}
                      className="h-[28px] max-w-[205px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer truncate"
                    >
                      <option value="">
                        {`${langMeta.name} (${langMeta.speechLang.replace('-', '_')}) · Device`}
                      </option>
                      {availableVoices.map((v, idx) => (
                        <option key={`${v.voiceURI}::${v.lang}::${idx}`} value={v.voiceURI}>
                          {v.displayLabel}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setStudioExpanded(false)}
              aria-label="Close voice studio controls"
              className="h-[28px] w-[28px] rounded flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {showSlidersRow && (
            <div className="flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-2">
              {dockModules.showSpeed && (
                <div className="flex items-center gap-1.5 shrink-0" title="Adjusts reading pace only without changing voice pitch">
                  <span className="text-[10px] uppercase tracking-wider text-[#78716C] dark:text-[#B8B0A4] font-medium">
                    Speed
                  </span>
                  <AmberSlider
                    min={0.7}
                    max={1.35}
                    step={0.05}
                    value={Math.max(0.7, Math.min(1.35, rate))}
                    ariaLabel="Narration speed"
                    widthClass="w-20 sm:w-24"
                    onChange={onChangeRate}
                  />
                  <button
                    type="button"
                    onClick={() => onChangeRate(1.0)}
                    title="Reset Speed to 1.0x Normal"
                    className={`text-[11px] font-mono tabular-nums w-11 text-left cursor-pointer hover:underline ${
                      Math.abs(rate - 1.0) >= 0.02
                        ? 'text-[#9A3412] dark:text-[#FDBA74] font-semibold'
                        : 'text-[#1C1917] dark:text-[#F5F2EB]'
                    }`}
                  >
                    {Math.max(0.7, Math.min(1.35, rate)).toFixed(2).replace(/0$/, '')}x
                  </button>
                </div>
              )}

              {dockModules.showPitch && (
                <div className="flex items-center gap-1.5 shrink-0" title="Adjusts voice depth & tone only without changing speed">
                  <span className="text-[10px] uppercase tracking-wider text-[#78716C] dark:text-[#B8B0A4] font-medium">
                    Pitch
                  </span>
                  <AmberSlider
                    min={0.75}
                    max={1.25}
                    step={0.02}
                    value={Math.max(0.75, Math.min(1.25, pitch))}
                    ariaLabel="Voice pitch"
                    widthClass="w-20 sm:w-24"
                    onChange={onChangePitch}
                  />
                  <button
                    type="button"
                    onClick={() => onChangePitch(1.0)}
                    title="Reset Pitch to Normal"
                    className={`text-[11px] font-mono tabular-nums min-w-[48px] text-left cursor-pointer hover:underline ${
                      Math.abs(pitch - 1.0) >= 0.02
                        ? 'text-[#9A3412] dark:text-[#FDBA74] font-semibold'
                        : 'text-[#1C1917] dark:text-[#F5F2EB]'
                    }`}
                  >
                    {formatPitchDisplay(pitch)}
                  </button>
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
                    widthClass="w-20 sm:w-24"
                    onChange={onChangeVolume}
                  />
                  <span className="text-[11px] font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] w-9">
                    {Math.round(volume * 100)}%
                  </span>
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
                    className="h-[24px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[10px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-2.5 h-2.5 text-[#9A3412] dark:text-[#EA580C]" />
                    Normal
                  </button>
                )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E5DEC9] dark:border-[#2E2924] text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
            {dockModules.showSleepTimer && (
              <div className="flex items-center gap-1.5">
                <Clock className="w-3 h-3" />
                <select
                  aria-label="Sleep timer"
                  value={sleepOption}
                  onChange={(e) => onChangeSleepOption(e.target.value as SleepTimerOption)}
                  className="h-[28px] px-2 rounded border border-[#E5DEC9] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[11px] text-[#44403C] dark:text-[#D6CEBE] cursor-pointer"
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
                onClick={() => {
                  setStudioExpanded(false);
                  onOpenVoiceTranslator();
                }}
                className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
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
                className={`h-[28px] px-2.5 rounded border text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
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
                title="Offline mode active — cached Natural Voice clips & device voice keep playing continuously"
                className="h-[28px] px-2 rounded border border-[#9A3412]/40 dark:border-[#EA580C]/50 bg-[#9A3412]/10 text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <WifiOff className="w-3 h-3" aria-hidden="true" />
                <span>Offline · Device Voice</span>
              </span>
            )}

            {onCacheChapterOffline && isOnline && totalSentences > 0 && (
              <button
                type="button"
                disabled={offlineCachePct !== null || isPending('dock-offline-cache')}
                onClick={() => void runLocked('dock-offline-cache', () => onCacheChapterOffline(), { cooldownMs: 600 })}
                title="Pre-cache current chapter Natural Voice clips into local storage for seamless offline playback"
                className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-60 text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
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

            <button
              type="button"
              onClick={() => {
                setStudioExpanded(false);
                onOpenCustomize();
              }}
              title="Add or remove voices, languages, sleep presets, and dock controls"
              className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[11px] font-medium text-[#57534E] dark:text-[#D6CEBE] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3" />
              Add / Remove
            </button>
          </div>
        </div>
      )}

      {/* Line 1: Timeline Scrubber */}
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

      {/* Line 2: Uncluttered Pinned Transport & Neural Voice Studio Bar */}
      <div className="w-full max-w-[1160px] mx-auto flex items-center justify-between gap-2 overflow-x-auto no-scrollbar py-0.5">
        {/* Left/Center: Transport + Sentence Counter + Neural Voice Studio trigger */}
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0">
          <div className="flex items-center gap-0.5 shrink-0">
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
              className="h-[34px] px-3.5 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-40 text-[#FBF9F5] text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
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

          {dockModules.showCounter && (
            <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4] shrink-0">
              {displayCurrent}/{totalSentences}
            </span>
          )}

          {hasSeparateAudioResume && onResumeAudio && (
            <button
              type="button"
              onClick={onResumeAudio}
              title={audioResumeLabel || 'Resume previous audio position'}
              className="h-[32px] px-2.5 rounded-md border border-[#9A3412]/35 dark:border-[#EA580C]/45 bg-[#9A3412]/10 text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {audioResumeLabel || 'Resume Audio'}
            </button>
          )}
        </div>

        {/* Right: Neural Voice Studio + Collapsible Studio Controls + Audio Download + Minimize */}
        <div className="flex items-center gap-1.5 shrink-0">
          {dockModules.showPersona && activePersona && (
            <button
              type="button"
              onClick={onOpenVoiceStudio}
              aria-label="Open Natural Voice Studio"
              title="Open Natural Voice Studio"
              className="h-[32px] px-2.5 max-w-[190px] rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
              <span className="truncate">{activePersona.label}</span>
            </button>
          )}

          <button
            ref={studioTriggerRef}
            type="button"
            aria-expanded={studioExpanded}
            aria-controls="audiobook-studio-drawer"
            onClick={() => {
              setAmbientOpen(false);
              setStudioExpanded((v) => !v);
            }}
            title="Expand Natural Voice Studio speed, voice, sleep timer & ambient controls"
            className={`h-[32px] px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              studioExpanded
                ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74]'
                : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />
            <span className="hidden sm:inline">Natural Voice Studio</span>
            <span className="sm:hidden">Studio</span>
            {studioExpanded ? (
              <ChevronDown className="w-3 h-3" />
            ) : (
              <ChevronUp className="w-3 h-3" />
            )}
          </button>

          {dockModules.showAudioDownload && (
            <button
              type="button"
              disabled={disabled || totalSentences === 0 || downloadingAudioPct !== null || isPending('dock-audio-download')}
              onClick={() => void runLocked('dock-audio-download', () => onDownloadAudio(), { cooldownMs: 600 })}
              aria-busy={downloadingAudioPct !== null}
              className="h-[32px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-45 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {downloadingAudioPct !== null ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B45309]" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{downloadingAudioPct !== null ? `${downloadingAudioPct}%` : 'Audio'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setStudioExpanded(false);
              setAmbientOpen(false);
              setDockCollapsed(true);
            }}
            aria-label="Minimize audiobook bar for more reading space"
            title="Minimize audiobook bar"
            className="h-[32px] px-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-xs font-medium text-[#57534E] dark:text-[#D6CEBE] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Minimize</span>
          </button>
        </div>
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
