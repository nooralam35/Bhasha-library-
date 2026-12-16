import React, { useEffect, useMemo, useState } from 'react';
import { Check, Download, FileText, Globe, Languages, Loader2, Search, X } from 'lucide-react';
import { isIndianLanguageCode } from '../data/languages';
import { useAppCustomization } from '../services/customizationStore';
import type { TranslatedSaveFormat } from '../services/worldBooks';
import type { TranslationMode, WorldBookResult } from '../types';
import { BookCoverImage } from './BookCoverImage';
import { useAsyncActionLock } from '../utils/actionLock';

export interface SaveFileModalConfirmPayload {
  targetLang: string;
  outputFormat: TranslatedSaveFormat;
  translationMode: TranslationMode;
  keepTechTerms: boolean;
  simpleOutput: boolean;
  preserveVisualLayout: boolean;
}

interface SaveFileLanguageModalProps {
  book: WorldBookResult | null;
  defaultTargetLang: string;
  defaultTranslationMode: TranslationMode;
  defaultKeepTechTerms: boolean;
  defaultSimpleOutput?: boolean;
  isProcessing: boolean;
  progress: { stage: string; percent: number } | null;
  onClose: () => void;
  onConfirm: (payload: SaveFileModalConfirmPayload) => Promise<void>;
}

const QUICK_LANGUAGES = ['hi', 'en', 'ur', 'bn', 'ta', 'te', 'mr', 'gu', 'pa', 'kn', 'ml', 'ar'];

export const SaveFileLanguageModal: React.FC<SaveFileLanguageModalProps> = ({
  book,
  defaultTargetLang,
  defaultTranslationMode,
  defaultKeepTechTerms,
  defaultSimpleOutput = false,
  isProcessing,
  progress,
  onClose,
  onConfirm,
}) => {
  const [selectedLang, setSelectedLang] = useState<string>(defaultTargetLang || 'hi');
  const [langSearch, setLangSearch] = useState<string>('');
  const [langScope, setLangScope] = useState<'all' | 'indian'>('all');
  const [outputFormat, setOutputFormat] = useState<TranslatedSaveFormat>('pdf');
  const [translationMode, setTranslationMode] = useState<TranslationMode>(defaultTranslationMode);
  const [keepTechTerms, setKeepTechTerms] = useState<boolean>(defaultKeepTechTerms);
  const [simpleOutput, setSimpleOutput] = useState<boolean>(defaultSimpleOutput);
  const [preserveVisualLayout, setPreserveVisualLayout] = useState<boolean>(true);
  const { activeLanguages } = useAppCustomization();
  const { runLocked, isPending } = useAsyncActionLock();

  useEffect(() => {
    if (book) {
      setSelectedLang(defaultTargetLang || 'hi');
      setTranslationMode(defaultTranslationMode);
      setKeepTechTerms(defaultKeepTechTerms);
      setSimpleOutput(defaultSimpleOutput);
      setLangSearch('');
    }
  }, [book, defaultTargetLang, defaultTranslationMode, defaultKeepTechTerms, defaultSimpleOutput]);

  const filteredLanguages = useMemo(() => {
    const q = langSearch.trim().toLowerCase();
    const scoped =
      langScope === 'indian'
        ? activeLanguages.filter((l) => Boolean(l.isIndian) || isIndianLanguageCode(l.code))
        : activeLanguages;
    if (!q) return scoped;
    return scoped.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.label.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q)
    );
  }, [langSearch, langScope, activeLanguages]);

  if (!book) return null;

  const originalFormatLabel = book.formats.pdf
    ? 'PDF'
    : book.formats.epub
    ? 'EPUB'
    : book.formats.txt
    ? 'TXT'
    : 'File';

  const selectedLangObj = activeLanguages.find((l) => l.code === selectedLang);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-file-lang-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/55 backdrop-blur-[2px]"
      onClick={() => {
        if (!isProcessing) onClose();
      }}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] flex flex-col overflow-hidden rounded-xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[#1C1917] dark:text-[#F5F2EB] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-[#D6CEBE] dark:border-[#3A342E] flex items-start gap-3 shrink-0">
          <div className="w-11 h-16 rounded overflow-hidden border border-[#D6CEBE] dark:border-[#3A342E] bg-[#EBE6DF] dark:bg-[#2A2622] shrink-0">
            <BookCoverImage
              title={book.title}
              author={book.author}
              category="Save Book"
              coverUrl={book.coverUrl}
              iaIdentifier={book.iaIdentifier}
              alt={book.title}
              className="w-full h-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-wider text-[#9A3412] dark:text-[#FDBA74] font-semibold">
              Save File · Choose Language
            </p>
            <h2 id="save-file-lang-title" className="font-serif text-base font-bold truncate mt-0.5">
              {book.title}
            </h2>
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] truncate">{book.author}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close save language menu"
            className="w-8 h-8 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Selection Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Option: Original Language Direct Save + Instant 1-Click Button */}
          <div
            onClick={() => {
              if (!isProcessing) setSelectedLang('original');
            }}
            className={`w-full p-3 rounded-lg border flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 cursor-pointer transition-colors ${
              selectedLang === 'original'
                ? 'border-[#1C1917] dark:border-[#F5F2EB] bg-[#F3EFE6] dark:bg-[#2A2622]'
                : 'border-[#D6CEBE] dark:border-[#3A342E] hover:bg-[#F3EFE6]/60 dark:hover:bg-[#2A2622]/60'
            }`}
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Globe className="w-3.5 h-3.5 text-[#57534E] dark:text-[#B8B0A4]" />
                <span>Original Scan / Book ({originalFormatLabel === 'File' ? 'PDF' : originalFormatLabel})</span>
                {selectedLang === 'original' && <Check className="w-3.5 h-3.5 text-[#9A3412] shrink-0" />}
              </div>
              <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
                Download original scan PDF or native file immediately without translation.
              </p>
            </div>
            <button
              type="button"
              disabled={isProcessing || isPending('confirm-save')}
              aria-busy={isProcessing || isPending('confirm-save')}
              onClick={(e) => {
                e.stopPropagation();
                void runLocked('confirm-save', () =>
                  onConfirm({
                    targetLang: 'original',
                    outputFormat: 'pdf',
                    translationMode,
                    keepTechTerms,
                    simpleOutput,
                    preserveVisualLayout,
                  })
                );
              }}
              className="h-[34px] px-3 rounded-md bg-[#1C1917] hover:bg-[#292524] dark:bg-[#F5F2EB] dark:hover:bg-[#E7E1D6] disabled:opacity-50 text-[#FBF9F5] dark:text-[#161412] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Save {originalFormatLabel === 'File' ? 'PDF' : originalFormatLabel} Now
            </button>
          </div>

          {/* Searchable World & All Indian Languages Grid */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="save-lang-search"
                className="text-xs font-semibold flex items-center gap-1.5"
              >
                <Languages className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#FDBA74]" />
                Translate Book &amp; Download ({activeLanguages.length} Languages)
              </label>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] p-0.5 text-[11px]">
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => setLangScope('all')}
                    className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
                      langScope === 'all'
                        ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => setLangScope('indian')}
                    className={`px-2 py-0.5 rounded font-medium cursor-pointer transition-colors ${
                      langScope === 'indian'
                        ? 'bg-[#B45309] text-[#FBF9F5]'
                        : 'text-[#57534E] dark:text-[#B8B0A4]'
                    }`}
                  >
                    Indian Only
                  </button>
                </div>
                {selectedLang !== 'original' && selectedLangObj && (
                  <span className="text-[11px] font-medium text-[#9A3412] dark:text-[#FDBA74] truncate max-w-[140px]">
                    {selectedLangObj.label}
                  </span>
                )}
              </div>
            </div>

            {/* Popular Fast Chips */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_LANGUAGES.map((code) => {
                const lang = activeLanguages.find((l) => l.code === code);
                if (!lang) return null;
                const active = selectedLang === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => setSelectedLang(lang.code)}
                    className={`h-[30px] px-2.5 rounded border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#B45309] border-[#B45309] text-[#FBF9F5]'
                        : 'bg-[#F3EFE6]/70 dark:bg-[#2A2622] border-[#D6CEBE] dark:border-[#3A342E] text-[#44403C] dark:text-[#D6CFC4] hover:border-[#B45309]/60'
                    }`}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>

            {/* Language Search Box + Full Scrollable Grid */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#78716C] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="save-lang-search"
                type="search"
                disabled={isProcessing}
                value={langSearch}
                onChange={(e) => setLangSearch(e.target.value)}
                placeholder="Search any language (Hindi, Urdu, Arabic, Sanskrit, Spanish, Korean)..."
                className="w-full h-[36px] pl-8 pr-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] text-xs text-[#1C1917] dark:text-[#F5F2EB] placeholder:text-[#78716C] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30"
              />
            </div>

            <div className="max-h-36 overflow-y-auto rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] p-1.5 grid grid-cols-2 sm:grid-cols-3 gap-1">
              {filteredLanguages.map((lang) => {
                const active = selectedLang === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => setSelectedLang(lang.code)}
                    className={`px-2 py-1.5 rounded text-left text-xs truncate cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:text-[#161412] font-medium'
                        : 'text-[#44403C] dark:text-[#D6CFC4] hover:bg-[#F3EFE6] dark:hover:bg-[#2A2622]'
                    }`}
                  >
                    {lang.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Output Format & Translation Mode (shown when translating) */}
          {selectedLang !== 'original' && (
            <div className="p-3 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#161412]/70 space-y-3">
              <div className="space-y-1.5">
                <p className="text-[11px] uppercase tracking-wider font-semibold text-[#57534E] dark:text-[#B8B0A4]">
                  Download Format
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'pdf', label: 'PDF (.pdf)' },
                      { id: 'txt', label: 'Text (.txt)' },
                      { id: 'html', label: 'Bilingual (.html)' },
                    ] as const
                  ).map((fmt) => {
                    const active = outputFormat === fmt.id;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        disabled={isProcessing}
                        onClick={() => setOutputFormat(fmt.id)}
                        className={`h-[34px] px-2 rounded border text-xs font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#1C1917] border-[#1C1917] text-[#FBF9F5] dark:bg-[#F5F2EB] dark:border-[#F5F2EB] dark:text-[#161412]'
                            : 'bg-[#FBF9F5] dark:bg-[#201D1A] border-[#D6CEBE] dark:border-[#3A342E] text-[#44403C] dark:text-[#D6CFC4]'
                        }`}
                      >
                        <FileText className="w-3 h-3" />
                        {fmt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] uppercase tracking-wider font-semibold text-[#57534E] dark:text-[#B8B0A4]">
                  Translation Accuracy Mode
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'free', label: 'Standard Hindi' },
                      { id: 'tutor', label: 'Respectful Idiom' },
                      { id: 'literal', label: 'Word-for-Word' },
                      { id: 'literary', label: 'Author Voice' },
                      { id: 'transliterate', label: 'Transliterate' },
                    ] as const
                  ).map((m) => {
                    const active = translationMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={isProcessing}
                        onClick={() => setTranslationMode(m.id)}
                        className={`h-[32px] px-2 rounded border text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#B45309] border-[#B45309] text-[#FBF9F5]'
                            : 'bg-[#FBF9F5] dark:bg-[#201D1A] border-[#D6CEBE] dark:border-[#3A342E] text-[#44403C] dark:text-[#D6CFC4]'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isProcessing}
                  checked={simpleOutput}
                  onChange={(e) => setSimpleOutput(e.target.checked)}
                  className="rounded border-[#D6CEBE] accent-[#B45309]"
                />
                <span>Simple, clear words (easy for kids &amp; elders)</span>
              </label>

              <label className="flex items-center gap-2 text-xs text-[#44403C] dark:text-[#D6CFC4] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isProcessing}
                  checked={keepTechTerms}
                  onChange={(e) => setKeepTechTerms(e.target.checked)}
                  className="rounded border-[#D6CEBE] accent-[#B45309]"
                />
                <span>Keep technical terms &amp; acronyms untranslated</span>
              </label>

              {outputFormat === 'pdf' && (
                <label className="flex items-center gap-2 text-xs text-[#44403C] dark:text-[#D6CFC4] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={isProcessing}
                    checked={preserveVisualLayout}
                    onChange={(e) => setPreserveVisualLayout(e.target.checked)}
                    className="rounded border-[#D6CEBE] accent-[#B45309]"
                  />
                  <span>Preserve original PDF layout, columns, figures &amp; formatting</span>
                </label>
              )}
            </div>
          )}

          {/* Live Progress Inside Modal */}
          {isProcessing && progress && (
            <div className="p-3 rounded-lg border border-[#B45309]/40 bg-[#F3EFE6] dark:bg-[#2A2622]">
              <div className="flex items-center justify-between text-xs font-medium mb-1.5">
                <span className="truncate pr-2">{progress.stage}</span>
                <span className="font-mono tabular-nums shrink-0">{progress.percent}%</span>
              </div>
              <div className="w-full h-1.5 bg-[#D6CEBE] dark:bg-[#3A342E] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#B45309] transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-[40px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] hover:text-[#1C1917] dark:hover:text-[#F5F2EB] cursor-pointer transition-colors"
          >
            {isProcessing ? 'Cancel' : 'Close'}
          </button>

          <button
            type="button"
            disabled={isProcessing || isPending('confirm-save')}
            aria-busy={isProcessing || isPending('confirm-save')}
            onClick={() =>
              void runLocked('confirm-save', () =>
                onConfirm({
                  targetLang: selectedLang,
                  outputFormat,
                  translationMode,
                  keepTechTerms,
                  simpleOutput,
                  preserveVisualLayout,
                })
              )
            }
            className="h-[40px] px-4 rounded-md bg-[#B45309] hover:bg-[#9A3412] disabled:opacity-60 text-[#FBF9F5] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            {isProcessing || isPending('confirm-save') ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {isProcessing || isPending('confirm-save')
              ? 'Preparing File…'
              : selectedLang === 'original'
              ? `Save Original ${originalFormatLabel === 'File' ? 'PDF' : originalFormatLabel}`
              : `Translate & Download ${outputFormat.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
};
