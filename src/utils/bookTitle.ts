const KNOWN_AGGREGATOR_PATTERNS: RegExp[] = [
  /\[\s*(?:https?:\/\/)?(?:www\.)?(?:oceanof\s*pdf|pdf\s*drive|z[-\s]?lib(?:rary)?|libgen|anna'?s\s*archive|ebook3000|pdfbooksworld|free[-\s]?ebooks?|manybooks)(?:\.[a-z0-9-]+)*\s*\]/gi,
  /\(\s*(?:https?:\/\/)?(?:www\.)?(?:oceanof\s*pdf|pdf\s*drive|z[-\s]?lib(?:rary)?|libgen|anna'?s\s*archive|ebook3000|pdfbooksworld|free[-\s]?ebooks?|manybooks)(?:\.[a-z0-9-]+)*\s*\)/gi,
  /\b(?:https?:\/\/)?(?:www\.)?oceanof\s*pdf(?:\.[a-z]{2,6})?\b/gi,
  /\b(?:https?:\/\/)?(?:www\.)?pdf\s*drive(?:\.[a-z]{2,6})?\b/gi,
  /\b(?:https?:\/\/)?(?:www\.)?z[-\s]?lib(?:rary)?(?:\.[a-z]{2,6})?\b/gi,
  /\b(?:https?:\/\/)?(?:www\.)?libgen(?:\.[a-z]{2,6})+\b/gi,
  /\b(?:https?:\/\/)?(?:www\.)?anna'?s\s*archive(?:\.[a-z]{2,6})?\b/gi,
  /\b(?:https?:\/\/)?(?:www\.)?(?:ebook3000|pdfbooksworld|free[-\s]?ebooks?|manybooks)(?:\.[a-z]{2,6})+\b/gi,
  /^(?:https?:\/\/)?(?:www\.)[a-z0-9-]+(?:\.[a-z0-9-]+)+[\s\-_|:,·]+/i,
  /[\s\-_|:,·]+(?:https?:\/\/)?(?:www\.)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i,
];

/**
 * Strips file extensions, underscores, and common PDF mirror/watermark domains
 * (e.g. "_OceanofPDF.com_The_Alchemist.pdf" -> "The Alchemist") while keeping
 * genuine titles intact across Latin, Devanagari, Arabic/Urdu, and CJK scripts.
 */
export function sanitizeBookTitle(rawTitle: string): string {
  const input = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (!input) return '';

  const baseClean = input
    .replace(/\.(pdf|epub|txt|mobi|azw3?)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let cleaned = baseClean;
  for (const pattern of KNOWN_AGGREGATOR_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }

  cleaned = cleaned
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/^[\s\-–—_|:,·.]+/, '')
    .replace(/[\s\-–—_|:,·.]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return cleaned || baseClean;
}
