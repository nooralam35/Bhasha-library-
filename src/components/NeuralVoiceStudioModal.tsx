import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  Copy,
  Languages,
  Loader2,
  Play,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { findWorldLanguage } from '../data/languages';
import { speakPhraseOnce, stopPhraseAudio, unlockAudioPlayback } from '../services/audiobookEngine';
import { formatPitchDisplay } from '../services/pitchShiftProcessor';
import { resolveVoiceProfileBinding } from '../services/customizationStore';
import { translateParagraphsAligned } from '../services/translator';
import { formatCleanApiError } from '../utils/errorFormatter';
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
  return formatPitchDisplay(val);
}

type StudioRoleTabId = 'teacher' | 'balanced' | 'narrator' | 'energetic';

const ROLE_PROFILE_TABS: Array<{
  id: StudioRoleTabId;
  label: string;
  category: StudioVoiceCategory;
  tone: StudioTone;
}> = [
  { id: 'teacher', label: 'Teacher', category: 'teacher', tone: 'teacher' },
  { id: 'balanced', label: 'Balanced', category: 'narrator', tone: 'balanced' },
  { id: 'narrator', label: 'Narrator', category: 'narrator', tone: 'calm' },
  { id: 'energetic', label: 'Energetic', category: 'energetic', tone: 'balanced' },
];

function computeRoleCalibratedPitch(persona: VoicePersona, roleId: StudioRoleTabId): number {
  const base = resolveVoiceProfileBinding(persona);
  let next = base.pitch;
  if (roleId === 'teacher' && base.roleProfile !== 'teacher') {
    next = base.pitch + 0.02;
  } else if (roleId === 'balanced') {
    next = base.roleProfile === 'balanced' ? base.pitch : 1.0;
  } else if (roleId === 'narrator' && base.roleProfile !== 'narrator') {
    next = base.pitch - 0.04;
  } else if (roleId === 'energetic' && base.category !== 'energetic') {
    next = base.pitch + 0.03;
  }
  return Math.max(0.75, Math.min(1.25, Math.round(next * 100) / 100));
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

  const normalizedLang = (activeLangCode || '').trim().split(/[-_]/)[0].toLowerCase();
  const isHindiStudioVoice = Boolean(persona.tags?.includes('Hindi'));
  if (normalizedLang === 'hi' || (isHindiStudioVoice && (!normalizedLang || normalizedLang === 'auto' || normalizedLang === 'en'))) {
    const verbEnding = persona.gender === 'female' ? 'सुनाऊँगी' : 'सुनाऊँगा';
    return {
      text: `नमस्ते, मैं ${name} हूँ। मैं आपको यह किताब बिल्कुल सरल, शांत और स्वाभाविक अंदाज़ में समझाकर पढ़कर ${verbEnding}।`,
      lang: 'hi',
    };
  }

  if (!normalizedLang || normalizedLang === 'auto') {
    return {
      text: `Hello, I am ${name}. Let me read and explain this chapter clearly with a calm, natural human rhythm.`,
      lang: 'en',
    };
  }

  const langMeta = findWorldLanguage(normalizedLang);
  return {
    text: `Hello, I am ${name}. Let me read and explain this chapter clearly with a calm, natural human rhythm.`,
    lang: langMeta.code === 'auto' ? 'en' : langMeta.code || 'en',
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
  pitch?: number;
  activeSpeechLangCode: string;
  languages: LanguageOption[];
  targetLang: string;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  simpleOutput?: boolean;
  onClose: () => void;
  onApplySelection: (payload: {
    persona: VoicePersona;
    category: StudioVoiceCategory;
    tone: StudioTone;
    autoTone: boolean;
    paceOverride?: number;
    pitch?: number;
  }) => void;
  onListenWithPersona: (payload: {
    persona: VoicePersona;
    category: StudioVoiceCategory;
    tone: StudioTone;
    autoTone: boolean;
    paceOverride?: number;
    pitch?: number;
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
  autoTone: _autoTone,
  voiceMode: _voiceMode,
  rate,
  pitch = 1.0,
  activeSpeechLangCode,
  languages,
  targetLang,
  translationMode,
  keepTechTerms,
  simpleOutput = false,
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
  const draftAutoTone = false;
  const [draftRate, setDraftRate] = useState<number>(() => Math.max(0.7, Math.min(1.35, rate || 1.0)));
  const [draftPitch, setDraftPitch] = useState<number>(() => Math.max(0.75, Math.min(1.25, pitch || 1.0)));
  const [manualPitchEdited, setManualPitchEdited] = useState<boolean>(false);
  const [activeFilter, setActiveFilter] = useState<StudioFilterChip>('All');
  const [testingPersonaId, setTestingPersonaId] = useState<string | null>(null);
  const [loadingTestPersonaId, setLoadingTestPersonaId] = useState<string | null>(null);
  const [studioError, setStudioError] = useState<string | null>(null);

  // Embedded Quick Text Converter state
  const [convInput, setConvInput] = useState<string>('');
  const [convOutput, setConvOutput] = useState<string>('');
  const [convTargetLang, setConvTargetLang] = useState<string>(targetLang || 'hi');
  const [convLoading, setConvLoading] = useState<boolean>(false);
  const [convSpeaking, setConvSpeaking] = useState<boolean>(false);
  const [convError, setConvError] = useState<string | null>(null);
  const [convCopied, setConvCopied] = useState<boolean>(false);
  const convAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      setTopTab('voices');
      setDraftPersonaId(selectedPersonaId);
      setDraftCategory(studioCategory);
      setDraftTone(studioTone);
      setDraftRate(Math.max(0.7, Math.min(1.35, Number.isFinite(rate) ? rate : 1.0)));
      setDraftPitch(Math.max(0.75, Math.min(1.25, Number.isFinite(pitch) ? pitch : 1.0)));
      setManualPitchEdited(false);
      setConvTargetLang(targetLang || 'hi');
      setStudioError(null);
      setConvError(null);
    } else {
      convAbortRef.current?.abort();
      stopPhraseAudio();
      setTestingPersonaId(null);
      setLoadingTestPersonaId(null);
      setConvSpeaking(false);
      setConvLoading(false);
    }
  }, [open, selectedPersonaId, studioCategory, studioTone, rate, pitch, targetLang]);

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

  const convTargetMeta = useMemo(
    () => findWorldLanguage(convTargetLang || 'hi'),
    [convTargetLang]
  );

  if (!open || !activePersona) return null;

  const activeName = getPersonaDisplayName(activePersona);
  const activeBinding = resolveVoiceProfileBinding(activePersona, draftCategory, draftTone);
  const effectivePreviewRate = Math.max(0.7, Math.min(1.35, draftRate));
  const effectivePreviewPitch = Math.max(0.75, Math.min(1.25, draftPitch));
  const activeRoleTabId: StudioRoleTabId =
    draftCategory === 'teacher' || draftTone === 'teacher'
      ? 'teacher'
      : draftCategory === 'energetic'
      ? 'energetic'
      : draftTone === 'balanced'
      ? 'balanced'
      : 'narrator';

  const handleSelectPersonaCard = (persona: VoicePersona) => {
    const binding = resolveVoiceProfileBinding(persona);
    setDraftPersonaId(persona.id);
    setDraftCategory(binding.category);
    setDraftTone(binding.tone);
    setDraftPitch(Math.max(0.75, Math.min(1.25, binding.pitch)));
    setManualPitchEdited(false);
    setStudioError(null);
  };

  const handleSelectRoleProfile = (tab: (typeof ROLE_PROFILE_TABS)[number]) => {
    setDraftCategory(tab.category);
    setDraftTone(tab.tone);
    if (!manualPitchEdited) {
      setDraftPitch(computeRoleCalibratedPitch(activePersona, tab.id));
    }
  };

  const handleSelectTone = (toneId: StudioTone) => {
    setDraftTone(toneId);
    let nextRole: StudioRoleTabId = activeRoleTabId;
    if (toneId === 'teacher') {
      setDraftCategory('teacher');
      nextRole = 'teacher';
    } else if (toneId === 'balanced') {
      if (draftCategory === 'teacher') {
        setDraftCategory('narrator');
      }
      nextRole = draftCategory === 'energetic' ? 'energetic' : 'balanced';
    } else {
      if (draftCategory === 'teacher') {
        setDraftCategory('narrator');
      }
      nextRole = 'narrator';
    }
    if (!manualPitchEdited) {
      setDraftPitch(computeRoleCalibratedPitch(activePersona, nextRole));
    }
  };

  const handleTestPersona = async (persona: VoicePersona) => {
    if (testingPersonaId === persona.id || loadingTestPersonaId === persona.id) {
      stopPhraseAudio();
      setTestingPersonaId(null);
      setLoadingTestPersonaId(null);
      return;
    }

    unlockAudioPlayback();
    onPauseMainPlayback();
    stopPhraseAudio();
    setStudioError(null);
    setConvSpeaking(false);
    setTestingPersonaId(persona.id);
    setLoadingTestPersonaId(persona.id);

    const isCurrentDraft = persona.id === activePersona.id;
    const binding = isCurrentDraft
      ? resolveVoiceProfileBinding(persona, draftCategory, draftTone)
      : resolveVoiceProfileBinding(persona);

    const { text, lang } = buildTestPhrase(persona, activeSpeechLangCode || targetLang || 'en');
    const previewPitch = isCurrentDraft ? effectivePreviewPitch : binding.pitch;

    try {
      await speakPhraseOnce(text, lang, effectivePreviewRate, 'neural', {
        pitch: previewPitch,
        volume: binding.volume,
        persona,
        studioCategory: binding.category,
        studioTone: binding.tone,
        autoTone: draftAutoTone,
        onStart: () => {
          setLoadingTestPersonaId((curr) => (curr === persona.id ? null : curr));
        },
        onEnd: () => {
          setLoadingTestPersonaId((curr) => (curr === persona.id ? null : curr));
          setTestingPersonaId((curr) => (curr === persona.id ? null : curr));
        },
        onError: (err) => {
          setLoadingTestPersonaId((curr) => (curr === persona.id ? null : curr));
          setTestingPersonaId((curr) => (curr === persona.id ? null : curr));
          setStudioError(formatCleanApiError(err, 'tts'));
        },
      });
    } catch (err) {
      setStudioError(formatCleanApiError(err, 'tts'));
    } finally {
      setLoadingTestPersonaId((curr) => (curr === persona.id ? null : curr));
      setTestingPersonaId((curr) => (curr === persona.id ? null : curr));
    }
  };

  const handleSpeakConvertedOutput = async (textToSpeak: string, langCode: string) => {
    const clean = textToSpeak.trim();
    if (!clean) return;
    unlockAudioPlayback();
    onPauseMainPlayback();
    stopPhraseAudio();
    setTestingPersonaId(null);
    setLoadingTestPersonaId(null);
    setConvError(null);
    setConvSpeaking(true);
    try {
      await speakPhraseOnce(clean, langCode, effectivePreviewRate, 'neural', {
        pitch: effectivePreviewPitch,
        volume: activeBinding.volume,
        persona: activePersona,
        studioCategory: draftCategory,
        studioTone: draftTone,
        autoTone: draftAutoTone,
        onEnd: () => setConvSpeaking(false),
        onError: (err) => {
          setConvSpeaking(false);
          setConvError(formatCleanApiError(err, 'tts'));
        },
      });
    } catch (err) {
      setConvError(formatCleanApiError(err, 'tts'));
    } finally {
      setConvSpeaking(false);
    }
  };

  const handleQuickConvert = async (speakAfter = true) => {
    const trimmed = convInput.trim();
    if (!trimmed) {
      setConvError('Enter or paste text above first to translate and listen.');
      return;
    }
    convAbortRef.current?.abort();
    const controller = new AbortController();
    convAbortRef.current = controller;
    setConvLoading(true);
    setConvError(null);
    try {
      const paras = trimmed.split(/\n{2,}/);
      const out = await translateParagraphsAligned(
        paras,
        'auto',
        convTargetLang,
        () => {},
        controller.signal,
        { mode: translationMode, keepTechTerms, simple: simpleOutput }
      );
      if (controller.signal.aborted) return;
      const joined = out.join('\n\n').trim();
      if (!joined) {
        setConvLoading(false);
        setConvError('Translation returned empty output. Please try again.');
        return;
      }
      setConvOutput(joined);
      setConvLoading(false);
      if (speakAfter) {
        await handleSpeakConvertedOutput(joined, convTargetLang);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setConvLoading(false);
        return;
      }
      setConvLoading(false);
      setConvSpeaking(false);
      setConvError(formatCleanApiError(err, 'translate'));
    }
  };

  const handleDone = () => {
    convAbortRef.current?.abort();
    stopPhraseAudio();
    setTestingPersonaId(null);
    setLoadingTestPersonaId(null);
    onApplySelection({
      persona: activePersona,
      category: draftCategory,
      tone: draftTone,
      autoTone: draftAutoTone,
      paceOverride: effectivePreviewRate,
      pitch: effectivePreviewPitch,
    });
    onClose();
  };

  const handleListenNow = () => {
    if (topTab === 'converter' && (convOutput.trim() || convInput.trim())) {
      onApplySelection({
        persona: activePersona,
        category: draftCategory,
        tone: draftTone,
        autoTone: draftAutoTone,
        paceOverride: effectivePreviewRate,
        pitch: effectivePreviewPitch,
      });
      if (convOutput.trim()) {
        void handleSpeakConvertedOutput(convOutput, convTargetLang);
      } else {
        void handleQuickConvert(true);
      }
      return;
    }

    convAbortRef.current?.abort();
    stopPhraseAudio();
    setTestingPersonaId(null);
    setLoadingTestPersonaId(null);
    onListenWithPersona({
      persona: activePersona,
      category: draftCategory,
      tone: draftTone,
      autoTone: draftAutoTone,
      paceOverride: effectivePreviewRate,
      pitch: effectivePreviewPitch,
    });
  };

  const handleCopyConvOutput = async () => {
    if (!convOutput.trim()) return;
    await navigator.clipboard?.writeText(convOutput).catch(() => {});
    setConvCopied(true);
    window.setTimeout(() => setConvCopied(false), 1800);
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
              Natural Voice Studio
            </h2>
            <p className="text-xs text-[#9A3412] dark:text-[#EA580C] truncate">
              100% Natural Voices · Single Locked Book Voice
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Natural Voice Studio"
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
              onClick={() => {
                setTopTab('voices');
                setStudioError(null);
              }}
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
              onClick={() => {
                setTopTab('converter');
                setConvError(null);
              }}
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

        {/* Scrollable Content Body */}
        {topTab === 'voices' ? (
          <div className="flex-1 overflow-y-auto overscroll-contain bb-main-scroll">
            <div className="px-4 pt-2.5 pb-2 space-y-2.5 border-b border-[#E5DEC9] dark:border-[#2E2924]">
              {/* Role Profile Tabs: Teacher | Balanced | Narrator | Energetic */}
              <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-[#EFECE6] dark:bg-[#141210] border border-[#E5DEC9] dark:border-[#2E2924]">
                {ROLE_PROFILE_TABS.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleSelectRoleProfile(cat)}
                    className={`h-[34px] px-2 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                      activeRoleTabId === cat.id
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
                      onClick={() => handleSelectTone(t.id)}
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

                <span className="text-xs font-medium text-[#57534E] dark:text-[#B8B0A4]">
                  Fixed Lock · {activeBinding.neuralVoiceName}
                </span>
              </div>

              {/* Direct Speed & Pitch Studio Controls */}
              <div className="px-3 py-2.5 rounded-lg border border-[#E5DEC9] dark:border-[#2E2924] bg-[#F3EFE6]/75 dark:bg-[#141210] space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4] w-10 shrink-0">
                      Speed
                    </span>
                    <input
                      type="range"
                      min={0.7}
                      max={1.35}
                      step={0.05}
                      value={effectivePreviewRate}
                      aria-label="Studio speech speed"
                      onChange={(e) => setDraftRate(Number(e.target.value))}
                      className="flex-1 accent-[#B45309] cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => setDraftRate(1.0)}
                      title="Reset Speed to 1.0x Normal"
                      className="text-[11px] font-mono tabular-nums w-11 text-right text-[#1C1917] dark:text-[#F5F2EB] font-medium hover:underline cursor-pointer shrink-0"
                    >
                      {effectivePreviewRate.toFixed(2).replace(/0$/, '')}x
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-medium text-[#57534E] dark:text-[#B8B0A4] w-10 shrink-0">
                      Pitch
                    </span>
                    <input
                      type="range"
                      min={0.75}
                      max={1.25}
                      step={0.02}
                      value={effectivePreviewPitch}
                      aria-label="Studio voice pitch"
                      onChange={(e) => {
                        setManualPitchEdited(true);
                        setDraftPitch(Number(e.target.value));
                      }}
                      className="flex-1 accent-[#B45309] cursor-pointer"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setManualPitchEdited(false);
                        setDraftPitch(1.0);
                      }}
                      title="Reset Pitch to Normal"
                      className="text-[11px] font-mono tabular-nums min-w-[48px] text-right text-[#1C1917] dark:text-[#F5F2EB] font-medium hover:underline cursor-pointer shrink-0"
                    >
                      {formatPitchLabel(effectivePreviewPitch)}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E5DEC9]/70 dark:border-[#2E2924] text-[11px]">
                  <span className="text-[#57534E] dark:text-[#B8B0A4]">
                    {activeBinding.roleProfile === 'teacher'
                      ? `Teacher Profile · Breathing Pauses · ${effectivePreviewRate.toFixed(2).replace(/0$/, '')}x`
                      : activeBinding.roleProfile === 'narrator'
                      ? `Narrator Profile · Deeper Storytelling · ${effectivePreviewRate.toFixed(2).replace(/0$/, '')}x`
                      : `Balanced Profile · Steady Mid-Range · ${effectivePreviewRate.toFixed(2).replace(/0$/, '')}x`}
                    {` · Locked Voice: ${activeName} (${activeBinding.neuralVoiceName}) · Pitch ${formatPitchLabel(effectivePreviewPitch)}`}
                  </span>
                  {(Math.abs(effectivePreviewRate - 1.0) > 0.02 ||
                    Math.abs(effectivePreviewPitch - 1.0) > 0.02) && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftRate(1.0);
                        setManualPitchEdited(false);
                        setDraftPitch(1.0);
                      }}
                      className="h-[24px] px-2 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] font-medium cursor-pointer hover:bg-[#9A3412]/15"
                    >
                      Reset Normal
                    </button>
                  )}
                </div>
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

            {studioError && (
              <div
                role="alert"
                className="mx-4 mt-2.5 px-3 py-2 rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/10 text-xs text-[#9A3412] dark:text-[#FDBA74] flex items-center justify-between gap-2"
              >
                <span className="leading-snug">{studioError}</span>
                <button
                  type="button"
                  onClick={() => setStudioError(null)}
                  aria-label="Dismiss voice preview error"
                  className="p-0.5 rounded hover:bg-[#9A3412]/15 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="divide-y divide-[#E5DEC9] dark:divide-[#2E2924] pb-3">
              {filteredPersonas.map((persona) => {
                const isSelected = persona.id === activePersona.id;
                const isTesting = testingPersonaId === persona.id;
                const isLoadingPreview = loadingTestPersonaId === persona.id;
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
                        {toneLabel} Profile · ID {cardBinding.neuralVoiceName} · Pitch {formatPitchLabel(cardBinding.pitch)} · Vol {volPct}%
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleTestPersona(persona);
                      }}
                      className={`h-[34px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                        isTesting
                          ? 'border-[#9A3412] bg-[#9A3412] text-[#FBF9F5]'
                          : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#26221E] hover:bg-[#F3EFE6] text-[#1C1917] dark:text-[#F5F2EB]'
                      }`}
                    >
                      {isLoadingPreview ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : isTesting ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3" />
                      )}
                      {isLoadingPreview ? 'Loading' : isTesting ? 'Stop' : 'Test'}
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

            {convError && (
              <div
                role="alert"
                className="px-3 py-2 rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/10 text-xs text-[#9A3412] dark:text-[#FDBA74] flex items-center justify-between gap-2"
              >
                <span className="leading-snug">{convError}</span>
                <button
                  type="button"
                  onClick={() => setConvError(null)}
                  aria-label="Dismiss converter error"
                  className="p-0.5 rounded hover:bg-[#9A3412]/15 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <textarea
              value={convInput}
              onChange={(e) => {
                setConvInput(e.target.value);
                if (convError) setConvError(null);
              }}
              rows={4}
              placeholder="Paste or type any text here to translate & listen immediately with your selected studio voice…"
              className="w-full p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] font-serif text-sm focus:outline-none resize-y"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={convLoading || !convInput.trim()}
                onClick={() => void handleQuickConvert(true)}
                className="h-[36px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-50 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                {convLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
                {convLoading ? 'Converting…' : `Convert & Listen (${activeName})`}
              </button>

              {convOutput.trim() && !convSpeaking && (
                <button
                  type="button"
                  onClick={() => void handleSpeakConvertedOutput(convOutput, convTargetLang)}
                  className="h-[36px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#26221E] hover:bg-[#F3EFE6] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3 h-3" />
                  Listen Output
                </button>
              )}

              {convSpeaking && (
                <button
                  type="button"
                  onClick={() => {
                    stopPhraseAudio();
                    setConvSpeaking(false);
                  }}
                  className="h-[36px] px-3 rounded-md border border-[#9A3412] bg-[#9A3412] text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Stop
                </button>
              )}

              {(convInput.trim() || convOutput.trim()) && (
                <button
                  type="button"
                  onClick={() => {
                    convAbortRef.current?.abort();
                    stopPhraseAudio();
                    setConvInput('');
                    setConvOutput('');
                    setConvError(null);
                    setConvLoading(false);
                    setConvSpeaking(false);
                  }}
                  aria-label="Clear quick converter"
                  className="h-[36px] px-2.5 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              )}
            </div>

            {convOutput && (
              <div className="rounded-lg border border-[#E5DEC9] dark:border-[#2E2924] bg-[#F3EFE6]/60 dark:bg-[#161412] overflow-hidden">
                <div className="px-3 py-1.5 border-b border-[#E5DEC9] dark:border-[#2E2924] flex items-center justify-between text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                  <span>Converted ({convTargetMeta.name}) · {activeName}</span>
                  <button
                    type="button"
                    onClick={handleCopyConvOutput}
                    className="inline-flex items-center gap-1 hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer"
                  >
                    {convCopied ? <Check className="w-3 h-3 text-[#15803D]" /> : <Copy className="w-3 h-3" />}
                    {convCopied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <div
                  dir={convTargetMeta.rtl ? 'rtl' : 'ltr'}
                  className="p-3 font-serif text-sm leading-relaxed whitespace-pre-wrap"
                >
                  {convOutput}
                </div>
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
