import React, { useMemo, useRef, useState } from 'react';
import { FileDown, Layers, Loader2 } from 'lucide-react';
import { findWorldLanguage, isRtlLanguageOrText } from '../data/languages';
import {
  ensureUnicodePdfFontsReady,
  exportLayoutPreservedPdfBlob,
  exportSectionsToPdfBlob,
  type PdfExportSection,
} from '../services/pdfExporter';
import { translateParagraphsAligned } from '../services/translator';
import { triggerBlobDownload } from '../utils/sandboxDownload';
import { KeyedActionLock } from '../utils/actionLock';
import { ErrorBoundary } from './ErrorBoundary';
import type { BookRecord, TranslationMode } from '../types';

interface ExportPdfViewProps {
  book: BookRecord | null;
  activeChapterIndex: number;
  targetLang: string;
  translationMode?: TranslationMode;
  keepTechTerms?: boolean;
  simpleOutput?: boolean;
  translatedCache: Record<string, string[]>;
  onGoToLibrary: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const ExportPdfView: React.FC<ExportPdfViewProps> = ({
  book,
  activeChapterIndex,
  targetLang,
  translationMode = 'free',
  keepTechTerms = false,
  simpleOutput = false,
  translatedCache,
  onGoToLibrary,
  onNotify,
}) => {
  const [scope, setScope] = useState<'chapter' | 'full'>('full');
  const [contentMode, setContentMode] = useState<'original' | 'translated' | 'bilingual'>('translated');
  const [preserveLayout, setPreserveLayout] = useState<boolean>(true);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusStage, setStatusStage] = useState<string>('Rendering PDF pages…');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const exportLockRef = useRef<KeyedActionLock>(new KeyedActionLock());

  const targetMeta = useMemo(() => findWorldLanguage(targetLang), [targetLang]);

  if (!book) {
    return (
      <section className="px-4 sm:px-6 py-16 text-center">
        <p className="font-serif text-xl text-[#1C1917] dark:text-[#F5F2EB]">
          Select a book to export as PDF
        </p>
        <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] mt-1">
          Open a volume from your Library or import a file first.
        </p>
        <button
          type="button"
          onClick={onGoToLibrary}
          className="mt-5 h-[40px] px-4 rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] text-xs font-medium cursor-pointer"
        >
          Open Library
        </button>
      </section>
    );
  }

  const triggerDownload = (blob: Blob, filename: string) => {
    triggerBlobDownload(blob, filename);
  };

  const handleExport = async () => {
    await exportLockRef.current.runLocked('pdf-export', async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setExporting(true);
      setProgress(4);
      setErrorMsg(null);
      setStatusStage('Preparing document export…');

    try {
      const safeTitle =
        book.title
          .replace(/[^a-z0-9\u0900-\u097f]+/gi, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase()
          .slice(0, 48) || 'book';

      // Layout-preserved in-place PDF translation (maintains columns, figures, charts, margins & typography)
      if (book.rawPdfBlob && book.rawPdfBlob.size >= 64 && contentMode === 'translated' && preserveLayout) {
        const activeChap = book.chapters[activeChapterIndex];
        const pageRange =
          scope === 'chapter' && activeChap?.startPage && activeChap?.endPage
            ? { start: activeChap.startPage, end: activeChap.endPage }
            : undefined;

        const blob = await exportLayoutPreservedPdfBlob(
          book.rawPdfBlob,
          book.language || 'auto',
          targetLang,
          translationMode,
          keepTechTerms,
          (pct, stage) => {
            setProgress(pct);
            if (stage) setStatusStage(stage);
          },
          controller.signal,
          pageRange,
          simpleOutput
        );

        triggerDownload(blob, `${safeTitle}-${targetLang}-layout.pdf`);
        onNotify?.(`Exported layout-preserved PDF (${targetMeta.shortLabel}).`, 'success');
        return;
      }

      // Raw original PDF export when preserving layout
      if (book.rawPdfBlob && book.rawPdfBlob.size >= 64 && contentMode === 'original' && preserveLayout && scope === 'full') {
        setProgress(90);
        setStatusStage('Downloading original PDF…');
        triggerDownload(book.rawPdfBlob, `${safeTitle}-original.pdf`);
        onNotify?.(`Downloaded original PDF (${book.title}).`, 'success');
        return;
      }

      const chaptersToExport =
        scope === 'chapter'
          ? [book.chapters[activeChapterIndex]].filter(Boolean)
          : book.chapters;

      const sections: PdfExportSection[] = [];
      for (let i = 0; i < chaptersToExport.length; i++) {
        if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const ch = chaptersToExport[i];
        const specificKey = `${book.id}::${ch.index}::${targetLang}::${translationMode}::${
          keepTechTerms ? '1' : '0'
        }::${simpleOutput ? '1' : '0'}`;
        let transParas =
          translatedCache[specificKey] || translatedCache[`${book.id}::${ch.index}::${targetLang}`];

        if (contentMode !== 'original' && (!transParas || !transParas.some(Boolean))) {
          setStatusStage(`Translating ${ch.title} to ${targetMeta.shortLabel}…`);
          transParas = await translateParagraphsAligned(
            ch.paragraphs,
            book.language || 'auto',
            targetLang,
            (_partial, pct) => {
              const overall = Math.round(((i + pct / 100) / Math.max(1, chaptersToExport.length)) * 75);
              setProgress(Math.max(5, overall));
            },
            controller.signal,
            { mode: translationMode, keepTechTerms, simple: simpleOutput }
          );
        }

        if (contentMode === 'original') {
          sections.push({
            heading: ch.title,
            paragraphs: ch.paragraphs,
            rtl: isRtlLanguageOrText(book.language, ch.paragraphs[0]),
          });
        } else if (contentMode === 'translated') {
          sections.push({
            heading: `${ch.title} (${targetMeta.shortLabel})`,
            paragraphs:
              transParas && transParas.some(Boolean)
                ? transParas.map((p, idx) => p || ch.paragraphs[idx])
                : ch.paragraphs,
            rtl: targetMeta.rtl || isRtlLanguageOrText(targetLang, transParas?.[0]),
          });
        } else {
          const interleaved: string[] = [];
          ch.paragraphs.forEach((orig, idx) => {
            interleaved.push(orig);
            const tr = transParas?.[idx];
            if (tr) {
              const trRtl = targetMeta.rtl || isRtlLanguageOrText(targetLang, tr);
              interleaved.push(trRtl ? tr : `→ ${tr}`);
            }
          });
          sections.push({
            heading: ch.title,
            paragraphs: interleaved,
            rtl: false,
          });
        }
      }

      setStatusStage('Loading Unicode fonts & rendering PDF pages…');
      const fontSample = sections
        .slice(0, 2)
        .map((s) => `${s.heading} ${s.paragraphs.slice(0, 3).join(' ')}`)
        .join(' ');
      await ensureUnicodePdfFontsReady(fontSample, targetLang);

      const blob = await exportSectionsToPdfBlob(
        book.title,
        `${book.author} · ${contentMode.toUpperCase()} (${targetMeta.label})`,
        sections,
        (pct) => setProgress(75 + Math.round(pct * 0.25))
      );

      triggerDownload(blob, `${safeTitle}-${contentMode}-${targetLang}.pdf`);
      onNotify?.(`Exported ${contentMode} PDF (${targetMeta.shortLabel}).`, 'success');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        onNotify?.('PDF export cancelled.', 'info');
      } else {
        const msg = err instanceof Error ? err.message : 'PDF export failed.';
        setErrorMsg(msg);
        onNotify?.(msg, 'error');
      }
    } finally {
      setExporting(false);
      setProgress(0);
    }
    });
  };

  return (
    <section className="px-4 sm:px-6 py-6 sm:py-8 space-y-6 max-w-2xl mx-auto">
      <div className="pb-4 border-b border-[#D6CEBE] dark:border-[#3A342E]">
        <p className="text-xs uppercase tracking-widest text-[#57534E] dark:text-[#B8B0A4]">
          Offline Unicode PDF Publisher
        </p>
        <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] dark:text-[#F5F2EB] mt-1">
          Export PDF
        </h1>
        <p className="text-sm text-[#57534E] dark:text-[#B8B0A4] mt-1">
          Generate a clean, printable multi-page PDF of “{book.title}” with full Unicode script support ({targetMeta.label}).
        </p>
      </div>

      <ErrorBoundary
        scope="PDF Exporter Controls"
        compact
        resetKeys={[book.id, scope, contentMode, targetLang]}
        onReset={() => {
          setExporting(false);
          setProgress(0);
          setErrorMsg(null);
        }}
      >
      <div className="space-y-4 p-5 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/60 dark:bg-[#201D1A]">
        <div>
          <label className="block text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] mb-1.5">
            Export Scope
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={exporting}
              onClick={() => setScope('full')}
              className={`h-[38px] rounded-md text-xs font-medium border cursor-pointer ${
                scope === 'full'
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] border-[#1C1917] dark:border-[#F5F2EB]'
                  : 'bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] border-[#D6CEBE] dark:border-[#3A342E]'
              }`}
            >
              Full Book ({book.chapters.length} chapters)
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => setScope('chapter')}
              className={`h-[38px] rounded-md text-xs font-medium border cursor-pointer ${
                scope === 'chapter'
                  ? 'bg-[#1C1917] dark:bg-[#F5F2EB] text-[#FBF9F5] dark:text-[#161412] border-[#1C1917] dark:border-[#F5F2EB]'
                  : 'bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] border-[#D6CEBE] dark:border-[#3A342E]'
              }`}
            >
              Current Chapter (Ch {activeChapterIndex + 1})
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] mb-1.5">
            Language Content
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'original', label: 'Original Only' },
                { id: 'translated', label: `${targetMeta.shortLabel} Only` },
                { id: 'bilingual', label: 'Bilingual' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={exporting}
                onClick={() => setContentMode(opt.id)}
                className={`h-[38px] px-2 rounded-md text-xs font-medium border cursor-pointer truncate ${
                  contentMode === opt.id
                    ? 'bg-[#9A3412] text-[#FBF9F5] border-[#9A3412]'
                    : 'bg-[#FBF9F5] dark:bg-[#161412] text-[#1C1917] dark:text-[#F5F2EB] border-[#D6CEBE] dark:border-[#3A342E]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {book.rawPdfBlob && contentMode !== 'bilingual' && (
          <label className="flex items-start gap-2.5 p-3 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#161412] cursor-pointer">
            <input
              type="checkbox"
              disabled={exporting}
              checked={preserveLayout}
              onChange={(e) => setPreserveLayout(e.target.checked)}
              className="mt-0.5 rounded border-[#D6CEBE] accent-[#9A3412]"
            />
            <div className="text-xs">
              <div className="font-medium text-[#1C1917] dark:text-[#F5F2EB] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#EA580C]" />
                Preserve Original Visual PDF Layout
              </div>
              <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] mt-0.5">
                Translates text directly inside its original columns, figures, charts, borders, and page formatting.
              </p>
            </div>
          </label>
        )}

        {errorMsg && <p className="text-xs text-[#9A3412] dark:text-[#FDBA74]">{errorMsg}</p>}

        {exporting && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4]">
              <span className="truncate pr-2">{statusStage}</span>
              <span>{progress}%</span>
            </div>
            <div className="w-full h-1.5 bg-[#D6CEBE] dark:bg-[#3A342E] rounded-full overflow-hidden">
              <div className="h-full bg-[#9A3412] transition-all duration-150" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={exporting}
            aria-busy={exporting}
            onClick={handleExport}
            className="flex-1 h-[42px] rounded-md bg-[#1C1917] dark:bg-[#F5F2EB] hover:bg-[#292524] dark:hover:bg-[#EBE6DF] disabled:opacity-50 text-[#FBF9F5] dark:text-[#161412] text-xs font-medium flex items-center justify-center gap-2 cursor-pointer"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileDown className="w-4 h-4" />}
            {exporting ? 'Generating PDF…' : 'Generate & Download PDF'}
          </button>

          {exporting && (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="h-[42px] px-4 rounded-md border border-[#D6CEBE] dark:border-[#3A342E] text-xs font-medium text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      </div>
      </ErrorBoundary>
    </section>
  );
};
