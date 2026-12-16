export const BACKSTAGE_SILENT_TRANSLATION_RULE =
  'Silently detect the source language and perform all translation steps internally backstage without exposing detected language names, intermediate drafts, glosses, analysis notes, or step-by-step reasoning—return only the final formatted target text. Maintain strict Unicode script integrity (proper NFC Devanagari conjuncts, halants, nuktas, vowel matras, anusvara, and danda punctuation) with zero character corruption.';

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeTranslationHtmlEntities(text: string): string {
  if (!text || !text.includes('&')) return text || '';
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp);/g, (full, body: string) => {
    const lower = body.toLowerCase();
    if (lower in NAMED_HTML_ENTITIES) return NAMED_HTML_ENTITIES[lower];
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

/**
 * Ensures Devanagari and multilingual Unicode text preserves canonical script integrity:
 * - NFC normalization (canonical combining mark order for nukta, virama, matras, chandrabindu)
 * - Strips corruption artifacts (\uFFFD replacement char, BOM, soft hyphens)
 * - Repairs stray whitespace accidentally injected between Devanagari base letters and combining marks/matras
 * - Preserves valid virama + ZWJ/ZWNJ half-forms while pruning orphaned zero-width joiners
 */
export function preserveAndRepairDevanagari(text: string): string {
  if (!text) return '';
  let out = decodeTranslationHtmlEntities(text)
    .replace(/[\uFFFD\uFEFF\u00AD]/g, '')
    .normalize('NFC');

  // If Devanagari characters are present, repair spacing/combining-mark integrity
  if (/[\u0900-\u097F]/.test(out)) {
    // Strip stray space between a Devanagari consonant/vowel base and its combining sign/nukta/matra/halant
    out = out.replace(
      /([\u0904-\u0939\u0958-\u0961\u093C\u094D])[ \t]+([\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963]+)/g,
      '$1$2'
    );
    // Repair stray space between virama and ZWJ/ZWNJ half-form joiners
    out = out.replace(/\u094D[ \t]+([\u200C\u200D])/g, '\u094D$1');
    // Prune orphaned ZWJ/ZWNJ not immediately preceded or followed by halant \u094D
    out = out.replace(/(?<!\u094D)[\u200C\u200D](?!\u094D)/g, '');
    // Keep Devanagari danda/double-danda attached cleanly to preceding word
    out = out.replace(/[ \t]+([।॥])/g, '$1');
  }

  return out;
}

const BACKSTAGE_HEADER_LINE_RE =
  /^(?:\[?\s*(?:Detected(?:\s+source)?\s+language|Source\s+language|Target\s+language|Language\s+detected|Step\s*\d+|Internal\s+analysis|Style\s+analysis|Translation(?:\s+notes?)?|Here\s+is(?:\s+the)?(?:\s+(?:literal|direct|standard|final|formatted|translated|literary))?\s*(?:translation|text|output)?|Translated\s+text|Literal\s+translation|Word-for-word\s+translation|Hindi\s+translation|Final\s+(?:formatted\s+)?(?:text|translation|output)|यहाँ[^:\n]{0,40}अनुवाद(?:\s*है)?|पहचाना\s+गया\s+स्रोत|स्रोत\s+भाषा|लक्ष्य\s+भाषा|शब्दशः\s+अनुवाद|सीधा\s+अनुवाद|अनुवाद)\s*(?:\([^)\n]{1,40}\))?\s*:[^\n]*\]?\s*(?:\n+|$))/i;

const INLINE_LABEL_PREFIX_RE =
  /^(?:Detected(?:\s+source)?\s+language|Source\s+language|Target\s+language|Here\s+is(?:\s+the)?(?:\s+(?:literal|direct|standard|final|formatted|translated))?\s*translation|Translation|Translated\s+text|Literal\s+translation|Word-for-word\s+translation|Hindi\s+translation|Final\s+(?:text|translation)|यहाँ[^:\n]{0,40}अनुवाद(?:\s*है)?|शब्दशः\s+अनुवाद|सीधा\s+अनुवाद|अनुवाद)\s*:?\s*/i;

const BRACKET_ROUTE_TAG_RE =
  /^\[(?:auto|[a-z]{2,3}(?:-[A-Za-z]{2,4})?)\s*(?:->|→|=>|to)\s*[a-z]{2,3}(?:-[A-Za-z]{2,4})?\]\s*/i;

/**
 * Removes any leaked backstage artifacts (fenced markdown, detected-language headers,
 * step-by-step preambles, translator notes) and enforces Devanagari/Unicode script integrity.
 */
export function stripBackstageTranslationArtifacts(text: string): string {
  let out = (text || '').trim();
  if (!out) return '';

  const fenced = out.match(/^```[a-zA-Z0-9_-]*\s*\n?([\s\S]*?)\n?```$/);
  if (fenced && fenced[1]) {
    out = fenced[1].trim();
  }

  for (let i = 0; i < 6; i++) {
    let next = out.replace(BACKSTAGE_HEADER_LINE_RE, '').trim();
    next = next.replace(BRACKET_ROUTE_TAG_RE, '').trim();
    next = next.replace(INLINE_LABEL_PREFIX_RE, '').trim();
    if (next === out) break;
    out = next;
  }

  return preserveAndRepairDevanagari(out);
}
