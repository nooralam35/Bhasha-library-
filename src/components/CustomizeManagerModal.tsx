import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BatteryCharging,
  Clock,
  Globe,
  HardDrive,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { WORLD_LANGUAGES } from '../data/languages';
import {
  addCustomLanguage,
  addCustomPersona,
  addSleepMinutePreset,
  DEFAULT_VOICE_PERSONAS,
  removeLanguage,
  removePersona,
  removeSleepMinutePreset,
  resetAllCustomizations,
  restoreLanguage,
  restorePersona,
  resolveVoiceProfileBinding,
  updateDockModule,
  VALID_NEURAL_VOICE_MODELS,
  type BhashaCustomizationState,
} from '../services/customizationStore';
import {
  setPowerSaverUserMode,
  useResourceOptimizer,
  type PowerSaverUserMode,
} from '../services/resourceOptimizer';
import {
  clearCachedVoiceClips,
  clearTemporaryAppCaches,
  formatStorageBytes,
  inspectStorageUsage,
  pruneBookPdfStorage,
  type StorageUsageReport,
} from '../services/storageManager';
import type {
  DockModuleConfig,
  NeuralVoiceModel,
  StudioTone,
  StudioVoiceCategory,
} from '../types';

interface CustomizeManagerModalProps {
  open: boolean;
  state: BhashaCustomizationState;
  onClose: () => void;
  pendingSyncCount?: number;
  isSyncing?: boolean;
  canCloudSync?: boolean;
  onSyncNow?: () => Promise<void> | void;
  onStorageBooksChanged?: () => Promise<void> | void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type ManagerTab = 'controls' | 'voices' | 'languages' | 'sleep' | 'power';

const DOCK_CONTROL_LABELS: Array<{ key: keyof DockModuleConfig; label: string; desc: string }> = [
  { key: 'showTimeline', label: 'Progress & Scrubber Bar', desc: 'Elapsed time, chapter name & seek bar' },
  { key: 'showSpeed', label: 'Speed Control', desc: '0.5x – 2.0x narration speed slider' },
  { key: 'showVolume', label: 'Volume & Mute', desc: '0% – 100% loudness slider & mute button' },
  { key: 'showPersona', label: 'Voice Persona Picker', desc: 'Select female/male narrator style' },
  { key: 'showVoiceModeToggle', label: 'Natural Voice Badge', desc: 'Display 100% Natural Voices indicator' },
  { key: 'showVoiceSelector', label: 'Natural Voice Dropdown', desc: 'Pick from the 23 natural voice profiles' },
  { key: 'showCounter', label: 'Sentence Counter', desc: 'Show active sentence index (e.g. 13/23)' },
  { key: 'showAudioDownload', label: 'Audio MP3 Download', desc: 'Download chapter narration as MP3' },
  { key: 'showSleepTimer', label: 'Sleep Timer', desc: 'Auto-pause after N minutes or chapter' },
  { key: 'showVoiceTranslator', label: 'Voice Translator Button', desc: 'Open all-language speech translator' },
  { key: 'showAmbientMixer', label: 'Ambient Sound Mixer', desc: 'Layer rain, library murmur & fireplace crackle' },
];

export const CustomizeManagerModal: React.FC<CustomizeManagerModalProps> = ({
  open,
  state,
  onClose,
  pendingSyncCount = 0,
  isSyncing = false,
  canCloudSync = false,
  onSyncNow,
  onStorageBooksChanged,
  onNotify,
}) => {
  const [tab, setTab] = useState<ManagerTab>('controls');
  const { state: optimizerState } = useResourceOptimizer();
  const [storageReport, setStorageReport] = useState<StorageUsageReport | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [cleaningAction, setCleaningAction] = useState<string | null>(null);

  const refreshStorageReport = useCallback(async () => {
    setStorageLoading(true);
    try {
      const report = await inspectStorageUsage();
      setStorageReport(report);
    } finally {
      setStorageLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && tab === 'power') {
      void refreshStorageReport();
    }
  }, [open, tab, refreshStorageReport]);

  // Add Voice Persona form state
  const [pName, setPName] = useState('');
  const [pRole, setPRole] = useState('Natural');
  const [pGender, setPGender] = useState<'female' | 'male'>('female');
  const [pCategory, setPCategory] = useState<StudioVoiceCategory>('narrator');
  const [pTone, setPTone] = useState<StudioTone>('balanced');
  const [pNeuralVoice, setPNeuralVoice] = useState<NeuralVoiceModel | 'auto'>('auto');
  const [pRate, setPRate] = useState(1.0);

  // Add Language form state
  const [lName, setLName] = useState('');
  const [lNative, setLNative] = useState('');
  const [lCode, setLCode] = useState('');
  const [lSpeech, setLSpeech] = useState('');
  const [lRtl, setLRtl] = useState(false);
  const [langFilter, setLangFilter] = useState('');

  // Add Sleep Preset state
  const [sleepMinInput, setSleepMinInput] = useState('20');

  const hiddenPersonaSet = useMemo(() => new Set(state.hiddenPersonaIds), [state.hiddenPersonaIds]);
  const hiddenLangSet = useMemo(() => new Set(state.hiddenLanguageCodes), [state.hiddenLanguageCodes]);

  const filteredBuiltInLanguages = useMemo(() => {
    const q = langFilter.trim().toLowerCase();
    if (!q) return WORLD_LANGUAGES.slice(0, 45);
    return WORLD_LANGUAGES.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.label.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q)
    );
  }, [langFilter]);

  if (!open) return null;

  const handleCreatePersona = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = pName.trim();
    if (!cleanName) return;
    const genderLabel = pGender === 'female' ? 'Female' : 'Male';
    const roleLabel = pRole.trim() || 'Narrator';
    const resolved = resolveVoiceProfileBinding({
      id: `draft-${cleanName.toLowerCase()}`,
      label: `${cleanName} · ${genderLabel} · ${roleLabel}`,
      gender: pGender,
      studioCategory: pCategory,
      defaultTone: pTone,
      neuralVoiceName: pNeuralVoice === 'auto' ? undefined : pNeuralVoice,
      pitchOffset: 0,
      rateMultiplier: pRate,
    });
    addCustomPersona({
      name: cleanName,
      roleTag: `${genderLabel} · ${roleLabel}`,
      label: `${cleanName} · ${genderLabel} · ${roleLabel}`,
      studioCategory: resolved.category,
      defaultTone: resolved.tone,
      neuralVoiceName: resolved.neuralVoiceName,
      fallbackVoiceName: resolved.fallbackVoiceName,
      modulationStyle: resolved.modulationStyle,
      gender: pGender,
      pitchOffset: 0,
      rateMultiplier: pRate,
      defaultPitch: 1.0,
      defaultVolume: 1.0,
    });
    setPName('');
  };

  const handleCreateLanguage = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = lName.trim();
    const cleanCode = lCode.trim().toLowerCase();
    if (!cleanName || !cleanCode) return;
    const native = lNative.trim();
    addCustomLanguage({
      code: cleanCode,
      name: cleanName,
      label: native ? `${cleanName} (${native})` : cleanName,
      shortLabel: native || cleanName,
      speechLang: lSpeech.trim() || `${cleanCode}-${cleanCode.toUpperCase()}`,
      rtl: lRtl,
      ocrLang: 'eng',
    });
    setLName('');
    setLNative('');
    setLCode('');
    setLSpeech('');
    setLRtl(false);
  };

  const handleCreateSleepPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(sleepMinInput);
    if (!Number.isNaN(n) && n >= 1 && n <= 360) {
      addSleepMinutePreset(n);
      setSleepMinInput('');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="customize-manager-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/55 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88dvh] flex flex-col overflow-hidden rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-[#9A3412] dark:text-[#EA580C]">
              Modular Feature &amp; Extension Manager
            </p>
            <h2 id="customize-manager-title" className="font-serif text-lg font-bold truncate">
              Add or Remove Voices, Languages &amp; Controls
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={resetAllCustomizations}
              className="h-[32px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close manager"
              className="w-8 h-8 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-5 border-b border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] text-xs font-medium shrink-0">
          {(
            [
              { id: 'controls', label: 'Controls', icon: SlidersHorizontal },
              { id: 'voices', label: 'Voices', icon: Sparkles },
              { id: 'languages', label: 'Languages', icon: Globe },
              { id: 'sleep', label: 'Timers', icon: Clock },
              { id: 'power', label: 'Power & Data', icon: BatteryCharging },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`h-[38px] px-1.5 border-b-2 inline-flex items-center justify-center gap-1 cursor-pointer truncate ${
                  active
                    ? 'border-[#9A3412] text-[#1C1917] dark:text-[#F5F2EB] font-semibold'
                    : 'border-transparent text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === 'controls' && (
            <div className="space-y-2">
              <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
                Toggle any control on or off to remove clutter or add modules back to the bottom player dock at any time.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {DOCK_CONTROL_LABELS.map((item) => {
                  const enabled = state.dockModules[item.key];
                  return (
                    <label
                      key={item.key}
                      className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-start gap-2.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={(e) => updateDockModule(item.key, e.target.checked)}
                        className="mt-0.5 rounded border-[#D6CEBE] accent-[#B45309]"
                      />
                      <div className="min-w-0 text-xs">
                        <div className="font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                          {item.desc}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'voices' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreatePersona}
                className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] space-y-3"
              >
                <p className="text-xs font-semibold flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-[#9A3412]" />
                  Add New Custom Voice Persona
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    placeholder="Voice name (e.g. Ananya)"
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
                  />
                  <input
                    type="text"
                    value={pRole}
                    onChange={(e) => setPRole(e.target.value)}
                    placeholder="Tone / role (e.g. News, Calm)"
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
                  />
                  <select
                    value={pGender}
                    onChange={(e) => setPGender(e.target.value as 'female' | 'male')}
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
                  >
                    <option value="female">Female Voice</option>
                    <option value="male">Male Voice</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    aria-label="Voice style"
                    value={pCategory}
                    onChange={(e) => {
                      const nextCat = e.target.value as StudioVoiceCategory;
                      setPCategory(nextCat);
                      if (nextCat === 'teacher') setPTone('teacher');
                      else if (nextCat === 'energetic') setPTone('balanced');
                    }}
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
                  >
                    <option value="teacher">Style: Teacher</option>
                    <option value="narrator">Style: Narrator</option>
                    <option value="energetic">Style: Energetic</option>
                  </select>
                  <select
                    aria-label="Voice tone"
                    value={pTone}
                    onChange={(e) => setPTone(e.target.value as StudioTone)}
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
                  >
                    <option value="teacher">Tone: Teacher</option>
                    <option value="balanced">Tone: Balanced</option>
                    <option value="calm">Tone: Calm</option>
                  </select>
                  <select
                    aria-label="Natural voice profile"
                    value={pNeuralVoice}
                    onChange={(e) => setPNeuralVoice(e.target.value as NeuralVoiceModel | 'auto')}
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
                  >
                    <option value="auto">Natural Profile: Auto</option>
                    {VALID_NEURAL_VOICE_MODELS.map((model) => (
                      <option key={model} value={model}>
                        Profile: {model}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <label className="flex items-center gap-2">
                    <span className="text-[#57534E] dark:text-[#B8B0A4]">Speed Multiplier:</span>
                    <input
                      type="number"
                      min={0.7}
                      max={1.4}
                      step={0.02}
                      value={pRate}
                      onChange={(e) => setPRate(Number(e.target.value))}
                      className="w-16 h-[30px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] font-mono text-xs"
                    />
                  </label>

                  <button
                    type="submit"
                    className="ml-auto h-[34px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Voice
                  </button>
                </div>
              </form>

              <div className="space-y-1.5">
                {[...DEFAULT_VOICE_PERSONAS, ...state.customPersonas].map((p) => {
                  const isHidden = hiddenPersonaSet.has(p.id);
                  const binding = resolveVoiceProfileBinding(p);
                  return (
                    <div
                      key={p.id}
                      className="px-3 py-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className={`font-medium ${isHidden ? 'line-through opacity-50' : ''}`}>
                          {p.label}
                        </span>
                        <span className="ml-2 font-mono text-[11px] text-[#78716C]">
                          {binding.neuralVoiceName} · {binding.tone} · Natural · {binding.rateMultiplier}x
                        </span>
                      </div>

                      {isHidden ? (
                        <button
                          type="button"
                          onClick={() => restorePersona(p.id)}
                          className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] font-medium cursor-pointer"
                        >
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => removePersona(p.id)}
                          className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] text-[#9A3412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'languages' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreateLanguage}
                className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] space-y-3"
              >
                <p className="text-xs font-semibold flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-[#9A3412]" />
                  Add Any New / Custom Language
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={lName}
                    onChange={(e) => setLName(e.target.value)}
                    placeholder="Language name (e.g. Awadhi)"
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
                  />
                  <input
                    type="text"
                    value={lNative}
                    onChange={(e) => setLNative(e.target.value)}
                    placeholder="Native script (e.g. अवधी)"
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
                  />
                  <input
                    type="text"
                    required
                    value={lCode}
                    onChange={(e) => setLCode(e.target.value)}
                    placeholder="ISO code (e.g. hi, es, ur, ar)"
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={lSpeech}
                    onChange={(e) => setLSpeech(e.target.value)}
                    placeholder="Speech locale (e.g. hi-IN)"
                    className="h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs font-mono"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={lRtl}
                      onChange={(e) => setLRtl(e.target.checked)}
                      className="rounded border-[#D6CEBE] accent-[#B45309]"
                    />
                    Right-to-Left (RTL) script
                  </label>
                  <button
                    type="submit"
                    className="h-[34px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Language
                  </button>
                </div>
              </form>

              <input
                type="search"
                value={langFilter}
                onChange={(e) => setLangFilter(e.target.value)}
                placeholder="Filter languages to hide or restore…"
                className="w-full h-[34px] px-3 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] text-xs"
              />

              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {[...state.customLanguages, ...filteredBuiltInLanguages].map((lang) => {
                  const isHidden = hiddenLangSet.has(lang.code);
                  return (
                    <div
                      key={`mgr-lang-${lang.code}`}
                      className="px-3 py-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 truncate">
                        <span className={`font-medium ${isHidden ? 'line-through opacity-50' : ''}`}>
                          {lang.label}
                        </span>
                        <span className="ml-2 font-mono text-[11px] text-[#78716C]">
                          {lang.code} · {lang.speechLang}
                        </span>
                      </div>
                      {isHidden ? (
                        <button
                          type="button"
                          onClick={() => restoreLanguage(lang.code)}
                          className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] font-medium shrink-0 cursor-pointer"
                        >
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => removeLanguage(lang.code)}
                          className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] text-[#9A3412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'sleep' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreateSleepPreset}
                className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] flex flex-wrap items-center gap-2"
              >
                <label className="text-xs font-medium">Add Custom Timer (minutes):</label>
                <input
                  type="number"
                  min={1}
                  max={360}
                  value={sleepMinInput}
                  onChange={(e) => setSleepMinInput(e.target.value)}
                  className="w-24 h-[34px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] text-xs font-mono"
                />
                <button
                  type="submit"
                  className="h-[34px] px-3.5 rounded-md bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Timer
                </button>
              </form>

              <div className="flex flex-wrap gap-2">
                {state.sleepMinutes.map((mins) => (
                  <div
                    key={mins}
                    className="h-[34px] pl-3 pr-2 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] inline-flex items-center gap-2 text-xs font-mono"
                  >
                    <span>Sleep: {mins} min</span>
                    <button
                      type="button"
                      onClick={() => removeSleepMinutePreset(mins)}
                      aria-label={`Remove ${mins} minute timer`}
                      className="p-1 rounded hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] text-[#9A3412] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'power' && (
            <div className="space-y-4">
              {/* Power Saving Mode */}
              <div className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <BatteryCharging className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />
                    <span>Battery &amp; Low-Data Power Saving Mode</span>
                  </div>
                  <span className="text-[11px] font-mono text-[#57534E] dark:text-[#B8B0A4]">
                    {optimizerState.powerSaverActive
                      ? `Active (${optimizerState.powerSaverReason.replace('-', ' ')})`
                      : 'Standard'}
                  </span>
                </div>
                <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                  Automatically cuts background prefetching, lowers PDF canvas GPU scaling, pauses visual animations, and extends sync intervals during low battery or 2G/3G networks without altering reading or narration quality.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'auto', label: 'Auto (Recommended)' },
                      { id: 'on', label: 'Always On' },
                      { id: 'off', label: 'Off' },
                    ] as Array<{ id: PowerSaverUserMode; label: string }>
                  ).map((opt) => {
                    const selected = optimizerState.userMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPowerSaverUserMode(opt.id)}
                        className={`h-[34px] px-2 rounded-md border text-xs font-medium cursor-pointer ${
                          selected
                            ? 'border-[#9A3412] bg-[#B45309] text-[#FBF9F5]'
                            : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Network & Smart Sync Status */}
              <div className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5 text-xs">
                  <div className="font-semibold flex items-center gap-1.5">
                    {optimizerState.isOnline ? (
                      <Wifi className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />
                    ) : (
                      <WifiOff className="w-3.5 h-3.5 text-[#9A3412]" />
                    )}
                    <span>
                      {optimizerState.isOnline
                        ? `Online${optimizerState.effectiveType !== 'unknown' ? ` · ${optimizerState.effectiveType.toUpperCase()}` : ''}${optimizerState.saveData ? ' · Data Saver' : ''}`
                        : 'Offline — Saved books, PDFs & audio ready'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                    {pendingSyncCount > 0
                      ? `${pendingSyncCount} offline update${pendingSyncCount === 1 ? '' : 's'} queued for automatic sync`
                      : 'All reading progress, bookmarks & settings are up to date locally'}
                    {optimizerState.batterySupported && optimizerState.batteryLevel !== null
                      ? ` · Battery ${Math.round(optimizerState.batteryLevel * 100)}%${optimizerState.batteryCharging ? ' (Charging)' : ''}`
                      : ''}
                  </div>
                </div>
                {canCloudSync && onSyncNow && (
                  <button
                    type="button"
                    disabled={!optimizerState.isOnline || isSyncing}
                    onClick={() => void onSyncNow()}
                    className="h-[32px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    {isSyncing ? 'Syncing…' : 'Sync Now'}
                  </button>
                )}
              </div>

              {/* Storage & Safe Cache Management */}
              <div className="p-3.5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold flex items-center gap-1.5">
                    <HardDrive className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />
                    <span>Offline Storage &amp; Cache Management</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void refreshStorageReport()}
                    disabled={storageLoading}
                    className="text-[11px] font-medium text-[#9A3412] dark:text-[#EA580C] hover:underline cursor-pointer"
                  >
                    {storageLoading ? 'Calculating…' : 'Refresh'}
                  </button>
                </div>

                {storageReport && (
                  <div className="space-y-2.5 text-xs">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="p-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#201D1A]">
                        <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">Books ({storageReport.bookCount})</div>
                        <div className="font-mono font-semibold">
                          {formatStorageBytes(storageReport.booksTextBytes + storageReport.booksPdfBytes)}
                        </div>
                      </div>
                      <div className="p-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#201D1A]">
                        <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                          Translations ({storageReport.translationEntries})
                        </div>
                        <div className="font-mono font-semibold">
                          {formatStorageBytes(storageReport.translationBytes)}
                        </div>
                      </div>
                      <div className="p-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#201D1A]">
                        <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                          Audio Clips ({storageReport.audioClipCount})
                        </div>
                        <div className="font-mono font-semibold">
                          {formatStorageBytes(storageReport.audioBytes)}
                        </div>
                      </div>
                      <div className="p-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/50 dark:bg-[#201D1A]">
                        <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                          Temp Cache ({storageReport.tempCacheEntries})
                        </div>
                        <div className="font-mono font-semibold">
                          {formatStorageBytes(storageReport.tempCacheBytes)}
                        </div>
                      </div>
                    </div>

                    {storageReport.browserQuotaBytes && storageReport.browserUsageBytes !== null && (
                      <div className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                        Device quota used: {formatStorageBytes(storageReport.browserUsageBytes)} of{' '}
                        {formatStorageBytes(storageReport.browserQuotaBytes)}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={cleaningAction !== null}
                        onClick={async () => {
                          setCleaningAction('temp');
                          try {
                            const res = await clearTemporaryAppCaches();
                            await refreshStorageReport();
                            onNotify?.(
                              `Cleared ${res.clearedIdbEntries} temporary cache entries. Books, progress & bookmarks preserved.`,
                              'success'
                            );
                          } finally {
                            setCleaningAction(null);
                          }
                        }}
                        className="h-[32px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-[#9A3412]" />
                        {cleaningAction === 'temp'
                          ? 'Cleaning…'
                          : 'Clear Temporary Cache (Keep Books)'}
                      </button>

                      <button
                        type="button"
                        disabled={cleaningAction !== null || storageReport.audioClipCount === 0}
                        onClick={async () => {
                          setCleaningAction('audio');
                          try {
                            const res = await clearCachedVoiceClips();
                            await refreshStorageReport();
                            onNotify?.(`Cleared ${res.clearedClips} cached audio clips.`, 'success');
                          } finally {
                            setCleaningAction(null);
                          }
                        }}
                        className="h-[32px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] disabled:opacity-50 cursor-pointer"
                      >
                        Clear Cached Audio ({storageReport.audioClipCount})
                      </button>
                    </div>

                    {storageReport.bookPdfDetails.some((b) => b.hasTextChapters) && (
                      <div className="pt-2 space-y-1.5 border-t border-[#D6CEBE]/60 dark:border-[#3A342E]/60">
                        <div className="text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4]">
                          Large Cached PDF Binaries (free copy without deleting readable book chapters or progress):
                        </div>
                        <div className="space-y-1 max-h-36 overflow-y-auto">
                          {storageReport.bookPdfDetails
                            .filter((b) => b.hasTextChapters)
                            .map((item) => (
                              <div
                                key={item.id}
                                className="px-2.5 py-1.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-between gap-2 text-xs"
                              >
                                <span className="truncate">{item.title}</span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                                    {formatStorageBytes(item.pdfBytes)}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={cleaningAction !== null}
                                    onClick={async () => {
                                      setCleaningAction(`pdf:${item.id}`);
                                      try {
                                        const removed = await pruneBookPdfStorage(item.id);
                                        if (removed) {
                                          await onStorageBooksChanged?.();
                                          await refreshStorageReport();
                                          onNotify?.(
                                            `Freed PDF binary for “${item.title}” while preserving extracted chapters & progress.`,
                                            'success'
                                          );
                                        }
                                      } finally {
                                        setCleaningAction(null);
                                      }
                                    }}
                                    className="h-[26px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] text-[#9A3412] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] cursor-pointer"
                                  >
                                    Free PDF Copy
                                  </button>
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
