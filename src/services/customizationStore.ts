import { useEffect, useState } from 'react';
import { setExtraCustomLanguages, WORLD_LANGUAGES } from '../data/languages';
import { safeStorage } from './safeStorage';
import type {
  DockModuleConfig,
  LanguageOption,
  NeuralVoiceModel,
  StudioTone,
  StudioVoiceCategory,
  VoicePersona,
} from '../types';

export const VALID_NEURAL_VOICE_MODELS: readonly NeuralVoiceModel[] = [
  'Achernar',
  'Achird',
  'Algenib',
  'Algieba',
  'Alnilam',
  'Aoede',
  'Autonoe',
  'Callirrhoe',
  'Charon',
  'Despina',
  'Enceladus',
  'Erinome',
  'Fenrir',
  'Gacrux',
  'Iapetus',
  'Kore',
  'Laomedeia',
  'Leda',
  'Orus',
  'Puck',
  'Pulcherrima',
  'Rasalgethi',
  'Sadachbia',
  'Sadaltager',
  'Schedar',
  'Sulafat',
  'Umbriel',
  'Vindemiatrix',
  'Zephyr',
  'Zubenelgenubi',
] as const;

export const DEFAULT_VOICE_PERSONAS: VoicePersona[] = [
  {
    id: 'antariksh',
    name: 'अंतरिक्ष',
    nativeBadge: 'Antariksh',
    roleTag: 'Male · Teacher & Deep Explainer',
    label: 'अंतरिक्ष (Antariksh) · Male · Deep Teacher',
    studioCategory: 'teacher',
    defaultTone: 'teacher',
    neuralVoiceName: 'Orus',
    fallbackVoiceName: 'Orus',
    modulationStyle: 'Natural warm male teacher voice (Antariksh) — relaxed 1.0x human conversation with warm chest resonance and clear everyday flow',
    tags: ['Hindi', 'Natural', 'Teacher', 'Deep', 'Male'],
    description:
      'Natural, warm Indian male teacher voice speaking smoothly at normal 1.0x speed with clear Hindi-English diction and calm human flow',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'ashlesha',
    name: 'आश्लेषा',
    nativeBadge: 'Ashlesha',
    roleTag: 'Female · Gentle Teacher',
    label: 'आश्लेषा (Ashlesha) · Female · Gentle Teacher',
    studioCategory: 'teacher',
    defaultTone: 'teacher',
    neuralVoiceName: 'Leda',
    fallbackVoiceName: 'Leda',
    modulationStyle: 'Warm, kindhearted female mentor voice (Ashlesha) — natural 1.0x conversational comfort, gentle warmth, and clear diction',
    tags: ['Hindi', 'Natural', 'Teacher', 'Calm', 'Female'],
    description:
      'Warm, approachable female mentor voice explaining concepts naturally at normal speed for family and focused reading',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'ruchir',
    name: 'रुचिर',
    nativeBadge: 'Ruchir',
    roleTag: 'Male · Expressive Mentor',
    label: 'रुचिर (Ruchir) · Male · Expressive Mentor',
    studioCategory: 'energetic',
    defaultTone: 'balanced',
    neuralVoiceName: 'Sadachbia',
    fallbackVoiceName: 'Sadachbia',
    modulationStyle: 'Bright, friendly male mentor voice (Ruchir) — natural 1.0x storytelling warmth, crisp articulation, and effortless human spark',
    tags: ['Hindi', 'Natural', 'Expressive', 'Teacher', 'Male'],
    description:
      'Bright, engaging storyteller who speaks naturally at normal speed with warm human inflection and clear diction',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'tapan',
    name: 'तपन',
    nativeBadge: 'Tapan',
    roleTag: 'Male · Warm Educator',
    label: 'तपन (Tapan) · Male · Warm Educator',
    studioCategory: 'teacher',
    defaultTone: 'teacher',
    neuralVoiceName: 'Algieba',
    fallbackVoiceName: 'Algieba',
    modulationStyle: 'Confident, welcoming male educator voice (Tapan) — natural 1.0x classroom warmth with clean everyday pronunciation',
    tags: ['Hindi', 'Natural', 'Teacher', 'Male'],
    description:
      'Warm, grounded educator voice with natural conversational flow and crisp Devanagari & English clarity',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'chitra',
    name: 'चित्रा',
    nativeBadge: 'Chitra',
    roleTag: 'Female · Expressive Narrator',
    label: 'चित्रा (Chitra) · Female · Expressive Narrator',
    studioCategory: 'energetic',
    defaultTone: 'balanced',
    neuralVoiceName: 'Aoede',
    fallbackVoiceName: 'Aoede',
    modulationStyle: 'Vivid, expressive female storyteller voice (Chitra) — natural 1.0x emotional warmth, engaging phrasing, and conversational ease',
    tags: ['Hindi', 'Natural', 'Expressive', 'Female'],
    description:
      'Crystal-clear, vivid female storyteller bringing chapters alive at normal speed with smooth conversational ease',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'ambar',
    name: 'अंबर',
    nativeBadge: 'Ambar',
    roleTag: 'Female · Calm Narrator',
    label: 'अंबर (Ambar) · Female · Calm Narrator',
    studioCategory: 'narrator',
    defaultTone: 'calm',
    neuralVoiceName: 'Callirrhoe',
    fallbackVoiceName: 'Callirrhoe',
    modulationStyle: 'Calm, pleasant female narrator voice (Ambar) — natural 1.0x peaceful clarity and smooth effortless flow',
    tags: ['Hindi', 'Natural', 'Calm', 'Female'],
    description:
      'Serene, natural female voice at normal 1.0x speed with gentle warmth for comfortable long reading sessions',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'swarit',
    name: 'स्वरित',
    nativeBadge: 'Swarit',
    roleTag: 'Female · Melodic Teacher',
    label: 'स्वरित (Swarit) · Female · Melodic Teacher',
    studioCategory: 'teacher',
    defaultTone: 'teacher',
    neuralVoiceName: 'Despina',
    fallbackVoiceName: 'Despina',
    modulationStyle: 'Smooth, pleasant female teacher voice (Swarit) — natural 1.0x melodic warmth and effortless everyday clarity',
    tags: ['Hindi', 'Natural', 'Teacher', 'Female'],
    description:
      'Melodic, natural female teacher voice at normal speed with clear pronunciation that is easy to follow',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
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
    defaultTone: 'calm',
    neuralVoiceName: 'Umbriel',
    fallbackVoiceName: 'Umbriel',
    modulationStyle: 'Thoughtful, composed male narrator voice (Aabhas) — natural 1.0x warm baritone clarity and calm conversational presence',
    tags: ['Hindi', 'Natural', 'Calm', 'Deep', 'Male'],
    description:
      'Thoughtful, clear male narrator reading smoothly at normal speed with calm natural warmth',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'archis',
    name: 'अर्चिस्',
    nativeBadge: 'Archis',
    roleTag: 'Female · Clear Narrator',
    label: 'अर्चिस् (Archis) · Female · Clear Narrator',
    studioCategory: 'narrator',
    defaultTone: 'balanced',
    neuralVoiceName: 'Erinome',
    fallbackVoiceName: 'Erinome',
    modulationStyle: 'Poised, luminous female narrator voice (Archis) — crisp 1.0x studio clarity, refined warmth, and natural balance',
    tags: ['Hindi', 'Natural', 'Balanced', 'Female'],
    description:
      'Poised, radiant female narrator with sharp articulation and natural conversational warmth across languages',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'pratyaksh',
    name: 'प्रत्यक्ष',
    nativeBadge: 'Pratyaksh',
    roleTag: 'Male · Direct Guide',
    label: 'प्रत्यक्ष (Pratyaksh) · Male · Direct Guide',
    studioCategory: 'teacher',
    defaultTone: 'teacher',
    neuralVoiceName: 'Sadaltager',
    fallbackVoiceName: 'Sadaltager',
    modulationStyle: 'Candid, down-to-earth male guide voice (Pratyaksh) — natural 1.0x everyday conversational honesty and clear diction',
    tags: ['Hindi', 'Natural', 'Teacher', 'Male'],
    description:
      'Direct, authentic everyday male guide explaining books at normal speed in approachable human language',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'dipper',
    name: 'Dipper',
    nativeBadge: 'डिपर',
    roleTag: 'Male · Natural Companion',
    label: 'Dipper · Male · Natural Companion',
    studioCategory: 'narrator',
    defaultTone: 'balanced',
    neuralVoiceName: 'Achird',
    fallbackVoiceName: 'Achird',
    modulationStyle: 'Friendly, easygoing male companion voice (Dipper) — natural 1.0x podcast warmth and relaxed storytelling',
    tags: ['Natural', 'Balanced', 'Expressive', 'Male'],
    description:
      'Friendly, genuine conversational male companion speaking at normal speed for every book',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'zainab',
    name: 'Zainab',
    nativeBadge: 'اردو',
    roleTag: 'Female · Urdu Original',
    label: 'Zainab · Female · Urdu Original',
    studioCategory: 'narrator',
    defaultTone: 'balanced',
    neuralVoiceName: 'Gacrux',
    fallbackVoiceName: 'Gacrux',
    modulationStyle: 'Graceful Urdu female voice (Zainab) — natural 1.0x Lakhnawi tehzeeb, nuanced Urdu diction, and warm human elegance',
    tags: ['Urdu', 'Female', 'Natural', 'Balanced'],
    description:
      'Authentic native Urdu narrator speaking naturally at normal speed with graceful pronunciation and warm cadence',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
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
    defaultTone: 'calm',
    neuralVoiceName: 'Alnilam',
    fallbackVoiceName: 'Alnilam',
    modulationStyle: 'Dignified Urdu male scholar voice (Tariq) — natural 1.0x literary poise, warm resonance, and refined tehzeeb',
    tags: ['Urdu', 'Male', 'Deep', 'Calm'],
    description:
      'Dignified native Urdu narrator with clear human resonance, refined diction, and natural literary flow',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Achernar',
    fallbackVoiceName: 'Achernar',
    modulationStyle: 'Eloquent Arabic female voice (Layla) — natural 1.0x Fusha clarity, crisp makharij, and poised human warmth',
    tags: ['Arabic', 'Female', 'Natural', 'Balanced'],
    description:
      'Authentic native Arabic narrator speaking at normal speed with crisp makharij and warm human clarity',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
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
    defaultTone: 'calm',
    neuralVoiceName: 'Schedar',
    fallbackVoiceName: 'Schedar',
    modulationStyle: 'Clear Arabic male scholar voice (Umar) — natural 1.0x Fusha broadcast poise, exact phonetics, and steady warmth',
    tags: ['Arabic', 'Male', 'Calm'],
    description:
      'Resonant native Arabic narrator speaking smoothly at normal speed with exact phonetics and calm clarity',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
    preferredLangCode: 'ar',
  },
  {
    id: 'meera',
    name: 'Meera',
    roleTag: 'Female · Teacher',
    label: 'Meera · Female · Teacher',
    studioCategory: 'teacher',
    defaultTone: 'teacher',
    neuralVoiceName: 'Sulafat',
    fallbackVoiceName: 'Sulafat',
    modulationStyle: 'Warm, affectionate female teacher voice (Meera) — natural 1.0x everyday clarity, gentle smile, and friendly conversation',
    tags: ['Teacher', 'Female', 'Natural'],
    description:
      'Warm, natural female teacher explaining clearly at normal 1.0x speed with friendly pauses and genuine human ease',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'aarav',
    name: 'Aarav',
    roleTag: 'Male · Teacher',
    label: 'Aarav · Male · Teacher',
    studioCategory: 'teacher',
    defaultTone: 'teacher',
    neuralVoiceName: 'Iapetus',
    fallbackVoiceName: 'Iapetus',
    modulationStyle: 'Friendly, reassuring male teacher voice (Aarav) — natural 1.0x relaxed warmth with clear steady emphasis',
    tags: ['Teacher', 'Male', 'Natural'],
    description:
      'Warm, natural male teacher explaining smoothly at normal 1.0x speed with comfortable human phrasing',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'zephyr',
    name: 'Zephyr',
    roleTag: 'Female · Expressive',
    label: 'Zephyr · Female · Expressive',
    studioCategory: 'energetic',
    defaultTone: 'balanced',
    neuralVoiceName: 'Zephyr',
    fallbackVoiceName: 'Zephyr',
    modulationStyle: 'Breezy, spirited female storyteller voice (Zephyr) — natural 1.0x lively intonation and uplifting charm',
    tags: ['Expressive', 'Female'],
    description:
      'Vibrant female storyteller speaking at normal speed with natural warmth and uplifting phrasing',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'puck',
    name: 'Puck',
    roleTag: 'Male · Expressive',
    label: 'Puck · Male · Expressive',
    studioCategory: 'energetic',
    defaultTone: 'balanced',
    neuralVoiceName: 'Puck',
    fallbackVoiceName: 'Puck',
    modulationStyle: 'Lively, charismatic male voice (Puck) — natural 1.0x conversational spark and expressive human timing',
    tags: ['Expressive', 'Male'],
    description:
      'Energetic, natural male voice speaking at normal speed with crisp emphasis and human flow',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'kore',
    name: 'Kore',
    roleTag: 'Female · Natural',
    label: 'Kore · Female · Natural',
    studioCategory: 'narrator',
    defaultTone: 'balanced',
    neuralVoiceName: 'Kore',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Balanced, everyday human female voice (Kore) — pure natural 1.0x tone, conversational warmth, and smooth flow',
    tags: ['Natural', 'Balanced', 'Female'],
    description:
      'Balanced, warm conversational female voice at normal speed with organic cadence for long reading',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'fenrir',
    name: 'Fenrir',
    roleTag: 'Male · Natural',
    label: 'Fenrir · Male · Natural',
    studioCategory: 'narrator',
    defaultTone: 'balanced',
    neuralVoiceName: 'Fenrir',
    fallbackVoiceName: 'Fenrir',
    modulationStyle: 'Articulate, grounded modern male narrator voice (Fenrir) — clean 1.0x natural speech and crisp human diction',
    tags: ['Natural', 'Balanced', 'Male'],
    description:
      'Articulate, conversational male narrator speaking at normal speed with natural pauses and crisp diction',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'aria',
    name: 'Aria',
    roleTag: 'Female · Calm',
    label: 'Aria · Female · Calm',
    studioCategory: 'narrator',
    defaultTone: 'calm',
    neuralVoiceName: 'Vindemiatrix',
    fallbackVoiceName: 'Vindemiatrix',
    modulationStyle: 'Soothing, gentle female voice (Aria) — natural 1.0x melodic warmth and relaxed evening comfort',
    tags: ['Calm', 'Female'],
    description:
      'Gentle, soothing female voice speaking smoothly at normal 1.0x speed for comfortable listening',
    gender: 'female',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
  {
    id: 'charon',
    name: 'Charon',
    roleTag: 'Male · Deep',
    label: 'Charon · Male · Deep',
    studioCategory: 'narrator',
    defaultTone: 'calm',
    neuralVoiceName: 'Charon',
    fallbackVoiceName: 'Charon',
    modulationStyle: 'Rich, natural documentary baritone voice (Charon) — steady 1.0x clear warmth and composed authority',
    tags: ['Deep', 'Male', 'Calm'],
    description:
      'Resonant, natural male baritone speaking clearly at normal speed for lectures and books',
    gender: 'male',
    pitchOffset: 0,
    rateMultiplier: 1.0,
    defaultPitch: 1.0,
    defaultVolume: 1.0,
  },
];

export type RoleProfileType = 'teacher' | 'balanced' | 'narrator';

export interface ResolvedVoiceProfileBinding {
  personaId: string;
  voiceName: string;
  gender: 'female' | 'male';
  neuralVoiceName: NeuralVoiceModel;
  fallbackVoiceName: NeuralVoiceModel;
  category: StudioVoiceCategory;
  tone: StudioTone;
  roleProfile: RoleProfileType;
  pitch: number;
  rateMultiplier: number;
  defaultPace: number;
  volume: number;
  expressive: boolean;
  interSentencePauseMs: number;
  pitchModulationAmount: number;
  preferredSystemVoiceNames: string[];
  voiceLockKey: string;
  modulationStyle: string;
}

const PERSONA_BY_ID = new Map(DEFAULT_VOICE_PERSONAS.map((p) => [p.id.toLowerCase(), p]));

export function isValidNeuralVoiceModel(value: unknown): value is NeuralVoiceModel {
  return (
    typeof value === 'string' &&
    (VALID_NEURAL_VOICE_MODELS as readonly string[]).includes(value)
  );
}

function buildPreferredSystemVoiceNames(
  voiceName: string,
  neuralVoiceName: NeuralVoiceModel,
  gender: 'female' | 'male',
  roleProfile: RoleProfileType,
  preferredLangCode?: string
): string[] {
  const baseByGender: string[] =
    gender === 'female'
      ? roleProfile === 'teacher'
        ? ['Swara', 'Neerja', 'Jenny', 'Aria', 'Samantha', 'Google US English']
        : roleProfile === 'balanced'
        ? ['Neerja', 'Jenny', 'Google US English', 'Samantha', 'Swara', 'Karen']
        : ['Aria', 'Swara', 'Samantha', 'Moira', 'Tessa', 'Serena', 'Jenny']
      : roleProfile === 'narrator'
      ? ['Prabhat', 'Madhur', 'Daniel', 'Arthur', 'Guy']
      : roleProfile === 'teacher'
      ? ['Prabhat', 'Madhur', 'Guy', 'Daniel', 'Rishi']
      : ['Guy', 'Prabhat', 'Daniel', 'Alex', 'Oliver', 'Madhur'];

  const langSpecific: string[] =
    preferredLangCode === 'ur'
      ? gender === 'female'
        ? ['Uzma', 'Salma', 'Swara', 'Zainab']
        : ['Asad', 'Faiz', 'Prabhat', 'Tariq']
      : preferredLangCode === 'ar'
      ? gender === 'female'
        ? ['Zariyah', 'Salma', 'Fatima', 'Layla']
        : ['Hamed', 'Majed', 'Hamza', 'Umar']
      : [];

  return Array.from(
    new Set([voiceName, neuralVoiceName, ...langSpecific, ...baseByGender].filter(Boolean))
  );
}

export function resolveVoiceProfileBinding(
  persona?: Partial<VoicePersona> | null,
  overrideCategory?: StudioVoiceCategory,
  overrideTone?: StudioTone
): ResolvedVoiceProfileBinding {
  const baseDefault = PERSONA_BY_ID.get('meera') || DEFAULT_VOICE_PERSONAS[0];
  const rawId = (persona?.id || baseDefault.id).trim();
  const known = PERSONA_BY_ID.get(rawId.toLowerCase());
  const gender: 'female' | 'male' =
    persona?.gender || known?.gender || 'female';

  const descriptorText = [
    persona?.roleTag,
    persona?.label,
    ...(persona?.tags || []),
    persona?.description,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const category: StudioVoiceCategory =
    overrideCategory ||
    persona?.studioCategory ||
    known?.studioCategory ||
    (/teacher|mentor|educator|guide|tutor/.test(descriptorText)
      ? 'teacher'
      : /energetic|expressive|vivid|bright|lively/.test(descriptorText)
      ? 'energetic'
      : 'narrator');

  const tone: StudioTone =
    overrideTone ||
    persona?.defaultTone ||
    known?.defaultTone ||
    (category === 'teacher'
      ? 'teacher'
      : /calm|deep|soothing|bedtime|quiet|gentle/.test(descriptorText)
      ? 'calm'
      : 'balanced');

  const roleProfile: RoleProfileType =
    tone === 'calm'
      ? 'narrator'
      : tone === 'teacher'
      ? 'teacher'
      : tone === 'balanced'
      ? 'balanced'
      : category === 'teacher'
      ? 'teacher'
      : 'narrator';

  let neuralVoiceName: NeuralVoiceModel;
  if (isValidNeuralVoiceModel(persona?.neuralVoiceName)) {
    neuralVoiceName = persona.neuralVoiceName;
  } else if (known && isValidNeuralVoiceModel(known.neuralVoiceName)) {
    neuralVoiceName = known.neuralVoiceName;
  } else if (gender === 'male') {
    if (tone === 'calm' || /deep|baritone/.test(descriptorText)) {
      neuralVoiceName = 'Charon';
    } else if (category === 'teacher') {
      neuralVoiceName = 'Orus';
    } else if (category === 'energetic') {
      neuralVoiceName = 'Puck';
    } else {
      neuralVoiceName = 'Fenrir';
    }
  } else {
    if (category === 'energetic') {
      neuralVoiceName = 'Aoede';
    } else if (tone === 'calm') {
      neuralVoiceName = 'Zephyr';
    } else if (category === 'teacher' && /gentle|soft/.test(descriptorText)) {
      neuralVoiceName = 'Vindemiatrix';
    } else {
      neuralVoiceName = 'Kore';
    }
  }

  const fallbackVoiceName: NeuralVoiceModel = neuralVoiceName;

  const pitch = 1.0;

  const rateMultiplier = Math.max(
    0.7,
    Math.min(
      1.4,
      typeof persona?.rateMultiplier === 'number'
        ? persona.rateMultiplier
        : known?.rateMultiplier ?? 1.0
    )
  );

  const volume = Math.max(
    0,
    Math.min(
      1,
      typeof persona?.defaultVolume === 'number'
        ? persona.defaultVolume
        : known?.defaultVolume ?? 1.0
    )
  );

  const defaultPace =
    roleProfile === 'teacher' ? 0.9 : roleProfile === 'narrator' ? 0.95 : 1.0;

  const expressive =
    tone === 'teacher' ||
    tone === 'balanced' ||
    (tone !== 'calm' && (category === 'teacher' || category === 'energetic'));

  const interSentencePauseMs =
    roleProfile === 'teacher' ? 185 : roleProfile === 'narrator' ? 310 : 90;

  const pitchModulationAmount = 0;

  const voiceName =
    persona?.name?.trim() ||
    known?.name?.trim() ||
    (persona?.label || known?.label || rawId).split('·')[0].trim() ||
    neuralVoiceName;

  const preferredSystemVoiceNames = buildPreferredSystemVoiceNames(
    voiceName,
    neuralVoiceName,
    gender,
    roleProfile,
    persona?.preferredLangCode || known?.preferredLangCode
  );

  const modulationStyle =
    persona?.modulationStyle ||
    known?.modulationStyle ||
    (roleProfile === 'teacher'
      ? 'Patient conversational teacher cadence with natural breathing pauses & gentle modulation'
      : roleProfile === 'narrator'
      ? 'Deeper storytelling narrator rhythm with slower pace & richer tonal pauses'
      : 'Neutral, steady mid-range cadence ideal for long-form non-fiction reading');

  return {
    personaId: rawId,
    voiceName,
    gender,
    neuralVoiceName,
    fallbackVoiceName,
    category,
    tone,
    roleProfile,
    pitch,
    rateMultiplier,
    defaultPace,
    volume,
    expressive,
    interSentencePauseMs,
    pitchModulationAmount,
    preferredSystemVoiceNames,
    voiceLockKey: `${rawId.toLowerCase()}::${neuralVoiceName}::${gender}`,
    modulationStyle,
  };
}

export const DEFAULT_DOCK_MODULES: DockModuleConfig = {
  showTimeline: true,
  showSpeed: true,
  showPitch: false,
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
    const raw = safeStorage.getItem(STORAGE_KEY);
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
  safeStorage.setJson(STORAGE_KEY, next);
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
