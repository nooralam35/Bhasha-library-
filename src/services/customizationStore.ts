import { useEffect, useState } from 'react';
import { setExtraCustomLanguages, WORLD_LANGUAGES } from '../data/languages';
import type { DockModuleConfig, LanguageOption, VoicePersona } from '../types';

export const DEFAULT_VOICE_PERSONAS: VoicePersona[] = [
  {
    id: 'antariksh',
    name: 'अंतरिक्ष',
    nativeBadge: 'Antariksh',
    roleTag: 'Male · Teacher & Deep Explainer',
    label: 'अंतरिक्ष (Antariksh) · Male · Deep Teacher',
    studioCategory: 'teacher',
    tags: ['Hindi', 'Natural', 'Teacher', 'Deep', 'Male'],
    description:
      'Deep, calm & genuine teacher voice explaining every line patiently with clear Hindi-English warmth, steady pacing, and natural breaths',
    gender: 'male',
    pitchOffset: -0.06,
    rateMultiplier: 0.96,
    defaultPitch: 0.94,
    defaultVolume: 1.0,
  },
  {
    id: 'ashlesha',
    name: 'आश्लेषा',
    nativeBadge: 'Ashlesha',
    roleTag: 'Female · Gentle Teacher',
    label: 'आश्लेषा (Ashlesha) · Female · Gentle Teacher',
    studioCategory: 'teacher',
    tags: ['Hindi', 'Natural', 'Teacher', 'Calm', 'Female'],
    description:
      'Empathetic, patient mentor voice explaining concepts softly and clearly for children, seniors, and relaxed family listening',
    gender: 'female',
    pitchOffset: 0.02,
    rateMultiplier: 0.96,
    defaultPitch: 1.02,
    defaultVolume: 1.0,
  },
  {
    id: 'ruchir',
    name: 'रुचिर',
    nativeBadge: 'Ruchir',
    roleTag: 'Male · Expressive Mentor',
    label: 'रुचिर (Ruchir) · Male · Expressive Mentor',
    studioCategory: 'energetic',
    tags: ['Hindi', 'Natural', 'Expressive', 'Teacher', 'Male'],
    description:
      'Bright, engaging storyteller who explains stories and lessons with lively human warmth, natural emphasis, and clear diction',
    gender: 'male',
    pitchOffset: 0.03,
    rateMultiplier: 1.0,
    defaultPitch: 1.03,
    defaultVolume: 1.0,
  },
  {
    id: 'tapan',
    name: 'तपन',
    nativeBadge: 'Tapan',
    roleTag: 'Male · Warm Educator',
    label: 'तपन (Tapan) · Male · Warm Educator',
    studioCategory: 'teacher',
    tags: ['Hindi', 'Natural', 'Teacher', 'Male'],
    description:
      'Warm, grounded educator voice with steady instructional flow, crisp Devanagari & English clarity, and natural pauses',
    gender: 'male',
    pitchOffset: -0.03,
    rateMultiplier: 0.97,
    defaultPitch: 0.97,
    defaultVolume: 1.0,
  },
  {
    id: 'chitra',
    name: 'चित्रा',
    nativeBadge: 'Chitra',
    roleTag: 'Female · Expressive Narrator',
    label: 'चित्रा (Chitra) · Female · Expressive Narrator',
    studioCategory: 'energetic',
    tags: ['Hindi', 'Natural', 'Expressive', 'Female'],
    description:
      'Crystal-clear, vivid storyteller bringing chapters alive with expressive human phrasing and smooth conversational ease',
    gender: 'female',
    pitchOffset: 0.04,
    rateMultiplier: 0.99,
    defaultPitch: 1.04,
    defaultVolume: 1.0,
  },
  {
    id: 'ambar',
    name: 'अंबर',
    nativeBadge: 'Ambar',
    roleTag: 'Female · Calm Narrator',
    label: 'अंबर (Ambar) · Female · Calm Narrator',
    studioCategory: 'narrator',
    tags: ['Hindi', 'Natural', 'Calm', 'Female'],
    description:
      'Serene, soothing voice with gentle breathy cadence designed for long, peaceful reading and bedtime audiobook sessions',
    gender: 'female',
    pitchOffset: 0.01,
    rateMultiplier: 0.95,
    defaultPitch: 1.01,
    defaultVolume: 0.96,
  },
  {
    id: 'swarit',
    name: 'स्वरित',
    nativeBadge: 'Swarit',
    roleTag: 'Female · Melodic Teacher',
    label: 'स्वरित (Swarit) · Female · Melodic Teacher',
    studioCategory: 'teacher',
    tags: ['Hindi', 'Natural', 'Teacher', 'Female'],
    description:
      'Melodic, well-paced teacher voice with balanced tonal modulation that makes explanations effortless to follow',
    gender: 'female',
    pitchOffset: 0.0,
    rateMultiplier: 0.98,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'aabhas',
    name: 'आभास',
    nativeBadge: 'Aabhas',
    roleTag: 'Male · Thoughtful Narrator',
    label: 'आभास (Aabhas) · Male · Calm & Deep',
    studioCategory: 'narrator',
    tags: ['Hindi', 'Natural', 'Calm', 'Deep', 'Male'],
    description:
      'Thoughtful, resonant narrator who reads carefully with calm authority, clear pauses, and reflective human warmth',
    gender: 'male',
    pitchOffset: -0.07,
    rateMultiplier: 0.95,
    defaultPitch: 0.93,
    defaultVolume: 1.0,
  },
  {
    id: 'archis',
    name: 'अर्चिस्',
    nativeBadge: 'Archis',
    roleTag: 'Female · Clear Narrator',
    label: 'अर्चिस् (Archis) · Female · Clear Narrator',
    studioCategory: 'narrator',
    tags: ['Hindi', 'Natural', 'Female'],
    description:
      'Poised, radiant narrator with sharp articulation and natural conversational warmth across Hindi and world languages',
    gender: 'female',
    pitchOffset: 0.03,
    rateMultiplier: 0.98,
    defaultPitch: 1.03,
    defaultVolume: 1.0,
  },
  {
    id: 'pratyaksh',
    name: 'प्रत्यक्ष',
    nativeBadge: 'Pratyaksh',
    roleTag: 'Male · Direct Guide',
    label: 'प्रत्यक्ष (Pratyaksh) · Male · Direct Guide',
    studioCategory: 'teacher',
    tags: ['Hindi', 'Natural', 'Teacher', 'Male'],
    description:
      'Direct, authentic everyday guide explaining books in plain, approachable human language with zero stiffness',
    gender: 'male',
    pitchOffset: -0.04,
    rateMultiplier: 0.98,
    defaultPitch: 0.96,
    defaultVolume: 1.0,
  },
  {
    id: 'dipper',
    name: 'Dipper',
    nativeBadge: 'डिपर',
    roleTag: 'Male · Natural Companion',
    label: 'Dipper · Male · Natural Companion',
    studioCategory: 'narrator',
    tags: ['Natural', 'Expressive', 'Male'],
    description:
      'Friendly, genuine conversational companion with relaxed pacing and clear storytelling tone for every book',
    gender: 'male',
    pitchOffset: -0.01,
    rateMultiplier: 0.99,
    defaultPitch: 0.99,
    defaultVolume: 1.0,
  },
  {
    id: 'zainab',
    name: 'Zainab',
    nativeBadge: 'اردو',
    roleTag: 'Female · Urdu Original',
    label: 'Zainab · Female · Urdu Original',
    studioCategory: 'narrator',
    tags: ['Urdu', 'Female', 'Natural'],
    description:
      'Authentic native Urdu translator & narrator with graceful Fasih pronunciation, warm intonation, and natural Adab cadence',
    gender: 'female',
    pitchOffset: 0.0,
    rateMultiplier: 0.98,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
    preferredLangCode: 'ur',
  },
  {
    id: 'tariq',
    name: 'Tariq',
    nativeBadge: 'اردو',
    roleTag: 'Male · Urdu Original',
    label: 'Tariq · Male · Urdu Original',
    studioCategory: 'narrator',
    tags: ['Urdu', 'Male', 'Deep'],
    description:
      'Dignified native Urdu scholar & translator with deep resonant voice, refined diction, and clear literary pauses',
    gender: 'male',
    pitchOffset: -0.05,
    rateMultiplier: 0.96,
    defaultPitch: 0.95,
    defaultVolume: 1.0,
    preferredLangCode: 'ur',
  },
  {
    id: 'layla',
    name: 'Layla',
    nativeBadge: 'العربية',
    roleTag: 'Female · Arabic Original',
    label: 'Layla · Female · Arabic Original',
    studioCategory: 'narrator',
    tags: ['Arabic', 'Female', 'Natural'],
    description:
      'Authentic native Arabic (Fusha) translator with crisp Arabic makharij, poised rhythm, and warm human clarity',
    gender: 'female',
    pitchOffset: 0.02,
    rateMultiplier: 0.98,
    defaultPitch: 1.02,
    defaultVolume: 1.0,
    preferredLangCode: 'ar',
  },
  {
    id: 'umar',
    name: 'Umar',
    nativeBadge: 'العربية',
    roleTag: 'Male · Arabic Original',
    label: 'Umar · Male · Arabic Original',
    studioCategory: 'narrator',
    tags: ['Arabic', 'Male', 'Calm'],
    description:
      'Resonant native Arabic (Fusha) scholar & broadcaster with exact Arabic phonetics, deep warmth, and calm authority',
    gender: 'male',
    pitchOffset: -0.06,
    rateMultiplier: 0.96,
    defaultPitch: 0.94,
    defaultVolume: 1.0,
    preferredLangCode: 'ar',
  },
  {
    id: 'meera',
    name: 'Meera',
    roleTag: 'Female · Teacher',
    label: 'Meera · Female · Teacher',
    studioCategory: 'teacher',
    tags: ['Teacher', 'Female', 'Natural'],
    description:
      'Warm, patient teacher explaining to children at 0.9x pace with brief comma pauses and natural breaths at each period',
    gender: 'female',
    pitchOffset: 0.02,
    rateMultiplier: 1.0,
    defaultPitch: 1.02,
    defaultVolume: 1.0,
  },
  {
    id: 'aarav',
    name: 'Aarav',
    roleTag: 'Male · Teacher',
    label: 'Aarav · Male · Teacher',
    studioCategory: 'teacher',
    tags: ['Teacher', 'Male', 'Natural'],
    description:
      'Warm, patient teacher explaining clearly at 0.9x pace with expressive pitch, brief comma pauses, and natural breaths at periods',
    gender: 'male',
    pitchOffset: -0.04,
    rateMultiplier: 0.98,
    defaultPitch: 0.96,
    defaultVolume: 1.0,
  },
  {
    id: 'zephyr',
    name: 'Zephyr',
    roleTag: 'Female · Expressive',
    label: 'Zephyr · Female · Expressive',
    studioCategory: 'energetic',
    tags: ['Expressive', 'Female'],
    description:
      'Vibrant storyteller with lively intonation, warmth, and emotional phrasing',
    gender: 'female',
    pitchOffset: 0.05,
    rateMultiplier: 1.03,
    defaultPitch: 1.05,
    defaultVolume: 0.95,
  },
  {
    id: 'puck',
    name: 'Puck',
    roleTag: 'Male · Expressive',
    label: 'Puck · Male · Expressive',
    studioCategory: 'energetic',
    tags: ['Expressive', 'Male'],
    description:
      'Energetic, charismatic mentor voice with vivid emphasis and natural flow',
    gender: 'male',
    pitchOffset: 0.02,
    rateMultiplier: 1.04,
    defaultPitch: 1.02,
    defaultVolume: 0.95,
  },
  {
    id: 'kore',
    name: 'Kore',
    roleTag: 'Female · Natural',
    label: 'Kore · Female · Natural',
    studioCategory: 'narrator',
    tags: ['Natural', 'Female'],
    description:
      'Balanced, warm conversational voice with organic cadence for long reading',
    gender: 'female',
    pitchOffset: 0.0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 0.95,
  },
  {
    id: 'fenrir',
    name: 'Fenrir',
    roleTag: 'Male · Natural',
    label: 'Fenrir · Male · Natural',
    studioCategory: 'narrator',
    tags: ['Natural', 'Male'],
    description:
      'Articulate, conversational narrator with natural pauses and crisp diction',
    gender: 'male',
    pitchOffset: -0.05,
    rateMultiplier: 0.99,
    defaultPitch: 0.95,
    defaultVolume: 0.95,
  },
  {
    id: 'aria',
    name: 'Aria',
    roleTag: 'Female · Calm',
    label: 'Aria · Female · Calm',
    studioCategory: 'narrator',
    tags: ['Calm', 'Female'],
    description:
      'Gentle, soothing mentor voice with melodic cadence for evening listening',
    gender: 'female',
    pitchOffset: 0.02,
    rateMultiplier: 0.94,
    defaultPitch: 1.02,
    defaultVolume: 0.85,
  },
  {
    id: 'charon',
    name: 'Charon',
    roleTag: 'Male · Deep',
    label: 'Charon · Male · Deep',
    studioCategory: 'narrator',
    tags: ['Deep', 'Male', 'Calm'],
    description:
      'Resonant lecture and documentary baritone with deliberate rhetorical cadence',
    gender: 'male',
    pitchOffset: -0.12,
    rateMultiplier: 0.93,
    defaultPitch: 0.88,
    defaultVolume: 1.0,
  },
];

export const DEFAULT_DOCK_MODULES: DockModuleConfig = {
  showTimeline: true,
  showSpeed: true,
  showPitch: true,
  showVolume: true,
  showPersona: true,
  showVoiceModeToggle: true,
  showVoiceSelector: true,
  showCounter: true,
  showAudioDownload: true,
  showSleepTimer: true,
  showVoiceTranslator: true,
  showAmbientMixer: true,
};

export const DEFAULT_SLEEP_MINUTES: number[] = [5, 15, 30, 45, 60];

export interface BhashaCustomizationState {
  customPersonas: VoicePersona[];
  hiddenPersonaIds: string[];
  customLanguages: LanguageOption[];
  hiddenLanguageCodes: string[];
  sleepMinutes: number[];
  dockModules: DockModuleConfig;
}

const STORAGE_KEY = 'bhashabook_customization_v1';

function createDefaultState(): BhashaCustomizationState {
  return {
    customPersonas: [],
    hiddenPersonaIds: [],
    customLanguages: [],
    hiddenLanguageCodes: [],
    sleepMinutes: [...DEFAULT_SLEEP_MINUTES],
    dockModules: { ...DEFAULT_DOCK_MODULES },
  };
}

function loadState(): BhashaCustomizationState {
  if (typeof window === 'undefined') return createDefaultState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw) as Partial<BhashaCustomizationState>;
    return {
      customPersonas: Array.isArray(parsed.customPersonas) ? parsed.customPersonas : [],
      hiddenPersonaIds: Array.isArray(parsed.hiddenPersonaIds) ? parsed.hiddenPersonaIds : [],
      customLanguages: Array.isArray(parsed.customLanguages) ? parsed.customLanguages : [],
      hiddenLanguageCodes: Array.isArray(parsed.hiddenLanguageCodes) ? parsed.hiddenLanguageCodes : [],
      sleepMinutes:
        Array.isArray(parsed.sleepMinutes) && parsed.sleepMinutes.length > 0
          ? parsed.sleepMinutes
          : [...DEFAULT_SLEEP_MINUTES],
      dockModules: {
        ...DEFAULT_DOCK_MODULES,
        ...(parsed.dockModules || {}),
      },
    };
  } catch {
    return createDefaultState();
  }
}

let currentState: BhashaCustomizationState = loadState();
setExtraCustomLanguages(currentState.customLanguages);
const listeners = new Set<() => void>();

function saveAndEmit(next: BhashaCustomizationState) {
  currentState = next;
  setExtraCustomLanguages(next.customLanguages);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  listeners.forEach((fn) => fn());
}

export function getCustomizationState(): BhashaCustomizationState {
  return currentState;
}

export function getActivePersonas(state: BhashaCustomizationState = currentState): VoicePersona[] {
  const hidden = new Set(state.hiddenPersonaIds);
  const activeDefaults = DEFAULT_VOICE_PERSONAS.filter((p) => !hidden.has(p.id));
  const combined = [...activeDefaults, ...state.customPersonas];
  return combined.length > 0 ? combined : [DEFAULT_VOICE_PERSONAS[0]];
}

export function getActiveLanguages(state: BhashaCustomizationState = currentState): LanguageOption[] {
  const hidden = new Set(state.hiddenLanguageCodes);
  const seen = new Set<string>();
  const list: LanguageOption[] = [];

  for (const lang of [...state.customLanguages, ...WORLD_LANGUAGES]) {
    if (hidden.has(lang.code) || seen.has(lang.code)) continue;
    seen.add(lang.code);
    list.push(lang);
  }
  return list.length > 0 ? list : WORLD_LANGUAGES.slice(0, 2);
}

export function addCustomPersona(persona: Omit<VoicePersona, 'id' | 'isCustom'>): VoicePersona {
  const created: VoicePersona = {
    ...persona,
    id: `custom-persona-${Date.now().toString(36)}`,
    isCustom: true,
  };
  saveAndEmit({
    ...currentState,
    customPersonas: [...currentState.customPersonas, created],
  });
  return created;
}

export function removePersona(personaId: string): void {
  const isCustom = currentState.customPersonas.some((p) => p.id === personaId);
  if (isCustom) {
    saveAndEmit({
      ...currentState,
      customPersonas: currentState.customPersonas.filter((p) => p.id !== personaId),
    });
  } else {
    saveAndEmit({
      ...currentState,
      hiddenPersonaIds: Array.from(new Set([...currentState.hiddenPersonaIds, personaId])),
    });
  }
}

export function restorePersona(personaId: string): void {
  saveAndEmit({
    ...currentState,
    hiddenPersonaIds: currentState.hiddenPersonaIds.filter((id) => id !== personaId),
  });
}

export function addCustomLanguage(lang: LanguageOption): void {
  const cleanedCode = lang.code.trim();
  if (!cleanedCode) return;
  const filteredCustom = currentState.customLanguages.filter((l) => l.code !== cleanedCode);
  saveAndEmit({
    ...currentState,
    customLanguages: [lang, ...filteredCustom],
    hiddenLanguageCodes: currentState.hiddenLanguageCodes.filter((c) => c !== cleanedCode),
  });
}

export function removeLanguage(code: string): void {
  const isCustom = currentState.customLanguages.some((l) => l.code === code);
  if (isCustom) {
    saveAndEmit({
      ...currentState,
      customLanguages: currentState.customLanguages.filter((l) => l.code !== code),
    });
  } else {
    saveAndEmit({
      ...currentState,
      hiddenLanguageCodes: Array.from(new Set([...currentState.hiddenLanguageCodes, code])),
    });
  }
}

export function restoreLanguage(code: string): void {
  saveAndEmit({
    ...currentState,
    hiddenLanguageCodes: currentState.hiddenLanguageCodes.filter((c) => c !== code),
  });
}

export function addSleepMinutePreset(minutes: number): void {
  const m = Math.round(minutes);
  if (Number.isNaN(m) || m < 1 || m > 360) return;
  const merged = Array.from(new Set([...currentState.sleepMinutes, m])).sort((a, b) => a - b);
  saveAndEmit({
    ...currentState,
    sleepMinutes: merged,
  });
}

export function removeSleepMinutePreset(minutes: number): void {
  saveAndEmit({
    ...currentState,
    sleepMinutes: currentState.sleepMinutes.filter((m) => m !== minutes),
  });
}

export function updateDockModule(key: keyof DockModuleConfig, enabled: boolean): void {
  saveAndEmit({
    ...currentState,
    dockModules: {
      ...currentState.dockModules,
      [key]: enabled,
    },
  });
}

export function resetAllCustomizations(): void {
  saveAndEmit(createDefaultState());
}

export function useAppCustomization() {
  const [state, setState] = useState<BhashaCustomizationState>(currentState);

  useEffect(() => {
    const sync = () => setState(currentState);
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  return {
    state,
    activePersonas: getActivePersonas(state),
    activeLanguages: getActiveLanguages(state),
  };
}
