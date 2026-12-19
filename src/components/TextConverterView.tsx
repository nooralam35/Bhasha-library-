import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookPlus,
  Check,
  Copy,
  Download,
  Feather,
  FileDown,
  Languages,
  Loader2,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  findWorldLanguage,
  isIndianLanguageCode,
  isRtlLanguageOrText,
} from '../data/languages';
import { downloadChapterAudioMp3 } from '../services/audioDownloader';
import { speakPhraseOnce, stopPhraseAudio, unlockAudioPlayback } from '../services/audiobookEngine';
import { resolveVoiceProfileBinding, useAppCustomization } from '../services/customizationStore';
import { triggerBlobDownload } from '../utils/sandboxDownload';
import { useAsyncActionLock } from '../utils/actionLock';
import { loadSessionPrefs, saveSessionPrefs } from '../services/sessionStateStore';
import { exportSectionsToPdfBlob, ensureUnicodePdfFontsReady } from '../services/pdfExporter';
import { detectTextLanguage } from '../services/parsers';
import {
  analyzeAndRewriteLiteraryStyle,
  translateParagraphsAligned,
} from '../services/translator';
import type {
  LiteraryStyleAnalysis,
  StudioTone,
  StudioVoiceCategory,
  TranslationMode,
  VoicePersona,
} from '../types';

type TextScalePreset = 'normal' | 'large' | 'xlarge';

interface TextConverterViewProps {
  targetLang: string;
  onChangeTargetLang: (code: string) => void;
  translationMode: TranslationMode;
  onChangeMode?: (mode: TranslationMode) => void;
  keepTechTerms: boolean;
  simpleOutput?: boolean;
  onToggleSimpleOutput?: () => void;
  persona?: VoicePersona;
  studioCategory?: StudioVoiceCategory;
  studioTone?: StudioTone;
  autoTone?: boolean;
  rate?: number;
  pitch?: number;
  volume?: number;
  onSaveAsBook: (
    title: string,
    sourceText: string,
    translatedText: string,
    sourceLang: string,
    targetLang: string
  ) => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const TextConverterView: React.FC<TextConverterViewProps> = ({
  targetLang,
  onChangeTargetLang,
  translationMode,
  onChangeMode,
  keepTechTerms,
  simpleOutput: externalSimple,
  onToggleSimpleOutput,
  persona,
  studioCategory,
  studioTone,
  autoTone = true,
  rate = 0.9,
  pitch,
  volume,
  onSaveAsBook,
  onNotify,
}) => {
  const [sourceLang, setSourceLang] = useState<string>(() => loadSessionPrefs().converterSourceLang);
  const [inputText, setInputText] = useState<string>('');
  const [outputText, setOutputText] = useState<string>('');
  const [aiGeneratedOutput, setAiGeneratedOutput] = useState<string>('');
  const [localSimple, setLocalSimple] = useState<boolean>(false);
  const [autoConvert, setAutoConvert] = useState<boolean>(() => loadSessionPrefs().converterAutoConvert);
  const [indianOnly, setIndianOnly] = useState<boolean>(() => loadSessionPrefs().converterIndianOnly);
  const [textScale, setTextScale] = useState<TextScalePreset>(() => loadSessionPrefs().converterTextScale);
  const [converting, setConverting] = useState<boolean>(false);
  const [speaking, setSpeaking] = useState<boolean>(false);
  const [downloadingMp3, setDownloadingMp3] = useState<boolean>(false);
  const [sameLanguageRewrite, setSameLanguageRewrite] = useState<boolean>(false);
  const [styleAnalysis, setStyleAnalysis] = useState<LiteraryStyleAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const { activeLanguages } = useAppCustomization();
  const { runLocked, isPending } = useAsyncActionLock();

  useEffect(() => {
    saveSessionPrefs({
      converterSourceLang: sourceLang,
      converterAutoConvert: autoConvert,
      converterIndianOnly: indianOnly,
      converterTextScale: textScale,
    });
  }, [sourceLang, autoConvert, indianOnly, textScale]);

  const isSimple = typeof externalSimple === 'boolean' ? externalSimple : localSimple;
  const handleToggleSimple = () => {
    if (onToggleSimpleOutput) {
      onToggleSimpleOutput();
    } else {
      setLocalSimple((v) => !v);
    }
  };

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      stopPhraseAudio();
    };
  }, []);

  const targetMeta = useMemo(() => findWorldLanguage(targetLang), [targetLang]);
  const sourceMeta = useMemo(
    () => (sourceLang === 'auto' ? null : findWorldLanguage(sourceLang)),
    [sourceLang]
  );

  const visibleLanguages = useMemo(() => {
    if (!indianOnly) return activeLanguages;
    return activeLanguages.filter(
      (lang) =>
        lang.isIndian ||
        isIndianLanguageCode(lang.code) ||
        lang.code === targetLang ||
        lang.code === sourceLang ||
        lang.code === 'ar' ||
        lang.code === 'en'
    );
  }, [activeLanguages, indianOnly, targetLang, sourceLang]);

  const isManuallyEdited = Boolean(aiGeneratedOutput && outputText !== aiGeneratedOutput);

  const effectiveOutputLang = sameLanguageRewrite
    ? sourceLang === 'auto'
      ? 'en'
      : sourceLang
    : targetLang;
  const outputMeta = useMemo(
    () => findWorldLanguage(effectiveOutputLang),
    [effectiveOutputLang]
  );

  const runConversion = async (
    textToConvert: string,
    overrideSourceLang?: string,
    overrideTargetLang?: string,
    overrideMode?: TranslationMode,
    overrideSameLanguage?: boolean
  ) => {
    const trimmed = textToConvert.trim();
    if (!trimmed) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setConverting(true);
    setError(null);

    try {
      const effectiveMode = overrideMode || translationMode;
      const effectiveSource = overrideSourceLang || sourceLang;
      const useSameLang =
        typeof overrideSameLanguage === 'boolean' ? overrideSameLanguage : sameLanguageRewrite;
      const effectiveTarget =
        effectiveMode === 'literary' && useSameLang
          ? 'same'
          : overrideTargetLang || targetLang;

      if (effectiveMode === 'literary') {
        const result = await analyzeAndRewriteLiteraryStyle(
          trimmed,
          effectiveSource,
          effectiveTarget,
          controller.signal
        );
        if (!controller.signal.aborted) {
          setStyleAnalysis(result.analysis);
          setAiGeneratedOutput(result.rewrittenText);
          setOutputText(result.rewrittenText);
        }
      } else {
        setStyleAnalysis(null);
        const paragraphs = trimmed.split(/\n{2,}/);
        const translatedParas = await translateParagraphsAligned(
          paragraphs,
          effectiveSource,
          effectiveTarget,
          () => {},
          controller.signal,
          { mode: effectiveMode, keepTechTerms, simple: isSimple }
        );
        if (!controller.signal.aborted) {
          const joined = translatedParas.join('\n\n');
          setAiGeneratedOutput(joined);
          setOutputText(joined);
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Conversion failed.');
    } finally {
      if (!controller.signal.aborted) {
        setConverting(false);
      }
    }
  };

  const handleConvert = () => {
    void runLocked('convert', () => runConversion(inputText), { cooldownMs: 250 });
  };

  const handleAnalyzeAndRewriteAuthorVoice = () => {
    void runLocked(
      'analyze-rewrite',
      () => {
        if (onChangeMode && translationMode !== 'literary') {
          onChangeMode('literary');
        }
        if (inputText.trim()) {
          return runConversion(inputText, sourceLang, targetLang, 'literary', sameLanguageRewrite);
        }
      },
      { cooldownMs: 250 }
    );
  };

  useEffect(() => {
    if (!autoConvert) return;
    const trimmed = inputText.trim();
    if (!trimmed) {
      setOutputText('');
      setAiGeneratedOutput('');
      return;
    }
    const timer = window.setTimeout(() => {
      void runConversion(trimmed);
    }, 520);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoConvert, inputText, sourceLang, targetLang, translationMode, keepTechTerms, isSimple]);

  const handleAnyToDevanagariPreset = () => {
    if (onChangeMode) onChangeMode('transliterate');
    if (targetLang !== 'hi') onChangeTargetLang('hi');
    setSourceLang('auto');
    if (inputText.trim()) {
      void runConversion(inputText, 'auto', 'hi', 'transliterate');
    }
  };

  const handleAnyToTargetTranslatePreset = () => {
    if (onChangeMode && translationMode === 'transliterate') {
      onChangeMode('free');
    }
    setSourceLang('auto');
    if (inputText.trim()) {
      void runConversion(
        inputText,
        'auto',
        targetLang,
        translationMode === 'transliterate' ? 'free' : translationMode
      );
    }
  };

  const handleSwap = () => {
    if (sourceLang === 'auto') {
      setSourceLang(targetLang);
      onChangeTargetLang('en');
    } else {
      const prevSource = sourceLang;
      setSourceLang(targetLang);
      onChangeTargetLang(prevSource);
    }
    if (outputText) {
      setInputText(outputText);
      setOutputText(inputText);
      setAiGeneratedOutput(inputText);
    }
  };

  const handleCopy = async () => {
    if (!outputText) return;
    await navigator.clipboard.writeText(outputText).catch(() => {});
    setCopied(true);
    onNotify?.('Converted text copied to clipboard.', 'success');
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadPdf = async () => {
    const content = outputText || inputText;
    if (!content.trim()) return;
    await runLocked(
      'download-pdf',
      async () => {
        setError(null);
        try {
          await ensureUnicodePdfFontsReady(content, effectiveOutputLang);
          const blob = await exportSectionsToPdfBlob(
            `Manual Translation (${outputMeta.label})`,
            `Converted via BhashaBook · Mode: ${translationMode}${
              translationMode !== 'literary' && isSimple ? ' · Simple Language' : ''
            }`,
            [
              {
                heading: outputMeta.label,
                paragraphs: content.split(/\n{2,}/).filter(Boolean),
                rtl: outputMeta.rtl,
              },
            ]
          );
          triggerBlobDownload(blob, `bhashabook-converted-${effectiveOutputLang}.pdf`);
          onNotify?.(`PDF downloaded (${outputMeta.label}).`, 'success');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to export PDF.';
          setError(msg);
          onNotify?.(msg, 'error');
        }
      },
      { cooldownMs: 300 }
    );
  };

  const handleSpeakText = async (text: string, lang: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (speaking) {
      stopPhraseAudio();
      setSpeaking(false);
      return;
    }
    unlockAudioPlayback();
    setSpeaking(true);
    setError(null);
    const binding = resolveVoiceProfileBinding(persona, studioCategory, studioTone);
    try {
      await speakPhraseOnce(clean, lang, rate, 'neural', {
        pitch: pitch ?? binding.pitch,
        volume: volume ?? binding.volume,
        persona,
        studioCategory: binding.category,
        studioTone: binding.tone,
        autoTone,
        onEnd: () => setSpeaking(false),
      });
    } catch {
      setSpeaking(false);
    }
  };

  const handleDownloadMp3 = async () => {
    const content = (outputText || inputText).trim();
    if (!content) return;
    await runLocked(
      'download-mp3',
      async () => {
        setDownloadingMp3(true);
        setError(null);
        const binding = resolveVoiceProfileBinding(persona, studioCategory, studioTone);
        try {
          await downloadChapterAudioMp3(
            content.split(/(?<=[.!?।\n])\s+/).filter(Boolean),
            outputText.trim()
              ? effectiveOutputLang
              : sourceLang === 'auto'
              ? 'en'
              : sourceLang,
            'converted-text',
            undefined,
            {
              personaId: binding.personaId,
              voice: binding.neuralVoiceName,
              gender: persona?.gender || 'female',
              category: binding.category,
              tone: binding.tone,
              pitch: pitch ?? binding.pitch,
              autoTone,
            }
          );
          onNotify?.('Audio file downloaded.', 'success');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to export MP3 audio.';
          setError(msg);
          onNotify?.(msg, 'error');
        } finally {
          setDownloadingMp3(false);
        }
      },
      { cooldownMs: 300 }
    );
  };

  const wordCount = inputText.trim() ? inputText.trim().split(/\s+/).length : 0;
  const textareaFontClass =
    textScale === 'xlarge'
      ? 'text-[22px] leading-[1.9]'
      : textScale === 'large'
      ? 'text-[18.5px] leading-[1.85]'
      : 'text-[16px] leading-[1.75]';

  const inputIsRtl = isRtlLanguageOrText(sourceLang, inputText);

  return (
    <section className="px-4 sm:px-6 py-6 space-y-4">
      <div className="pb-4 border-b border-[#D6CEBE] dark:border-[#3A342E] flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-widest text-[#57534E] dark:text-[#B8B0A4]">
            Universal Indian &amp; World Language Converter
          </p>
          <h1 className="font-serif text-2xl font-semibold text-[#1C1917] dark:text-[#F5F2EB] mt-1">
            Text Converter &amp; Transliterator
          </h1>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] mt-1">
            Convert, translate, or phonetically transliterate any language into Devanagari or any target language. Edit any result directly below.
          </p>
        </div>

        {onChangeMode && (
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] p-1 shrink-0">
            {(
              [
                { id: 'free', label: 'Standard' },
                { id: 'tutor', label: 'Respectful' },
                { id: 'literal', label: 'Word-for-Word' },
                { id: 'literary', label: 'Author Voice' },
                { id: 'transliterate', label: 'Transliterate' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  onChangeMode(m.id);
                  if (m.id !== 'literary') {
                    setSameLanguageRewrite(false);
                  }
                }}
                className={`h-[30px] px-2.5 rounded text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  translationMode === m.id
                    ? m.id === 'transliterate' || m.id === 'literary'
                      ? 'bg-[#9A3412] text-[#FBF9F5]'
                      : 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                    : 'text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Accessibility, Automation & Indian Language Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#201D1A] p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-0.5">
            <button
              type="button"
              onClick={() => setIndianOnly(false)}
              className={`h-[32px] px-2.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                !indianOnly
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                  : 'text-[#57534E] dark:text-[#B8B0A4]'
              }`}
            >
              All Languages
            </button>
            <button
              type="button"
              onClick={() => setIndianOnly(true)}
              className={`h-[32px] px-2.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                indianOnly
                  ? 'bg-[#9A3412] text-[#FBF9F5]'
                  : 'text-[#57534E] dark:text-[#B8B0A4]'
              }`}
            >
              Indian Languages
            </button>
          </div>

          <button
            type="button"
            disabled={translationMode === 'literary'}
            role="switch"
            aria-checked={translationMode !== 'literary' && isSimple}
            onClick={handleToggleSimple}
            title={
              translationMode === 'literary'
                ? 'Disabled in Author Voice mode so original depth and complexity are never simplified'
                : 'Use simple everyday words'
            }
            className={`h-[34px] px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed transition-colors ${
              translationMode !== 'literary' && isSimple
                ? 'border-[#9A3412] bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-[#44403C] dark:text-[#D6CFC4]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Simple &amp; Clear (Kids / Elders)
          </button>

          <button
            type="button"
            onClick={handleAnalyzeAndRewriteAuthorVoice}
            className={`h-[34px] px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              translationMode === 'literary'
                ? 'border-[#9A3412] bg-[#9A3412]/12 text-[#9A3412] dark:text-[#FDBA74]'
                : 'border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB]'
            }`}
          >
            <Feather className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#FDBA74]" />
            Analyze &amp; Rewrite Style
          </button>

          <button
            type="button"
            onClick={handleAnyToDevanagariPreset}
            className="h-[34px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Languages className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#FDBA74]" />
            Any → Devanagari
          </button>

          <button
            type="button"
            onClick={handleAnyToTargetTranslatePreset}
            className="h-[34px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#EDE7DA] dark:hover:bg-[#2A2622] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Languages className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#FDBA74]" />
            Any → {targetMeta.shortLabel}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-0.5">
            <button
              type="button"
              onClick={() => setAutoConvert(true)}
              className={`h-[32px] px-2.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                autoConvert
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                  : 'text-[#57534E] dark:text-[#B8B0A4]'
              }`}
            >
              Auto AI
            </button>
            <button
              type="button"
              onClick={() => setAutoConvert(false)}
              className={`h-[32px] px-2.5 rounded text-xs font-medium cursor-pointer transition-colors ${
                !autoConvert
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412]'
                  : 'text-[#57534E] dark:text-[#B8B0A4]'
              }`}
            >
              Manual
            </button>
          </div>

          <div
            role="group"
            aria-label="Reading text size"
            className="flex items-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-0.5"
          >
            {(
              [
                { id: 'normal', label: 'A' },
                { id: 'large', label: 'A+' },
                { id: 'xlarge', label: 'A++' },
              ] as const
            ).map((sz) => (
              <button
                key={sz.id}
                type="button"
                onClick={() => setTextScale(sz.id)}
                className={`h-[32px] px-2 rounded text-xs font-semibold cursor-pointer transition-colors ${
                  textScale === sz.id
                    ? 'bg-[#9A3412] text-[#FBF9F5]'
                    : 'text-[#57534E] dark:text-[#B8B0A4]'
                }`}
              >
                {sz.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Language Pair Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Source language"
          value={sourceLang}
          onChange={(e) => setSourceLang(e.target.value)}
          className="flex-1 min-w-[160px] h-[42px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-sm font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
        >
          <option value="auto">Auto Detect Source Language</option>
          {visibleLanguages.map((lang) => (
            <option key={`src-${lang.code}`} value={lang.code}>
              {lang.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={handleSwap}
          aria-label="Swap source and target language"
          className="h-[42px] w-[42px] flex items-center justify-center rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer shrink-0"
        >
          <ArrowLeftRight className="w-4 h-4" />
        </button>

        <select
          aria-label="Target language"
          value={translationMode === 'literary' && sameLanguageRewrite ? 'same' : targetLang}
          onChange={(e) => {
            if (e.target.value === 'same') {
              setSameLanguageRewrite(true);
              if (onChangeMode && translationMode !== 'literary') {
                onChangeMode('literary');
              }
            } else {
              setSameLanguageRewrite(false);
              onChangeTargetLang(e.target.value);
            }
          }}
          className="flex-1 min-w-[160px] h-[42px] px-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-sm font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
        >
          {translationMode === 'literary' && (
            <option value="same">Same as Source (Book Style Rewrite)</option>
          )}
          {visibleLanguages.map((lang) => (
            <option key={`dst-${lang.code}`} value={lang.code}>
              {lang.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={converting || isPending('convert') || !inputText.trim()}
          aria-busy={converting || isPending('convert')}
          onClick={handleConvert}
          className="h-[42px] px-5 rounded-md bg-[#9A3412] hover:bg-[#7C2D12] disabled:opacity-50 text-[#FBF9F5] text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          {converting || isPending('convert') ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : translationMode === 'literary' ? (
            <Feather className="w-4 h-4" />
          ) : (
            <Languages className="w-4 h-4" />
          )}
          {converting || isPending('convert')
            ? translationMode === 'literary'
              ? 'Analyzing & Rewriting…'
              : 'Converting…'
            : translationMode === 'literary'
            ? 'Analyze & Rewrite'
            : 'Convert Text'}
        </button>
      </div>

      {error && (
        <p className="text-xs font-medium text-[#9A3412] dark:text-[#FDBA74] bg-[#9A3412]/10 px-3 py-2 rounded-md">
          {error}
        </p>
      )}

      {styleAnalysis && (
        <div
          aria-label="Original text style analysis"
          className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 border-b border-[#EBE6DF] dark:border-[#3A342E]">
            <h2 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Original Style &amp; Author Voice Analysis
            </h2>
            <span className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
              Preserving full meaning without simplification
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div>
              <div className="text-xs font-semibold text-[#57534E] dark:text-[#B8B0A4]">
                Tone &amp; Atmosphere
              </div>
              <p className="mt-1 text-[#1C1917] dark:text-[#F5F2EB] leading-relaxed">
                {styleAnalysis.tone}
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#57534E] dark:text-[#B8B0A4]">
                Sentence Structure &amp; Cadence
              </div>
              <p className="mt-1 text-[#1C1917] dark:text-[#F5F2EB] leading-relaxed">
                {styleAnalysis.sentenceStructure}
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#57534E] dark:text-[#B8B0A4]">
                Emotional Depth &amp; Subtext
              </div>
              <p className="mt-1 text-[#1C1917] dark:text-[#F5F2EB] leading-relaxed">
                {styleAnalysis.emotionalDepth}
              </p>
            </div>
            <div>
              <div className="text-xs font-semibold text-[#57534E] dark:text-[#B8B0A4]">
                Author’s Voice &amp; Flow
              </div>
              <p className="mt-1 text-[#1C1917] dark:text-[#F5F2EB] leading-relaxed">
                {styleAnalysis.authorVoice}
                {styleAnalysis.cadenceNotes ? ` ${styleAnalysis.cadenceNotes}` : ''}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-side Input & Editable Output */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="flex flex-col rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[#EBE6DF] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#2A2622] flex items-center justify-between text-xs text-[#57534E] dark:text-[#B8B0A4]">
            <span className="font-medium">
              {sourceMeta ? sourceMeta.label : 'Source Text (Auto Detect)'}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono tabular-nums">{wordCount} words</span>
              <button
                type="button"
                disabled={!inputText.trim()}
                onClick={() =>
                  handleSpeakText(
                    inputText,
                    sourceLang === 'auto' ? detectTextLanguage(inputText) : sourceLang
                  )
                }
                aria-label="Listen to source text"
                className="p-1.5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#3A342E] text-[#1C1917] dark:text-[#F5F2EB] disabled:opacity-40 cursor-pointer"
              >
                {speaking ? (
                  <Square className="w-4 h-4 text-[#9A3412]" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                disabled={!inputText}
                onClick={() => {
                  stopPhraseAudio();
                  setSpeaking(false);
                  setInputText('');
                  setOutputText('');
                  setAiGeneratedOutput('');
                  setStyleAnalysis(null);
                }}
                aria-label="Clear source text"
                className="p-1.5 rounded hover:bg-[#EBE6DF] dark:hover:bg-[#3A342E] text-[#78716C] disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
          <textarea
            dir={inputIsRtl ? 'rtl' : 'ltr'}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Paste or type text in any world language here…"
            rows={10}
            className={`w-full p-4 bg-transparent font-serif ${textareaFontClass} text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none resize-y`}
          />
        </div>

        <div className="flex flex-col rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F6F2EA] dark:bg-[#191613] overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-[#E5DEC9] dark:border-[#3A342E] bg-[#EFEAE0] dark:bg-[#2A2622] flex items-center justify-between gap-2 text-xs text-[#57534E] dark:text-[#B8B0A4]">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-medium truncate">
                {sameLanguageRewrite && translationMode === 'literary'
                  ? `${outputMeta.label} (Author Voice)`
                  : outputMeta.label}{' '}
                · Editable Output
              </span>
              {isManuallyEdited && (
                <span className="px-1.5 py-0.5 rounded border border-[#9A3412]/40 bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FDBA74] text-[10px] font-semibold shrink-0">
                  Edited by You
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isManuallyEdited && (
                <button
                  type="button"
                  onClick={() => setOutputText(aiGeneratedOutput)}
                  title="Restore original AI output"
                  className="px-2 py-1 rounded border border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#E5DEC9] dark:hover:bg-[#3A342E] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}
              <button
                type="button"
                disabled={!outputText.trim()}
                onClick={() => handleSpeakText(outputText, effectiveOutputLang)}
                aria-label="Speak converted text"
                className="p-1.5 rounded hover:bg-[#E5DEC9] dark:hover:bg-[#3A342E] text-[#1C1917] dark:text-[#F5F2EB] disabled:opacity-40 cursor-pointer"
              >
                {speaking ? (
                  <Square className="w-4 h-4 text-[#9A3412]" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <button
                type="button"
                disabled={!outputText.trim()}
                onClick={handleCopy}
                aria-label="Copy converted text"
                className="p-1.5 rounded hover:bg-[#E5DEC9] dark:hover:bg-[#3A342E] text-[#1C1917] dark:text-[#F5F2EB] disabled:opacity-40 cursor-pointer"
              >
                {copied ? (
                  <Check className="w-4 h-4 text-[#15803D]" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
          <textarea
            dir={outputMeta.rtl ? 'rtl' : 'ltr'}
            value={outputText}
            onChange={(e) => setOutputText(e.target.value)}
            placeholder="Clear translated or style-matched literary prose appears here — click anywhere to edit manually…"
            rows={10}
            className={`w-full p-4 bg-transparent font-serif ${textareaFontClass} text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none resize-y`}
          />
        </div>
      </div>

      {/* Bottom Manual Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!outputText.trim()}
          onClick={() => handleSpeakText(outputText, effectiveOutputLang)}
          className="h-[40px] px-4 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-40 text-xs font-medium text-[#FBF9F5] dark:text-[#161412] flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
        >
          {speaking ? <Square className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          {speaking ? 'Stop Reading' : 'Read Aloud'}
        </button>

        <button
          type="button"
          disabled={isPending('download-pdf') || !outputText.trim()}
          aria-busy={isPending('download-pdf')}
          onClick={() => void handleDownloadPdf()}
          className="h-[40px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          {isPending('download-pdf') ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileDown className="w-3.5 h-3.5" />
          )}
          {isPending('download-pdf') ? 'Preparing PDF…' : 'Download PDF'}
        </button>

        <button
          type="button"
          disabled={downloadingMp3 || isPending('download-mp3') || !outputText.trim()}
          aria-busy={downloadingMp3 || isPending('download-mp3')}
          onClick={() => void handleDownloadMp3()}
          className="h-[40px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          {downloadingMp3 || isPending('download-mp3') ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Download className="w-3.5 h-3.5" />
          )}
          Download MP3
        </button>

        <button
          type="button"
          disabled={isPending('save-library') || !inputText.trim() || !outputText.trim()}
          aria-busy={isPending('save-library')}
          onClick={() =>
            void runLocked(
              'save-library',
              () =>
                onSaveAsBook(
                  `Manual Conversion (${outputMeta.shortLabel})`,
                  inputText,
                  outputText,
                  sourceLang === 'auto' ? 'en' : sourceLang,
                  effectiveOutputLang
                ),
              { cooldownMs: 600 }
            )
          }
          className="h-[40px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] hover:bg-[#F3EFE6] dark:hover:bg-[#201D1A] disabled:opacity-40 text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          {isPending('save-library') ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <BookPlus className="w-3.5 h-3.5" />
          )}
          Save to Library
        </button>
      </div>
    </section>
  );
};
