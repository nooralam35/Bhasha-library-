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
  'Kore',
  'Aoede',
  'Zephyr',
  'Vindemiatrix',
  'Puck',
  'Fenrir',
  'Orus',
  'Charon',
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
    fallbackVoiceName: 'Charon',
    modulationStyle: 'Deep, calm teacher modulation with patient pauses and warm emphasis',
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
    defaultTone: 'teacher',
    neuralVoiceName: 'Vindemiatrix',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Empathetic, soft mentor cadence with gentle pitch lift on key points',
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Puck',
    fallbackVoiceName: 'Puck',
    modulationStyle: 'Bright, enthusiastic storytelling inflection with crisp dynamic peaks',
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
    defaultTone: 'teacher',
    neuralVoiceName: 'Fenrir',
    fallbackVoiceName: 'Fenrir',
    modulationStyle: 'Steady, articulate educator modulation with structured clause phrasing',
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Aoede',
    fallbackVoiceName: 'Zephyr',
    modulationStyle: 'Vivid, expressive dramatic range with crisp conversational flow',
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
    defaultTone: 'calm',
    neuralVoiceName: 'Zephyr',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Serene, soothing breathy cadence for relaxed continuous reading',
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
    defaultTone: 'teacher',
    neuralVoiceName: 'Kore',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Melodic, balanced teaching modulation with graceful tonal curves',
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
    defaultTone: 'calm',
    neuralVoiceName: 'Charon',
    fallbackVoiceName: 'Charon',
    modulationStyle: 'Thoughtful, resonant baritone cadence with deliberate calm breaths',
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Aoede',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Poised, balanced articulation with clear conversational poise',
    tags: ['Hindi', 'Natural', 'Balanced', 'Female'],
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
    defaultTone: 'teacher',
    neuralVoiceName: 'Orus',
    fallbackVoiceName: 'Fenrir',
    modulationStyle: 'Direct, grounded explanatory modulation with natural emphasis',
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Fenrir',
    fallbackVoiceName: 'Puck',
    modulationStyle: 'Relaxed, conversational narrator flow with warm balanced phrasing',
    tags: ['Natural', 'Balanced', 'Expressive', 'Male'],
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Kore',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Graceful Urdu Adab cadence with warm, natural balanced intonation',
    tags: ['Urdu', 'Female', 'Natural', 'Balanced'],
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
    defaultTone: 'calm',
    neuralVoiceName: 'Charon',
    fallbackVoiceName: 'Charon',
    modulationStyle: 'Dignified, deep literary Urdu cadence with measured scholarly pauses',
    tags: ['Urdu', 'Male', 'Deep', 'Calm'],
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Kore',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Crisp Arabic Fusha makharij with poised, warm conversational rhythm',
    tags: ['Arabic', 'Female', 'Natural', 'Balanced'],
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
    defaultTone: 'calm',
    neuralVoiceName: 'Charon',
    fallbackVoiceName: 'Charon',
    modulationStyle: 'Resonant Arabic Fusha delivery with calm authority and steady pacing',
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
    defaultTone: 'teacher',
    neuralVoiceName: 'Kore',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Warm, patient 0.9x teacher modulation with gentle comma & period breaths',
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
    defaultTone: 'teacher',
    neuralVoiceName: 'Fenrir',
    fallbackVoiceName: 'Fenrir',
    modulationStyle: 'Patient, expressive 0.9x mentor tone with clear emphasis & calm breaths',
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Zephyr',
    fallbackVoiceName: 'Zephyr',
    modulationStyle: 'Vibrant, lively emotional intonation with agile storytelling lift',
    tags: ['Expressive', 'Female'],
    description:
      'Vibrant storyteller with lively intonation, warmth, and emotional phrasing',
    gender: 'female',
    pitchOffset: 0.05,
    rateMultiplier: 1.0,
    defaultPitch: 1.05,
    defaultVolume: 0.95,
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
    modulationStyle: 'Charismatic, energetic mentor modulation with crisp dynamic arcs',
    tags: ['Expressive', 'Male'],
    description:
      'Energetic, charismatic mentor voice with vivid emphasis and natural flow',
    gender: 'male',
    pitchOffset: 0.02,
    rateMultiplier: 1.01,
    defaultPitch: 1.02,
    defaultVolume: 0.95,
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
    modulationStyle: 'Balanced, natural conversational cadence for long effortless listening',
    tags: ['Natural', 'Balanced', 'Female'],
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
    defaultTone: 'balanced',
    neuralVoiceName: 'Fenrir',
    fallbackVoiceName: 'Fenrir',
    modulationStyle: 'Articulate, balanced conversational pacing with natural clause pauses',
    tags: ['Natural', 'Balanced', 'Male'],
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
    defaultTone: 'calm',
    neuralVoiceName: 'Kore',
    fallbackVoiceName: 'Kore',
    modulationStyle: 'Gentle, soothing melodic cadence tailored for quiet evening listening',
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
    defaultTone: 'calm',
    neuralVoiceName: 'Charon',
    fallbackVoiceName: 'Charon',
    modulationStyle: 'Resonant documentary baritone with deliberate rhetorical cadence',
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
        ? ['Swara', 'Neerja', 'Jenny', 'Aria', 'Samantha', 'Kalpana', 'Heera', 'Zira', 'Google US English']
        : roleProfile === 'balanced'
        ? ['Neerja', 'Jenny', 'Google US English', 'Samantha', 'Swara', 'Karen', 'Hazel', 'Zira']
        : ['Aria', 'Swara', 'Samantha', 'Moira', 'Tessa', 'Kalpana', 'Serena', 'Jenny']
      : roleProfile === 'narrator'
      ? ['Prabhat', 'Madhur', 'Daniel', 'George', 'Arthur', 'Ravi', 'Guy', 'David']
      : roleProfile === 'teacher'
      ? ['Prabhat', 'Madhur', 'Guy', 'Daniel', 'Mark', 'Rishi', 'Hemant', 'David']
      : ['Guy', 'Mark', 'Prabhat', 'Daniel', 'Alex', 'Oliver', 'Madhur', 'David'];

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
    category === 'teacher' || tone === 'teacher'
      ? 'teacher'
      : tone === 'balanced'
      ? 'balanced'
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

  const rawPitch =
    typeof persona?.defaultPitch === 'number'
      ? persona.defaultPitch
      : typeof known?.defaultPitch === 'number' && Math.abs(persona?.pitchOffset ?? 0) < 0.001
      ? known.defaultPitch
      : 1 + (typeof persona?.pitchOffset === 'number' ? persona.pitchOffset : known?.pitchOffset ?? 0);
  const pitch = Math.round(Math.max(0.65, Math.min(1.5, rawPitch)) * 100) / 100;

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
    category === 'teacher' ||
    tone === 'teacher' ||
    category === 'energetic' ||
    tone === 'balanced';

  const interSentencePauseMs =
    roleProfile === 'teacher' ? 185 : roleProfile === 'narrator' ? 310 : 90;

  const pitchModulationAmount =
    roleProfile === 'teacher' ? 0.025 : roleProfile === 'narrator' ? -0.02 : 0.0;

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
