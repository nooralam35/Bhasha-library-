import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  Languages,
  Loader2,
  Play,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { speakPhraseOnce, stopPhraseAudio, unlockAudioPlayback } from '../services/audiobookEngine';
import { resolveVoiceProfileBinding } from '../services/customizationStore';
import { translateParagraphsAligned } from '../services/translator';
import type {
  LanguageOption,
  StudioTone,
  StudioVoiceCategory,
  TranslationMode,
  VoiceMode,
  VoicePersona,
} from '../types';

type StudioFilterChip =
  | 'All'
  | 'Hindi'
  | 'Urdu'
  | 'Arabic'
  | 'Teacher'
  | 'Balanced'
  | 'Narrator'
  | 'Energetic'
  | 'Female'
  | 'Male'
  | 'Expressive'
  | 'Natural'
  | 'Calm'
  | 'Deep';

const FILTER_CHIPS: StudioFilterChip[] = [
  'All',
  'Hindi',
  'Urdu',
  'Arabic',
  'Teacher',
  'Balanced',
  'Narrator',
  'Energetic',
  'Female',
  'Male',
  'Expressive',
  'Natural',
  'Calm',
  'Deep',
];

function getPersonaDisplayName(p: VoicePersona): string {
  if (p.name) return p.name;
  return p.label.split('·')[0].trim() || 'Voice';
}

function getPersonaRoleTag(p: VoicePersona): string {
  if (p.roleTag) return p.roleTag;
  const parts = p.label.split('·').map((s) => s.trim());
  return parts.slice(1).join(' · ') || (p.gender === 'female' ? 'Female' : 'Male');
}

function formatPitchLabel(val: number): string {
  const rounded2 = Math.round(val * 100) / 100;
  return Math.round(rounded2 * 10) === rounded2 * 10 ? rounded2.toFixed(1) : rounded2.toFixed(2);
}

function buildTestPhrase(persona: VoicePersona, activeLangCode: string): { text: string; lang: string } {
  const name = getPersonaDisplayName(persona);
  if (persona.preferredLangCode === 'ur') {
    return {
      text: `السلام علیکم، میں ${name} ہوں۔ آج ہم اس کتاب کا مطالعہ واضح، سادہ اور فطری آواز میں کریں گے۔`,
      lang: 'ur',
    };
  }
  if (persona.preferredLangCode === 'ar') {
    return {
      text: `أهلاً بكم، أنا ${name}. سنقرأ معاً هذا الكتاب بصوت واضح وإلقاء عربي فصيح.`,
      lang: 'ar',
    };
  }
  const isHindiStudioVoice = Boolean(persona.tags?.includes('Hindi'));
  if (activeLangCode === 'hi' || (isHindiStudioVoice && (!activeLangCode || activeLangCode === 'en'))) {
    const verbEnding = persona.gender === 'female' ? 'सुनाऊँगी' : 'सुनाऊँगा';
    return {
      text: `नमस्ते, मैं ${name} हूँ। मैं आपको यह किताब बिल्कुल सरल, शांत और स्वाभाविक अंदाज़ में समझाकर पढ़कर ${verbEnding}।`,
      lang: 'hi',
    };
  }
  const langMeta = findWorldLanguage(activeLangCode || 'en');
  return {
    text: `Hello, I am ${name}. Let me read and explain this chapter clearly with a calm, natural human rhythm.`,
    lang: langMeta.code || 'en',
  };
}

export interface NeuralVoiceStudioModalProps {
  open: boolean;
  personas: VoicePersona[];
  selectedPersonaId: string;
  studioCategory: StudioVoiceCategory;
  studioTone: StudioTone;
  autoTone: boolean;
  voiceMode: VoiceMode;
  rate: number;
  activeSpeechLangCode: string;
  languages: LanguageOption[];
  targetLang: string;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  onClose: () => void;
  onApplySelection: (payload: {
    persona: VoicePersona;
    category: StudioVoiceCategory;
    tone: StudioTone;
    autoTone: boolean;
    paceOverride?: number;
  }) => void;
  onListenWithPersona: (payload: {
    persona: VoicePersona;
    category: StudioVoiceCategory;
    tone: StudioTone;
    autoTone: boolean;
    paceOverride?: number;
  }) => void;
  onPauseMainPlayback: () => void;
  onOpenFullTextConverter: () => void;
}

export const NeuralVoiceStudioModal: React.FC<NeuralVoiceStudioModalProps> = ({
  open,
  personas,
  selectedPersonaId,
  studioCategory,
  studioTone,
  autoTone,
  voiceMode,
  rate,
  activeSpeechLangCode,
  languages,
  targetLang,
  translationMode,
  keepTechTerms,
  onClose,
  onApplySelection,
  onListenWithPersona,
  onPauseMainPlayback,
  onOpenFullTextConverter,
}) => {
  const [topTab, setTopTab] = useState<'voices' | 'converter'>('voices');
  const [draftPersonaId, setDraftPersonaId] = useState<string>(selectedPersonaId);
  const [draftCategory, setDraftCategory] = useState<StudioVoiceCategory>(studioCategory);
  const [draftTone, setDraftTone] = useState<StudioTone>(studioTone);
  const [draftAutoTone, setDraftAutoTone] = useState<boolean>(autoTone);
  const [draftPaceOverride, setDraftPaceOverride] = useState<number | undefined>(undefined);
  const [activeFilter, setActiveFilter] = useState<StudioFilterChip>('All');
  const [testingPersonaId, setTestingPersonaId] = useState<string | null>(null);

  // Embedded Quick Text Converter state
  const [convInput, setConvInput] = useState<string>('');
  const [convOutput, setConvOutput] = useState<string>('');
  const [convTargetLang, setConvTargetLang] = useState<string>(targetLang || 'hi');
  const [convLoading, setConvLoading] = useState<boolean>(false);
  const [convSpeaking, setConvSpeaking] = useState<boolean>(false);
  const convAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setTopTab('voices');
      setDraftPersonaId(selectedPersonaId);
      setDraftCategory(studioCategory);
      setDraftTone(studioTone);
      setDraftAutoTone(autoTone);
      setDraftPaceOverride(undefined);
      setConvTargetLang(targetLang || 'hi');
    } else {
      convAbortRef.current?.abort();
      stopPhraseAudio();
      setTestingPersonaId(null);
      setConvSpeaking(false);
    }
  }, [open, selectedPersonaId, studioCategory, studioTone, autoTone, targetLang]);

  const filteredPersonas = useMemo(() => {
    if (activeFilter === 'All') return personas;
    return personas.filter((p) => {
      const f = activeFilter.toLowerCase();
      if (f === 'female') return p.gender === 'female';
      if (f === 'male') return p.gender === 'male';
      const binding = resolveVoiceProfileBinding(p);
      if (binding.category === f || binding.tone === f) return true;
      const tags = (p.tags || []).map((t) => t.toLowerCase());
      const role = getPersonaRoleTag(p).toLowerCase();
      return tags.includes(f) || role.includes(f);
    });
  }, [personas, activeFilter]);

  const activePersona = useMemo(
    () =>
      personas.find((p) => p.id === draftPersonaId) ||
      personas.find((p) => p.id === 'meera') ||
      personas[0],
    [personas, draftPersonaId]
  );

  if (!open || !activePersona) return null;

  const activeName = getPersonaDisplayName(activePersona);
  const activeBinding = resolveVoiceProfileBinding(activePersona, draftCategory, draftTone);
  const effectivePreviewRate =
    typeof draftPaceOverride === 'number'
      ? draftPaceOverride
      : draftCategory === 'teacher' && studioCategory !== 'teacher'
      ? 0.9
      : draftCategory !== 'teacher' && studioCategory === 'teacher' && rate === 0.9
      ? 1.0
      : rate;

  const handleSelectPersonaCard = (persona: VoicePersona) => {
    const binding = resolveVoiceProfileBinding(persona);
    setDraftPersonaId(persona.id);
    setDraftCategory(binding.category);
    setDraftTone(binding.tone);
    setDraftPaceOverride(undefined);
  };

  const handleTestPersona = async (persona: VoicePersona) => {
    if (testingPersonaId === persona.id) {
      stopPhraseAudio();
      setTestingPersonaId(null);
      return;
    }

    unlockAudioPlayback();
    onPauseMainPlayback();
    stopPhraseAudio();
    setTestingPersonaId(persona.id);

    const isCurrentDraft = persona.id === activePersona.id;
    const binding = isCurrentDraft
      ? resolveVoiceProfileBinding(persona, draftCategory, draftTone)
      : resolveVoiceProfileBinding(persona);

    const { text, lang } = buildTestPhrase(persona, activeSpeechLangCode || targetLang || 'en');
    const previewPace = isCurrentDraft
      ? effectivePreviewRate
      : binding.category === 'teacher'
      ? 0.9
      : rate === 0.9
      ? binding.defaultPace
      : rate;

    await speakPhraseOnce(text, lang, previewPace, voiceMode, {
      pitch: binding.pitch,
      volume: binding.volume,
      persona,
      studioCategory: binding.category,
      studioTone: binding.tone,
      autoTone: draftAutoTone,
      onEnd: () => {
        setTestingPersonaId((curr) => (curr === persona.id ? null : curr));
      },
    });
  };

  const handleDone = () => {
    stopPhraseAudio();
    setTestingPersonaId(null);
    onApplySelection({
      persona: activePersona,
      category: draftCategory,
      tone: draftTone,
      autoTone: draftAutoTone,
      paceOverride: draftPaceOverride,
    });
    onClose();
  };

  const handleListenNow = () => {
    stopPhraseAudio();
    setTestingPersonaId(null);
    onListenWithPersona({
      persona: activePersona,
      category: draftCategory,
      tone: draftTone,
      autoTone: draftAutoTone,
      paceOverride: draftPaceOverride,
    });
  };

  const handleQuickConvert = async (speakAfter = true) => {
    const trimmed = convInput.trim();
    if (!trimmed) return;
    convAbortRef.current?.abort();
    const controller = new AbortController();
    convAbortRef.current = controller;
    setConvLoading(true);
    try {
      const paras = trimmed.split(/\n{2,}/);
      const out = await translateParagraphsAligned(
        paras,
        'auto',
        convTargetLang,
        () => {},
        controller.signal,
        { mode: translationMode, keepTechTerms }
      );
      if (controller.signal.aborted) return;
      const joined = out.join('\n\n').trim();
      setConvOutput(joined);
      setConvLoading(false);
      if (speakAfter && joined) {
        unlockAudioPlayback();
        onPauseMainPlayback();
        setConvSpeaking(true);
        await speakPhraseOnce(joined, convTargetLang, effectivePreviewRate, voiceMode, {
          pitch: activeBinding.pitch,
          volume: activeBinding.volume,
          persona: activePersona,
          studioCategory: draftCategory,
          studioTone: draftTone,
          autoTone: draftAutoTone,
          onEnd: () => setConvSpeaking(false),
        });
      }
    } catch {
      setConvLoading(false);
      setConvSpeaking(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="neural-voice-studio-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/55 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[92dvh] sm:max-h-[88dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-xl border-t sm:border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1E1B18] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Bottom-Sheet Handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0" aria-hidden="true">
          <div className="w-10 h-1 rounded-full bg-[#D6CEBE] dark:bg-[#3A342E]" />
        </div>

        {/* Modal Header */}
        <div className="px-4 py-2.5 sm:py-3 border-b border-[#E5DEC9] dark:border-[#2E2924] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="neural-voice-studio-title"
              className="text-base sm:text-lg font-semibold text-[#1C1917] dark:text-[#F5F2EB] truncate"
            >
              Neural Voice Studio
            </h2>
            <p className="text-xs text-[#9A3412] dark:text-[#EA580C] truncate">
              Natural Studio Voices · Original Human Voices
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Neural Voice Studio"
            className="w-8 h-8 rounded-md flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Top Switcher: Original Voices | Text Converter */}
        <div className="px-4 pt-2.5 pb-2 border-b border-[#E5DEC9] dark:border-[#2E2924] shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#EFECE6] dark:bg-[#141210] border border-[#E5DEC9] dark:border-[#2E2924]">
            <button
              type="button"
              onClick={() => setTopTab('voices')}
              className={`h-[34px] px-3 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                topTab === 'voices'
                  ? 'bg-[#FBF9F5] dark:bg-[#27231F] text-[#1C1917] dark:text-[#F5F2EB] shadow-xs'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
              }`}
            >
              <AudioLines className="w-3.5 h-3.5" />
              Original Voices
            </button>

            <button
              type="button"
              onClick={() => setTopTab('converter')}
              className={`h-[34px] px-3 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                topTab === 'converter'
                  ? 'bg-[#FBF9F5] dark:bg-[#27231F] text-[#1C1917] dark:text-[#F5F2EB] shadow-xs'
                  : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              Text Converter
            </button>
          </div>
        </div>

        {/* Scrollable Content Body (keeps mobile bottom sheet smoothly scrollable end-to-end) */}
        {topTab === 'voices' ? (
          <div className="flex-1 overflow-y-auto overscroll-contain">
            <div className="px-4 pt-2.5 pb-2 space-y-2.5 border-b border-[#E5DEC9] dark:border-[#2E2924]">
              {/* Style Tabs: Teacher | Narrator | Energetic */}
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#EFECE6] dark:bg-[#141210] border border-[#E5DEC9] dark:border-[#2E2924]">
                {(
                  [
                    { id: 'teacher', label: 'Teacher' },
                    { id: 'narrator', label: 'Narrator' },
                    { id: 'energetic', label: 'Energetic' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setDraftCategory(cat.id);
                      if (cat.id === 'teacher') setDraftTone('teacher');
                      else if (cat.id === 'narrator') setDraftTone('calm');
                      else setDraftTone('balanced');
                    }}
                    className={`h-[34px] px-2 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      draftCategory === cat.id
                        ? 'bg-[#FBF9F5] dark:bg-[#27231F] text-[#1C1917] dark:text-[#F5F2EB] shadow-xs'
                        : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917]'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* Tone Selector Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-[#78716C] dark:text-[#B8B0A4] mr-0.5">Tone:</span>
                  {(
                    [
                      { id: 'calm', label: 'Calm' },
                      { id: 'balanced', label: 'Balanced' },
                      { id: 'teacher', label: 'Teacher' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDraftTone(t.id)}
                      className={`h-[28px] px-2.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                        draftTone === t.id
                          ? 'bg-[#B45309] text-[#FBF9F5]'
                          : 'bg-[#F3EFE6] dark:bg-[#27231F] text-[#44403C] dark:text-[#D6CEBE] hover:bg-[#EBE6DF]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setDraftAutoTone((v) => !v)}
                  title="Adapts natural inflection for headings, questions, lists, and explanations"
                  className={`h-[28px] px-2.5 rounded-md border text-xs font-medium cursor-pointer transition-colors ${
                    draftAutoTone
                      ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412] dark:text-[#EA580C]'
                      : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#57534E] dark:text-[#B8B0A4]'
                  }`}
                >
                  Auto-Tone: {draftAutoTone ? 'On' : 'Off'}
                </button>
              </div>

              {/* Conversational Cadence & Auto-Tone Profile */}
              <div className="px-2.5 py-2 rounded-md border border-[#E5DEC9] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#141210] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-[#57534E] dark:text-[#B8B0A4]">
                  {draftCategory === 'teacher' || draftTone === 'teacher'
                    ? `Patient Teacher · ${effectivePreviewRate.toFixed(1)}x pace`
                    : draftTone === 'calm'
                    ? `Calm Narrator · ${effectivePreviewRate.toFixed(1)}x pace`
                    : draftCategory === 'energetic'
                    ? `Energetic Story · ${effectivePreviewRate.toFixed(1)}x pace`
                    : `Balanced Narrator · ${effectivePreviewRate.toFixed(1)}x pace`}
                  {` · Model ${activeBinding.neuralVoiceName} · Pitch ${formatPitchLabel(activeBinding.pitch)}x`}
                  {draftAutoTone
                    ? ' · Auto-Tone adapts to headings, questions, lists & explanations'
                    : ' · Fixed cadence'}
                </span>
                {(draftCategory !== 'teacher' ||
                  draftTone !== 'teacher' ||
                  Math.abs(effectivePreviewRate - 0.9) > 0.02) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftCategory('teacher');
                      setDraftTone('teacher');
                      setDraftPaceOverride(0.9);
                    }}
                    className="h-[24px] px-2 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] font-medium cursor-pointer hover:bg-[#9A3412]/15"
                  >
                    Patient Teacher (0.9x)
                  </button>
                )}
              </div>

              {/* Single-Line Scrollable Filter Tabs */}
              <div className="flex items-center flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {FILTER_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setActiveFilter(chip)}
                    className={`h-[28px] px-3 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      activeFilter === chip
                        ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                        : 'bg-[#F3EFE6] dark:bg-[#27231F] text-[#44403C] dark:text-[#D6CEBE] hover:bg-[#EBE6DF]'
                    }`}
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-[#E5DEC9] dark:divide-[#2E2924]">
            {filteredPersonas.map((persona) => {
              const isSelected = persona.id === activePersona.id;
              const isTesting = testingPersonaId === persona.id;
              const displayName = getPersonaDisplayName(persona);
              const roleTag = getPersonaRoleTag(persona);
              const cardBinding = resolveVoiceProfileBinding(persona);
              const volPct = Math.round(cardBinding.volume * 100);
              const toneLabel =
                cardBinding.tone === 'teacher'
                  ? 'Teacher'
                  : cardBinding.tone === 'calm'
                  ? 'Calm'
                  : 'Balanced';

              return (
                <div
                  key={persona.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelectPersonaCard(persona)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectPersonaCard(persona);
                    }
                  }}
                  className={`px-4 py-3 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-[#FEF7EC] dark:bg-[#2A2218]'
                      : 'hover:bg-[#F8F5EE] dark:hover:bg-[#25211D]'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                        {displayName}
                      </span>
                      {persona.nativeBadge && (
                        <span className="text-xs font-medium text-[#44403C] dark:text-[#D6CEBE]">
                          {persona.nativeBadge}
                        </span>
                      )}
                      <span className="text-xs font-medium text-[#B45309] dark:text-[#EA580C]">
                        {roleTag}
                      </span>
                      {isSelected && (
                        <Check
                          className="w-3.5 h-3.5 text-[#B45309] dark:text-[#EA580C] shrink-0"
                          aria-label="Selected"
                        />
                      )}
                    </div>

                    {persona.description && (
                      <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] leading-snug">
                        {persona.description}
                      </p>
                    )}

                    <p className="text-[11px] font-mono tabular-nums text-[#78716C] dark:text-[#9C9488]">
                      Model {cardBinding.neuralVoiceName} · {toneLabel} · Pitch {formatPitchLabel(cardBinding.pitch)}x · Vol {volPct}%
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTestPersona(persona);
                    }}
                    className={`h-[34px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                      isTesting
                        ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                        : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#26221E] hover:bg-[#F3EFE6] text-[#1C1917] dark:text-[#F5F2EB]'
                    }`}
                  >
                    {isTesting ? (
                      <Square className="w-3 h-3 fill-current" />
                    ) : (
                      <Play className="w-3 h-3" />
                    )}
                    {isTesting ? 'Stop' : 'Test'}
                  </button>
                </div>
              );
            })}

            {filteredPersonas.length === 0 && (
              <div className="px-4 py-10 text-center text-xs text-[#78716C]">
                No voices match the selected filter. Choose “All” to view all voices.
              </div>
            )}
            </div>
          </div>
        ) : (
          /* Embedded Quick Text Converter using the selected Studio Voice */
          <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                aria-label="Target language for quick conversion"
                value={convTargetLang}
                onChange={(e) => setConvTargetLang(e.target.value)}
                className="flex-1 min-w-[160px] h-[36px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs font-medium cursor-pointer"
              >
                {languages.map((lang) => (
                  <option key={`studio-conv-${lang.code}`} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenFullTextConverter();
                }}
                className="h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#9A3412] dark:text-[#EA580C] hover:bg-[#F3EFE6] cursor-pointer"
              >
                Open Full Converter
              </button>
            </div>

            <textarea
              value={convInput}
              onChange={(e) => setConvInput(e.target.value)}
              rows={4}
              placeholder="Paste or type any text here to translate & listen immediately with your selected studio voice…"
              className="w-full p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] font-serif text-sm focus:outline-none resize-y"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={convLoading || !convInput.trim()}
                onClick={() => handleQuickConvert(true)}
                className="h-[36px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-50 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                {convLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
                {convLoading ? 'Converting…' : `Convert & Listen (${activeName})`}
              </button>

              {convSpeaking && (
                <button
                  type="button"
                  onClick={() => {
                    stopPhraseAudio();
                    setConvSpeaking(false);
                  }}
                  className="h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  Stop
                </button>
              )}
            </div>

            {convOutput && (
              <div className="p-3 rounded-lg border border-[#E5DEC9] dark:border-[#2E2924] bg-[#F3EFE6]/60 dark:bg-[#161412] font-serif text-sm leading-relaxed">
                {convOutput}
              </div>
            )}
          </div>
        )}

        {/* Sticky Footer Bar: Done + Listen with {Name} */}
        <div className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[#E5DEC9] dark:border-[#2E2924] bg-[#FBF9F5] dark:bg-[#1E1B18] flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleDone}
            className="h-[42px] px-4 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#26221E] hover:bg-[#F3EFE6] text-xs sm:text-sm font-medium text-[#1C1917] dark:text-[#F5F2EB] shrink-0 cursor-pointer"
          >
            Done
          </button>

          <button
            type="button"
            onClick={handleListenNow}
            className="flex-1 h-[42px] px-4 rounded-lg bg-[#B45309] hover:bg-[#9A3412] text-[#FBF9F5] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Listen with {activeName}
          </button>
        </div>
      </div>
    </div>
  );
};
