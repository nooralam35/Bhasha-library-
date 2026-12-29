import { getCachedFontTtf, saveCachedFontTtf } from './db';
import { isHtmlFallbackResponse, resolveApiUrl } from './platformConfig';

export type SupportedFontFamily =
  | 'Noto Sans'
  | 'Noto Sans Devanagari'
  | 'Noto Naskh Arabic'
  | 'Noto Nastaliq Urdu'
  | 'Noto Sans Bengali'
  | 'Noto Sans Tamil'
  | 'Noto Sans Telugu'
  | 'Noto Sans Gujarati'
  | 'Noto Sans Gurmukhi'
  | 'Noto Sans Kannada'
  | 'Noto Sans Malayalam'
  | 'Noto Sans Oriya'
  | 'Noto Sans Sinhala';

export interface LoadedPdfFontBundle {
  notoSansRegular: ArrayBuffer | null;
  notoSansBold: ArrayBuffer | null;
  notoDevanagariRegular: ArrayBuffer | null;
  notoDevanagariBold: ArrayBuffer | null;
  notoArabicRegular: ArrayBuffer | null;
  notoArabicBold: ArrayBuffer | null;
  notoNastaliqUrduRegular: ArrayBuffer | null;
  loadedKeys: string[];
}

const DIRECT_STATIC_TTF_URLS: Partial<Record<string, string>> = {
  'Noto Sans:400':
    'https://fonts.gstatic.com/s/notosans/v42/o-0mIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjcz6L1SoM-jCpoiyD9A99d.ttf',
  'Noto Sans:700':
    'https://fonts.gstatic.com/s/notosans/v42/o-0mIpQlx3QUlC5A4PNB6Ryti20_6n1iPHjcz6L1SoM-jCpoiyAaBN9d.ttf',
  'Noto Sans Devanagari:400':
    'https://fonts.gstatic.com/s/notosansdevanagari/v33/TuGoUUFzXI5FBtUq5a8bjKYTZjtRU6Sgv3NaV_SNmI0b8QQCQmHn6B2OHjbL_08AlXQly-A.ttf',
  'Noto Sans Devanagari:700':
    'https://fonts.gstatic.com/s/notosansdevanagari/v33/TuGoUUFzXI5FBtUq5a8bjKYTZjtRU6Sgv3NaV_SNmI0b8QQCQmHn6B2OHjbL_08AlZMiy-A.ttf',
  'Noto Naskh Arabic:400':
    'https://fonts.gstatic.com/s/notonaskharabic/v44/RrQ5bpV-9Dd1b1OAGA6M9PkyDuVBePeKNaxcsss0Y7bwvc5krA.ttf',
  'Noto Naskh Arabic:700':
    'https://fonts.gstatic.com/s/notonaskharabic/v44/RrQ5bpV-9Dd1b1OAGA6M9PkyDuVBePeKNaxcsss0Y7bwWslkrA.ttf',
  'Noto Nastaliq Urdu:400':
    'https://fonts.gstatic.com/s/notonastaliqurdu/v23/LhWNMUPbN-oZdNFcBy1-DJYsEoTq5pudQ9L940pGPkB3Qt_-DK0.ttf',
  'Noto Nastaliq Urdu:700':
    'https://fonts.gstatic.com/s/notonastaliqurdu/v23/LhWNMUPbN-oZdNFcBy1-DJYsEoTq5pudQ9L940pGPkB3Qjj5DK0.ttf',
};

const sessionFontBytesCache = new Map<string, ArrayBuffer>();
const inFlightFontRequests = new Map<string, Promise<ArrayBuffer | null>>();
const registeredFontFaces = new Set<string>();

function isValidTrueTypeOrOpenType(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < 1024) return false;
  const view = new DataView(bytes);
  const tag = view.getUint32(0, false);
  // 0x00010000 (TrueType), 'OTTO' (CFF OpenType), 'true' (Apple TTF), 'ttcf' (Collection)
  return tag === 0x00010000 || tag === 0x4f54544f || tag === 0x74727565 || tag === 0x74746366;
}

async function registerBrowserFontFace(
  family: SupportedFontFamily,
  weight: 400 | 700,
  bytes: ArrayBuffer
): Promise<void> {
  const key = `${family}:${weight}`;
  if (
    registeredFontFaces.has(key) ||
    typeof document === 'undefined' ||
    typeof FontFace === 'undefined' ||
    !('fonts' in document)
  ) {
    return;
  }
  try {
    const face = new FontFace(family, bytes.slice(0), {
      weight: String(weight),
      style: 'normal',
    });
    const loaded = await face.load();
    document.fonts.add(loaded);
    registeredFontFaces.add(key);
  } catch {
    // Fallback to existing document fonts or system fonts if FontFace fails
  }
}

function buildFontEndpointUrl(family: SupportedFontFamily, weight: 400 | 700): string | null {
  const path = `/api/font-ttf?family=${encodeURIComponent(family)}&weight=${weight}`;
  const resolved = resolveApiUrl(path);
  if (/^https?:\/\//i.test(resolved)) {
    return resolved;
  }
  if (
    typeof globalThis !== 'undefined' &&
    globalThis.location?.origin &&
    globalThis.location.origin !== 'null'
  ) {
    return `${globalThis.location.origin}${resolved}`;
  }
  return null;
}

export async function loadFontTtfBytes(
  family: SupportedFontFamily,
  weight: 400 | 700 = 400
): Promise<ArrayBuffer | null> {
  const key = `${family}:${weight}`;
  const memHit = sessionFontBytesCache.get(key);
  if (memHit) {
    await registerBrowserFontFace(family, weight, memHit);
    return memHit;
  }

  let pending = inFlightFontRequests.get(key);
  if (!pending) {
    pending = (async () => {
      // 1. Check IndexedDB persistent cache first for instant offline PDF generation
      try {
        const cached = await getCachedFontTtf(key);
        if (cached && isValidTrueTypeOrOpenType(cached)) {
          sessionFontBytesCache.set(key, cached);
          await registerBrowserFontFace(family, weight, cached);
          return cached;
        }
      } catch {
        // Proceed to network fetch
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return null;
      }

      // 2. Fetch via same-origin /api/font-ttf proxy (resolves latest Google Fonts TTF), else direct CDN
      const candidateUrls: string[] = [];
      const localProxy = buildFontEndpointUrl(family, weight);
      if (localProxy) candidateUrls.push(localProxy);
      const directUrl = DIRECT_STATIC_TTF_URLS[key];
      if (directUrl) candidateUrls.push(directUrl);

      for (const url of candidateUrls) {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
          if (!res.ok || isHtmlFallbackResponse(res)) continue;
          const raw = await res.arrayBuffer();
          if (!isValidTrueTypeOrOpenType(raw)) continue;

          sessionFontBytesCache.set(key, raw);
          void saveCachedFontTtf(key, raw, family, weight);
          await registerBrowserFontFace(family, weight, raw);
          return raw;
        } catch {
          // Try next candidate URL
        }
      }

      return null;
    })().finally(() => {
      inFlightFontRequests.delete(key);
    });
    inFlightFontRequests.set(key, pending);
  }

  return pending;
}

export function detectNeededFontFamilies(
  sampleText: string,
  targetLang?: string
): SupportedFontFamily[] {
  const families = new Set<SupportedFontFamily>(['Noto Sans']);
  const lang = (targetLang || '').toLowerCase();

  if (/[\u0900-\u097F]/.test(sampleText) || /^(hi|mr|ne|sa|mai|bho|kok|doi)$/i.test(lang)) {
    families.add('Noto Sans Devanagari');
  }

  const hasUrduChars = /[\u0679\u067E\u0686\u0688\u0691\u0698\u06A9\u06AF\u06BA\u06BE\u06C1\u06C3\u06CC\u06D2]/.test(
    sampleText
  );
  const hasArabicRange = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(
    sampleText
  );

  if (hasUrduChars || /^(ur|fa|ps|ks)$/i.test(lang)) {
    families.add('Noto Nastaliq Urdu');
    families.add('Noto Naskh Arabic');
  } else if (hasArabicRange || /^(ar|sd|ug)$/i.test(lang)) {
    families.add('Noto Naskh Arabic');
  }

  if (/[\u0980-\u09FF]/.test(sampleText) || /^(bn|as)$/i.test(lang)) {
    families.add('Noto Sans Bengali');
  }
  if (/[\u0B80-\u0BFF]/.test(sampleText) || lang === 'ta') {
    families.add('Noto Sans Tamil');
  }
  if (/[\u0C00-\u0C7F]/.test(sampleText) || lang === 'te') {
    families.add('Noto Sans Telugu');
  }
  if (/[\u0A80-\u0AFF]/.test(sampleText) || lang === 'gu') {
    families.add('Noto Sans Gujarati');
  }
  if (/[\u0A00-\u0A7F]/.test(sampleText) || lang === 'pa') {
    families.add('Noto Sans Gurmukhi');
  }
  if (/[\u0C80-\u0CFF]/.test(sampleText) || lang === 'kn') {
    families.add('Noto Sans Kannada');
  }
  if (/[\u0D00-\u0D7F]/.test(sampleText) || lang === 'ml') {
    families.add('Noto Sans Malayalam');
  }
  if (/[\u0B00-\u0B7F]/.test(sampleText) || lang === 'or') {
    families.add('Noto Sans Oriya');
  }
  if (/[\u0D80-\u0DFF]/.test(sampleText) || lang === 'si') {
    families.add('Noto Sans Sinhala');
  }

  return Array.from(families);
}

export async function ensurePdfFontsLoaded(
  sampleText = '',
  targetLang?: string
): Promise<LoadedPdfFontBundle> {
  const needed = detectNeededFontFamilies(sampleText, targetLang);
  const results = new Map<string, ArrayBuffer | null>();

  const tasks: Array<Promise<void>> = [];
  for (const family of needed) {
    tasks.push(
      loadFontTtfBytes(family, 400).then((buf) => {
        results.set(`${family}:400`, buf);
      })
    );
    tasks.push(
      loadFontTtfBytes(family, 700).then((buf) => {
        results.set(`${family}:700`, buf);
      })
    );
  }

  await Promise.race([
    Promise.allSettled(tasks),
    new Promise((resolve) => setTimeout(resolve, 9000)),
  ]);

  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch {
      // Non-fatal
    }
  }

  const loadedKeys: string[] = [];
  for (const [k, v] of results.entries()) {
    if (v) loadedKeys.push(k);
  }

  return {
    notoSansRegular: results.get('Noto Sans:400') || sessionFontBytesCache.get('Noto Sans:400') || null,
    notoSansBold: results.get('Noto Sans:700') || sessionFontBytesCache.get('Noto Sans:700') || null,
    notoDevanagariRegular:
      results.get('Noto Sans Devanagari:400') ||
      sessionFontBytesCache.get('Noto Sans Devanagari:400') ||
      null,
    notoDevanagariBold:
      results.get('Noto Sans Devanagari:700') ||
      sessionFontBytesCache.get('Noto Sans Devanagari:700') ||
      null,
    notoArabicRegular:
      results.get('Noto Naskh Arabic:400') ||
      sessionFontBytesCache.get('Noto Naskh Arabic:400') ||
      null,
    notoArabicBold:
      results.get('Noto Naskh Arabic:700') ||
      sessionFontBytesCache.get('Noto Naskh Arabic:700') ||
      null,
    notoNastaliqUrduRegular:
      results.get('Noto Nastaliq Urdu:400') ||
      sessionFontBytesCache.get('Noto Nastaliq Urdu:400') ||
      null,
    loadedKeys,
  };
}
