const ARABIC_OR_URDU_SCRIPT_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const ISLAMIC_ENGLISH_KEYWORDS_RE =
  /\b(allah|quran|qur'an|hadith|hadeeth|salah|salat|namaz|dua|ramadan|ramazan|surah|ayah|ayat|prophet|muhammad|rasool|nabi|sunnah|jannah|jahannam|tafsir|tafseer|zakat|sadaqah|hajj|umrah|bismillah|inshallah|alhamdulillah|subhanallah|masjid|ummah|shariah|imam|wudu|roza|qibla|kaba|kaaba|sahaba|assalamu\s+alaikum|salam\s+alaikum)\b/i;

/**
 * Returns true only when the source language or text is Arabic/Urdu/Persian or
 * explicitly Islamic religious/Quranic content, so general English/Hindi prose
 * is never forced into Islamic theological Hindi vocabulary.
 */
export function shouldApplyIslamicHindiLexicon(
  slCode: string,
  sourceText = ''
): boolean {
  const baseLang = (slCode || '').toLowerCase().split('-')[0].trim();
  if (baseLang === 'ar' || baseLang === 'ur' || baseLang === 'fa') {
    return true;
  }
  if (sourceText && ARABIC_OR_URDU_SCRIPT_RE.test(sourceText)) {
    return true;
  }
  if (sourceText && ISLAMIC_ENGLISH_KEYWORDS_RE.test(sourceText)) {
    return true;
  }
  return false;
}
