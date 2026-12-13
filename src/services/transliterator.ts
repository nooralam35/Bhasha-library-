// Phonetic Arabic & Urdu (Nastaliq/Naskh script) -> Devanagari script transliterator
// Preserves exact vocabulary & phonology (including nukta consonants, izafat, and Arabic solar ال) without altering meaning.

export function hasArabicOrUrduScript(input: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(input || '');
}

export function detectArabicOrUrduLang(input: string): 'ar' | 'ur' | 'fa' | null {
  const clean = (input || '').slice(0, 3000);
  const arabicScript = (clean.match(/[\u0600-\u06FF]/g) || []).length;
  const nonWs = Math.max(1, clean.replace(/\s+/g, '').length);
  if (arabicScript === 0 || (arabicScript / nonWs <= 0.12 && arabicScript < 2)) return null;

  const urduMarkers = (
    clean.match(/[\u0679\u0688\u0691\u06BA\u06C1\u06D2\u06BE\u06AF\u0686\u067E\u0698]/g) || []
  ).length;
  const urduWords = (
    clean.match(/(?:^|\s)(?:کے|کی|کا|کو|میں|ہے|ہیں|نہیں|اور|سے|پر|تھا|تھی|تھے)(?=\s|$)/g) || []
  ).length;
  if (urduMarkers >= 1 || urduWords >= 1) return 'ur';

  const persianMarkers = (
    clean.match(/(?:^|\s)(?:است|در|را|به|از|این|می‌|شد|با)(?=\s|$)/g) || []
  ).length;
  if (persianMarkers >= 2) return 'fa';

  return 'ar';
}

const ARABIC_DIGITS_MAP: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

const PUNCTUATION_MAP: Record<string, string> = {
  '۔': '।',
  '،': ',',
  '؟': '?',
  '؛': ';',
  '٪': '%',
  '«': '"',
  '»': '"',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
};

// High-frequency Urdu / Persian / Islamic lexicon lookup (unvocalized words -> exact Devanagari pronunciation)
const URDU_WORD_LEXICON: Record<string, string> = {
  'اور': 'और',
  'ہے': 'है',
  'ہیں': 'हैं',
  'تھا': 'था',
  'تھی': 'थी',
  'تھے': 'थे',
  'تھیں': 'थीं',
  'کا': 'का',
  'کی': 'की',
  'کے': 'के',
  'کو': 'को',
  'میں': 'में',
  'مے': 'मे',
  'سے': 'से',
  'پر': 'पर',
  'پہ': 'पे',
  'نہیں': 'नहीं',
  'نہ': 'न',
  'مت': 'मत',
  'بھی': 'भी',
  'ہی': 'ही',
  'تو': 'तो',
  'اگر': 'अगर',
  'مگر': 'मगर',
  'لیکن': 'लेकिन',
  'کیونکہ': 'क्योंकि',
  'چونکہ': 'चूँकि',
  'جب': 'जब',
  'تب': 'तब',
  'اب': 'अब',
  'کب': 'कब',
  'وہ': 'वह',
  'یہ': 'यह',
  'اس': 'इस',
  'اسے': 'उसे',
  'ان': 'इन',
  'انہیں': 'उन्हें',
  'انھیں': 'उन्हें',
  'انہوں': 'उन्होंने',
  'جو': 'जो',
  'جس': 'जिस',
  'جن': 'जिन',
  'جنہیں': 'जिन्हें',
  'کون': 'कौन',
  'کیا': 'क्या',
  'کیوں': 'क्यों',
  'کیسے': 'कैसे',
  'کیسا': 'कैसा',
  'کیسی': 'कैसी',
  'کس': 'किस',
  'کسی': 'किसी',
  'سب': 'सब',
  'کچھ': 'कुछ',
  'بہت': 'बहुत',
  'زیادہ': 'ज़्यादा',
  'کم': 'कम',
  'ایک': 'एक',
  'دو': 'दो',
  'تین': 'तीन',
  'چار': 'चार',
  'پانچ': 'पाँच',
  'چھ': 'छह',
  'سات': 'सात',
  'آٹھ': 'आठ',
  'نو': 'नौ',
  'دس': 'दस',
  'ہو': 'हो',
  'ہوا': 'हुआ',
  'ہوئی': 'हुई',
  'ہوئے': 'हुए',
  'ہوتا': 'होता',
  'ہوتی': 'होती',
  'ہوتے': 'होते',
  'ہونا': 'होना',
  'کر': 'कर',
  'کرو': 'करो',
  'کرنا': 'करना',
  'کرتا': 'करता',
  'کرتی': 'करती',
  'کرتے': 'करते',
  'کرنے': 'करने',
  'کیا۔': 'किया।',
  'کیے': 'किए',
  'کئے': 'किए',
  'دیا': 'दिया',
  'دی': 'दी',
  'دے': 'दे',
  'دینا': 'देना',
  'لیا': 'लिया',
  'لی': 'ली',
  'لے': 'ले',
  'لینا': 'लेना',
  'گیا': 'गया',
  'گئی': 'गयी',
  'گئے': 'गए',
  'آیا': 'आया',
  'آئی': 'आयी',
  'آئے': 'आये',
  'جانا': 'जाना',
  'جاتا': 'जाता',
  'جاتی': 'जाती',
  'جاتے': 'जाते',
  'آنا': 'आना',
  'آتا': 'आता',
  'آتی': 'आती',
  'آتے': 'आते',
  'رہا': 'रहा',
  'رہی': 'रही',
  'رہے': 'रहे',
  'سکتا': 'सकता',
  'سکتی': 'सकती',
  'سکتے': 'सकते',
  'چاہیے': 'चाहिए',
  'چاہئے': 'चाहिए',
  'ہم': 'हम',
  'تم': 'तुम',
  'آپ': 'आप',
  'میں۔': 'मैं।',
  'مجھے': 'मुझे',
  'مجھ': 'मुझ',
  'تجھے': 'तुझे',
  'ہمیں': 'हमें',
  'تمہیں': 'तुम्हें',
  'میرا': 'मेरा',
  'میری': 'मेरी',
  'میرے': 'मेरे',
  'ہمارا': 'हमारा',
  'ہماری': 'हमारी',
  'ہمارے': 'हमारे',
  'تمہارا': 'तुम्हारा',
  'تمہاری': 'तुम्हारी',
  'تمہارے': 'तुम्हारे',
  'اپنا': 'अपना',
  'اپنی': 'अपनी',
  'اپنے': 'अपने',
  'یہاں': 'यहाँ',
  'وہاں': 'वहाँ',
  'کہاں': 'कहाँ',
  'جہاں': 'जहाँ',
  'ابھی': 'अभी',
  'کبھی': 'कभी',
  'سدا': 'सदा',
  'ہمیشہ': 'हमेशा',
  'آج': 'आज',
  'کل': 'कल',
  'صبح': 'सुबह',
  'شام': 'शाम',
  'رات': 'रात',
  'دن': 'दिन',
  'سال': 'साल',
  'مہینہ': 'महीना',
  'وقت': 'वक़्त',
  'زمانہ': 'ज़माना',
  'دنیا': 'दुनिया',
  'آخرت': 'आख़िरत',
  'خدا': 'ख़ुदा',
  'اللہ': 'अल्लाह',
  'الرحمن': 'अर-रहमान',
  'الرحیم': 'अर-रहीम',
  'بسم': 'बिस्म',
  'حافظ': 'हाफ़िज़',
  'سلام': 'सलाम',
  'السلام': 'अस्सलाम',
  'علیکم': 'अलैकुम',
  'وعلیکم': 'व अलैकुम',
  'محمد': 'मुहम्मद',
  'رسول': 'रसूल',
  'نبی': 'नबी',
  'قرآن': 'क़ुरआन',
  'حدیث': 'हदीस',
  'کتاب': 'किताब',
  'علم': 'इल्म',
  'عمل': 'अमल',
  'محبت': 'मोहब्बत',
  'عشق': 'इश्क़',
  'دل': 'दिल',
  'جان': 'जान',
  'روح': 'रूह',
  'عقل': 'अक़्ल',
  'فکر': 'फ़िक्र',
  'ذکر': 'ज़िक्र',
  'شکر': 'शुक्र',
  'صبر': 'सब्र',
  'دعا': 'दुआ',
  'نماز': 'नमाज़',
  'روزہ': 'रोज़ा',
  'زکوٰۃ': 'ज़कात',
  'حج': 'हज',
  'جنت': 'जन्नत',
  'جہنم': 'जहन्नम',
  'انسان': 'इंसान',
  'آدمی': 'आदमी',
  'لوگ': 'लोग',
  'شخص': 'शख़्स',
  'دوست': 'दोस्त',
  'دشمن': 'दुश्मन',
  'گھر': 'घर',
  'شہر': 'शहर',
  'ملک': 'मुल्क',
  'وطن': 'वतन',
  'زبان': 'ज़बान',
  'اردو': 'उर्दू',
  'ہندی': 'हिंदी',
  'عربی': 'अरबी',
  'فارسی': 'फ़ारसी',
  'سفر': 'सफ़र',
  'خواب': 'ख़्वाब',
  'صرف': 'सिर्फ़',
  'طرح': 'तरह',
  'بغیر': 'बग़ैर',
  'ساتھ': 'साथ',
  'پاس': 'पास',
  'اوپر': 'ऊपर',
  'نیچے': 'नीचे',
  'پہلے': 'पहले',
  'بعد': 'बाद',
  'اندر': 'अंदर',
  'باہر': 'बाहर',
  'مضمون': 'मज़मून',
  'شعر': 'शेर',
  'غزل': 'ग़ज़ल',
  'نظم': 'नज़्म',
  'کہانی': 'कहानी',
  'بات': 'बात',
  'نام': 'नाम',
  'کام': 'काम',
  'شکریہ': 'शुक्रिया',
  'صاحب': 'साहब',
  'حضور': 'हुज़ूर',
  'جناب': 'जनाब',
  'حقیقت': 'हक़ीक़त',
  'معنی': 'मायनी',
  'مطلب': 'मतलब',
  'سوال': 'सवाल',
  'جواب': 'जवाब',
  'پڑھ': 'पढ़',
  'پڑھنا': 'पढ़ना',
  'لکھ': 'लिख',
  'لکھنا': 'लिखना',
  'سن': 'सुन',
  'سننا': 'सुनना',
  'دیکھ': 'देख',
  'دیکھنا': 'देखना',
  'بول': 'बोल',
  'بولنا': 'बोलना',
  'سمجھ': 'समझ',
  'سمجھنا': 'समझना',
  'بنا': 'बना',
  'بنانا': 'बनाना',
  'رکھ': 'रख',
  'رکھنا': 'रखना',
  'پانی': 'पानी',
  'آگ': 'आग',
  'ہوا۔': 'हवा।',
  'زمین': 'ज़मीन',
  'آسمان': 'आसमान',
  'چاند': 'चाँद',
  'سورج': 'सूरज',
  'ستارہ': 'सितारा',
  'پھول': 'फूल',
  'درخت': 'दरख़्त',
  'خوبصورت': 'ख़ूबसूरत',
  'اچھا': 'अच्छा',
  'اچھی': 'अच्छी',
  'اچھے': 'अच्छे',
  'بڑا': 'बड़ा',
  'بڑی': 'बड़ी',
  'بڑے': 'बड़े',
  'چھوٹا': 'छोटा',
  'چھوٹی': 'छोटी',
  'چھوٹے': 'छोटे',
  'نیا': 'नया',
  'نئی': 'नयी',
  'نئے': 'नये',
  'پرانا': 'पुराना',
  'پرانی': 'पुरानी',
  'پرانے': 'पुराने',
  'سچ': 'सच',
  'جھوٹ': 'झूठ',
  'حق': 'हक़',
  'عدل': 'अद्ल',
  'انصاف': 'इंसाफ़',
  'امید': 'उम्मीद',
  'خوشی': 'ख़ुशी',
  'غم': 'ग़म',
  'درد': 'दर्द',
  'زندگی': 'ज़िंदगी',
  'موت': 'मौत',
  'ہر': 'हर',
  'سر': 'सर',
  'در': 'दर',
  // High-frequency Arabic lexicon (with and without diacritics)
  'الله': 'अल्लाह',
  'لله': 'लिल्लाह',
  'الحمد': 'अल-हम्द',
  'سبحان': 'सुब्हान',
  'مرحبا': 'मरहबा',
  'أهلا': 'अहलन',
  'سهلا': 'सहलन',
  'شكرا': 'शुक्रन',
  'عفوا': 'अफ़्वन',
  'نعم': 'नअम',
  'لا': 'ला',
  'إن': 'इन',
  'شاء': 'शाअ',
  'ما': 'मा',
  'هذا': 'हाज़ा',
  'هذه': 'हाज़िही',
  'ذلك': 'ज़ालिक',
  'من': 'मिन',
  'إلى': 'इला',
  'في': 'फ़ी',
  'على': 'अला',
  'عن': 'अन',
  'مع': 'मअ',
  'بين': 'बैन',
  'قلم': 'क़लम',
  'نور': 'नूर',
  'خير': 'ख़ैर',
  'رحمة': 'रहमत',
  'بركة': 'बरकत',
  'قلب': 'क़ल्ब',
  'بيت': 'बैत',
  'ماء': 'माअ',
  'سماء': 'समाअ',
  'أرض': 'अर्ज़',
  'شمس': 'शम्स',
  'قمر': 'क़मर',
  'يوم': 'यौम',
  'ليل': 'लैल',
  'صباح': 'सबाह',
  'مساء': 'मसाअ',
  'جميل': 'जमील',
  'كبير': 'कबीर',
  'صغير': 'सग़ीर',
  'جديد': 'जदीद',
  'قديم': 'क़दीम',
  'الكتاب': 'अल-किताब',
  'القرآن': 'अल-क़ुरआन',
  'الشمس': 'अश-शम्स',
  'النور': 'अन-नूर',
  'الحق': 'अल-हक़्क़',
};

const BASE_CONSONANT_MAP: Record<string, string> = {
  'ب': 'ब',
  'پ': 'प',
  'ت': 'त',
  'ٹ': 'ट',
  'ث': 'स',
  'ج': 'ज',
  'چ': 'च',
  'ح': 'ह',
  'خ': 'ख़',
  'د': 'द',
  'ڈ': 'ड',
  'ذ': 'ज़',
  'ر': 'र',
  'ڑ': 'ड़',
  'ز': 'ज़',
  'ژ': 'झ़',
  'س': 'स',
  'ش': 'श',
  'ص': 'स',
  'ض': 'ज़',
  'ط': 'त',
  'ظ': 'ज़',
  'غ': 'ग़',
  'ف': 'फ़',
  'ق': 'क़',
  'ک': 'क',
  'ك': 'क',
  'گ': 'ग',
  'ل': 'ल',
  'م': 'म',
  'ن': 'न',
  'ہ': 'ह',
  'ھ': 'ह',
  'ۂ': 'ह',
  'ۃ': 'त',
  'ة': 'त',
};

const ASPIRATED_MAP: Record<string, string> = {
  'ب': 'भ',
  'پ': 'फ',
  'ت': 'थ',
  'ٹ': 'ठ',
  'ج': 'झ',
  'چ': 'छ',
  'د': 'ध',
  'ڈ': 'ढ',
  'ڑ': 'ढ़',
  'ک': 'ख',
  'ك': 'ख',
  'گ': 'घ',
};

const DIACRITICS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u200C\u200D]/g;

const ARABIC_SUN_LETTERS: Record<string, string> = {
  'ت': 'त',
  'ث': 'स',
  'د': 'द',
  'ذ': 'ज़',
  'ر': 'र',
  'ز': 'ज़',
  'س': 'स',
  'ش': 'श',
  'ص': 'स',
  'ض': 'ज़',
  'ط': 'त',
  'ظ': 'ज़',
  'ل': 'ल',
  'ن': 'न',
};

function normalizeUrduToken(word: string): string {
  return word
    .replace(/\u0671/g, 'ا') // alif wasla -> alif
    .replace(/\u064A/g, 'ی') // Arabic ya -> Urdu yeh
    .replace(/\u0643/g, 'ک') // Arabic kaf -> Urdu keheh
    .replace(/\u06C0/g, 'ہ')
    .replace(/\u06D5/g, 'ہ');
}

function transliterateUrduWord(rawWord: string): string {
  if (!rawWord) return '';
  if (!/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(rawWord)) {
    return rawWord;
  }

  const expandedWord = rawWord
    .replace(/ﷺ/g, 'صلی اللہ علیہ وسلم')
    .replace(/ﷻ/g, 'جل جلالہ')
    .replace(/ﷲ/g, 'اللہ')
    .replace(/لا/g, 'لا');

  const normalizedFull = normalizeUrduToken(expandedWord);
  const strippedNoDiacritics = normalizedFull.replace(DIACRITICS_RE, '');

  if (URDU_WORD_LEXICON[normalizedFull]) {
    return URDU_WORD_LEXICON[normalizedFull];
  }
  if (URDU_WORD_LEXICON[strippedNoDiacritics]) {
    return URDU_WORD_LEXICON[strippedNoDiacritics];
  }

  // Handle Arabic alif maqsura at word end (e.g. على -> अला, إلى -> इला, موسى -> मूसा)
  let workingWord = normalizedFull;
  if (workingWord.endsWith('ى') && workingWord.length >= 2) {
    workingWord = workingWord.slice(0, -1) + 'ا';
  }

  // Handle common izafat suffix (-ِ or trailing ِ) cleanly
  let hasTrailingIzafat = false;
  let chars = Array.from(workingWord);
  if (chars.length > 2 && chars[chars.length - 1] === '\u0650') {
    hasTrailingIzafat = true;
    chars = chars.slice(0, -1);
  }

  // Handle Arabic definite article ال (Al- / Solar assimilation e.g. الشمس -> अश-शम्स)
  let prefixAl = '';
  if (chars.length >= 4 && (chars[0] === 'ا' || chars[0] === 'أ') && chars[1] === 'ل') {
    let idxAfterAl = 2;
    while (idxAfterAl < chars.length && DIACRITICS_RE.test(chars[idxAfterAl])) {
      idxAfterAl++;
    }
    const nextCons = chars[idxAfterAl];
    if (nextCons && ARABIC_SUN_LETTERS[nextCons]) {
      prefixAl = `अ${ARABIC_SUN_LETTERS[nextCons]}-`;
    } else {
      prefixAl = 'अल-';
    }
    chars = chars.slice(idxAfterAl);
  }

  let out = '';
  let lastWasConsonant = false;
  let lastMatraOrLongVowel = false;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] || '';
    const prev = i > 0 ? chars[i - 1] : '';

    if (ARABIC_DIGITS_MAP[ch]) {
      out += ARABIC_DIGITS_MAP[ch];
      lastWasConsonant = false;
      lastMatraOrLongVowel = false;
      continue;
    }

    if (PUNCTUATION_MAP[ch]) {
      out += PUNCTUATION_MAP[ch];
      lastWasConsonant = false;
      lastMatraOrLongVowel = false;
      continue;
    }

    // Zero-width non-joiner / joiner / tatweel
    if (ch === '\u200C' || ch === '\u200D' || ch === '\u0640') {
      continue;
    }

    // Explicit short vowels / diacritics
    if (ch === '\u064E') {
      // Zabar / Fatha: inherent 'a'
      if (!lastWasConsonant && i === 0) out += 'अ';
      lastWasConsonant = false;
      lastMatraOrLongVowel = false;
      continue;
    }
    if (ch === '\u064F') {
      // Pesh / Damma
      if (lastWasConsonant) out += 'ु';
      else out += 'उ';
      lastWasConsonant = false;
      lastMatraOrLongVowel = false;
      continue;
    }
    if (ch === '\u0650') {
      // Zer / Kasra
      if (lastWasConsonant) out += 'ि';
      else out += 'इ';
      lastWasConsonant = false;
      lastMatraOrLongVowel = false;
      continue;
    }
    if (ch === '\u064B') {
      // Fathatan (tanwin -an)
      out += 'न';
      lastWasConsonant = true;
      lastMatraOrLongVowel = false;
      continue;
    }
    if (ch === '\u064C' || ch === '\u064D') {
      out += 'न';
      lastWasConsonant = true;
      lastMatraOrLongVowel = false;
      continue;
    }
    if (ch === '\u0651') {
      // Shadda / Tashdid (gemination)
      const lastChar = out.slice(-1);
      if (lastChar && lastWasConsonant) {
        // Geminate last consonant base cleanly if single Devanagari letter
        const matchCons = out.match(/([\u0915-\u0939]\u093C?)$/);
        if (matchCons) {
          out = out.slice(0, -matchCons[1].length) + matchCons[1] + '्' + matchCons[1];
        }
      }
      continue;
    }
    if (ch === '\u0652' || ch === '\u0654' || ch === '\u0655') {
      // Sukun / Hamza marks
      if (ch === '\u0652') lastWasConsonant = false;
      continue;
    }
    if (ch === '\u0670') {
      // Dagger alif
      out += lastWasConsonant ? 'ा' : 'आ';
      lastWasConsonant = false;
      lastMatraOrLongVowel = true;
      continue;
    }

    // Alif with maddah
    if (ch === 'آ') {
      out += lastWasConsonant ? 'ा' : 'आ';
      lastWasConsonant = false;
      lastMatraOrLongVowel = true;
      continue;
    }

    // Alif
    if (ch === 'ا' || ch === 'أ' || ch === 'إ') {
      if (i === 0) {
        if (ch === 'إ') out += 'इ';
        else if (next === '\u064F') {
          out += 'उ';
          i++;
        } else if (next === '\u0650') {
          out += 'इ';
          i++;
        } else if (next === 'و') {
          out += 'ओ';
          i++;
        } else if (next === 'ی' || next === 'ے') {
          out += 'ई';
          i++;
        } else {
          out += 'अ';
        }
        lastWasConsonant = false;
        lastMatraOrLongVowel = false;
      } else if (lastWasConsonant) {
        out += 'ा';
        lastWasConsonant = false;
        lastMatraOrLongVowel = true;
      } else {
        out += 'आ';
        lastWasConsonant = false;
        lastMatraOrLongVowel = true;
      }
      continue;
    }

    // Ain (ع)
    if (ch === 'ع') {
      if (i === 0) {
        if (next === 'و') {
          out += 'ऊ';
          i++;
          lastMatraOrLongVowel = true;
        } else if (next === 'ی') {
          out += 'ई';
          i++;
          lastMatraOrLongVowel = true;
        } else if (next === '\u0650') {
          out += 'इ';
          i++;
          lastMatraOrLongVowel = false;
        } else if (next === '\u064F') {
          out += 'उ';
          i++;
          lastMatraOrLongVowel = false;
        } else {
          out += 'अ';
          lastMatraOrLongVowel = false;
        }
        lastWasConsonant = false;
      } else if (i === chars.length - 1) {
        // final ain behaves like subtle glottal 'a' or dropped after consonant
        lastWasConsonant = false;
        lastMatraOrLongVowel = false;
      } else {
        // medial ain: if following a consonant, vowelize softly
        lastWasConsonant = false;
        lastMatraOrLongVowel = false;
      }
      continue;
    }

    // Hamza carriers (ء، ئ، ؤ)
    if (ch === 'ء') {
      continue;
    }
    if (ch === 'ئ') {
      out += i === chars.length - 1 ? 'ई' : 'इ';
      lastWasConsonant = false;
      lastMatraOrLongVowel = true;
      continue;
    }
    if (ch === 'ؤ') {
      out += lastWasConsonant ? 'ो' : 'ओ';
      lastWasConsonant = false;
      lastMatraOrLongVowel = true;
      continue;
    }

    // Aspirated digraphs (consonant + دو چشمی ھ)
    if (next === 'ھ' && ASPIRATED_MAP[ch]) {
      out += ASPIRATED_MAP[ch];
      i++; // consume ھ
      lastWasConsonant = true;
      lastMatraOrLongVowel = false;
      continue;
    }

    // Noon Ghunna (ں)
    if (ch === 'ں') {
      out += lastMatraOrLongVowel ? 'ँ' : 'ं';
      lastWasConsonant = false;
      lastMatraOrLongVowel = false;
      continue;
    }

    // Waw (و)
    if (ch === 'و') {
      if (i === 0) {
        out += 'व';
        lastWasConsonant = true;
        lastMatraOrLongVowel = false;
      } else if (lastWasConsonant) {
        // Long vowel 'ओ' or 'ऊ' depending on position/diacritics
        if (prev === '\u064F') {
          out = out.slice(0, -1) + 'ू';
        } else if (i === chars.length - 1 || next === 'ں') {
          out += 'ो';
        } else {
          out += 'ो';
        }
        lastWasConsonant = false;
        lastMatraOrLongVowel = true;
      } else {
        out += 'व';
        lastWasConsonant = true;
        lastMatraOrLongVowel = false;
      }
      continue;
    }

    // Choti Yeh (ی)
    if (ch === 'ی') {
      if (i === 0) {
        out += 'य';
        lastWasConsonant = true;
        lastMatraOrLongVowel = false;
      } else if (lastWasConsonant) {
        if (next === 'ں') {
          out += 'े';
        } else if (i === chars.length - 1 || !['ا', 'و', 'ی', 'ے'].includes(next)) {
          out += 'ी';
        } else {
          out += 'ि';
        }
        lastWasConsonant = false;
        lastMatraOrLongVowel = true;
      } else {
        out += 'य';
        lastWasConsonant = true;
        lastMatraOrLongVowel = false;
      }
      continue;
    }

    // Bari Yeh (ے)
    if (ch === 'ے') {
      if (i === 0) {
        out += 'ए';
      } else if (lastWasConsonant) {
        out += 'े';
      } else {
        out += 'ए';
      }
      lastWasConsonant = false;
      lastMatraOrLongVowel = true;
      continue;
    }

    // Final Choti He (ہ) often marks '-a' in Urdu nouns/adjectives (e.g. زمانہ -> ज़माना, مدرسہ -> मदरसा)
    if (ch === 'ہ' && i === chars.length - 1 && i >= 2 && lastWasConsonant && prev !== 'ا' && prev !== 'و') {
      out += 'ा';
      lastWasConsonant = false;
      lastMatraOrLongVowel = true;
      continue;
    }

    // Standard consonants
    if (BASE_CONSONANT_MAP[ch]) {
      out += BASE_CONSONANT_MAP[ch];
      lastWasConsonant = true;
      lastMatraOrLongVowel = false;
      continue;
    }

    out += ch;
    lastWasConsonant = false;
    lastMatraOrLongVowel = false;
  }

  if (hasTrailingIzafat) {
    out += '-ए';
  }

  return prefixAl + out;
}

/**
 * Phonetically transliterates Arabic and Urdu (Nastaliq/Naskh) text into Devanagari script verbatim,
 * preserving batch delimiter tokens (§, §L§, [[TT0]]), whitespace, and line structure.
 */
export function transliterateUrduToDevanagari(input: string): string {
  if (!input) return '';
  // Split preserving delimiter tokens, whitespace, Arabic/Urdu punctuation, and non-Arabic runs
  const tokenRe =
    /(\[\[TT\d+\]\]|\n*\s*§L§\s*\n*|\n*\s*§\s*\n*|[۔،؟؛٪«»‘’“”]+|\s+|[^\s\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]+)/g;
  const parts = input.split(tokenRe);

  return parts
    .map((part) => {
      if (!part) return '';
      if (
        part.startsWith('[[TT') ||
        part.includes('§') ||
        /^\s+$/.test(part)
      ) {
        return part;
      }
      if (/^[۔،؟؛٪«»‘’“”]+$/.test(part)) {
        return part
          .split('')
          .map((c) => PUNCTUATION_MAP[c] || c)
          .join('');
      }
      if (!/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(part)) {
        return part
          .split('')
          .map((c) => PUNCTUATION_MAP[c] || ARABIC_DIGITS_MAP[c] || c)
          .join('');
      }
      return transliterateUrduWord(part);
    })
    .join('');
}

export function transliterateArabicOrUrduToDevanagari(input: string): string {
  return transliterateUrduToDevanagari(input);
}

export function hasDevanagariScript(input: string): boolean {
  return /[\u0900-\u097F]/.test(input || '');
}

const DEVANAGARI_DIGITS_MAP: Record<string, string> = {
  '०': '0',
  '१': '1',
  '२': '2',
  '३': '3',
  '४': '4',
  '५': '5',
  '६': '6',
  '७': '7',
  '८': '8',
  '९': '9',
};

const DEVANAGARI_PUNCTUATION_MAP: Record<string, string> = {
  '।': '۔',
  '॥': '۔',
  ',': '،',
  '?': '؟',
  ';': '؛',
};

const DEVANAGARI_WORD_LEXICON: Record<string, string> = (() => {
  const inverse: Record<string, string> = {};
  for (const [urdu, dev] of Object.entries(URDU_WORD_LEXICON)) {
    const cleanDev = dev.replace(/[।,?]$/g, '').trim();
    const cleanUrdu = urdu.replace(/[۔،؟]$/g, '').trim();
    if (cleanDev && cleanUrdu && !inverse[cleanDev]) {
      inverse[cleanDev] = cleanUrdu;
    }
  }
  return {
    ...inverse,
    'अल्लाह': 'اللہ',
    'ख़ुदा': 'خدا',
    'हाफ़िज़': 'حافظ',
    'मुहम्मद': 'محمد',
    'क़ुरआन': 'قرآن',
    'नमाज़': 'نماز',
    'रोज़ा': 'روزہ',
    'ज़कात': 'زکوٰۃ',
    'हज': 'حج',
    'दुआ': 'دعا',
    'सलाम': 'سلام',
    'अस्सलाम': 'السلام',
    'अलैकुम': 'علیکم',
    'इंशाअल्लाह': 'ان شاء اللہ',
    'माशाअल्लाह': 'ما شاء اللہ',
    'सुब्हानल्लाह': 'سبحان اللہ',
    'अलहम्दुलिल्लाह': 'الحمد للہ',
    'बिस्मिल्लाह': 'بسم اللہ',
    'शुक्रिया': 'شکریہ',
    'मोहब्बत': 'محبت',
    'ज़िंदगी': 'زندگی',
    'किताब': 'کتاب',
    'वक़्त': 'وقت',
    'इंसान': 'انسان',
    'दुनिया': 'دنیا',
    'आख़िरत': 'آخرت',
    'रहमत': 'رحمت',
    'बरकत': 'برکت',
    'दिल': 'دل',
    'دوست': 'دوست',
    'दोस्त': 'دوست',
    'ख़ूबसूरत': 'خوبصورت',
    'मदरसा': 'مدرسہ',
    'हक़ीक़त': 'حقیقت',
    'नहीं': 'نہیں',
    'मैं': 'میں',
    'हूँ': 'ہوں',
    'है': 'ہے',
    'हैं': 'ہیں',
    'और': 'اور',
    'क्या': 'کیا',
    'क्यों': 'کیوں',
    'कैसे': 'کیسے',
    'हाँ': 'ہاں',
    'जी': 'جی',
  };
})();

const DEV_NUKTA_CONSONANTS: Record<string, string> = {
  'क़': 'ق',
  'ख़': 'خ',
  'ग़': 'غ',
  'ज़': 'ز',
  'ड़': 'ڑ',
  'ढ़': 'ڑھ',
  'फ़': 'ف',
  'झ़': 'ژ',
};

const DEV_PLAIN_CONSONANTS: Record<string, string> = {
  'क': 'ک',
  'ख': 'کھ',
  'ग': 'گ',
  'घ': 'گھ',
  'ङ': 'نگ',
  'च': 'چ',
  'छ': 'چھ',
  'ज': 'ج',
  'झ': 'جھ',
  'ञ': 'نی',
  'ट': 'ٹ',
  'ठ': 'ٹھ',
  'ड': 'ڈ',
  'ढ': 'ڈھ',
  'ण': 'ن',
  'त': 'ت',
  'थ': 'تھ',
  'द': 'د',
  'ध': 'دھ',
  'न': 'ن',
  'प': 'پ',
  'फ': 'پھ',
  'ब': 'ب',
  'भ': 'بھ',
  'म': 'م',
  'य': 'ی',
  'र': 'ر',
  'ल': 'ل',
  'ळ': 'ل',
  'व': 'و',
  'श': 'ش',
  'ष': 'ش',
  'स': 'س',
  'ह': 'ہ',
};

const DEV_CONJUNCT_EXCEPTIONS: Record<string, string> = {
  'क्ष': 'کش',
  'त्र': 'تر',
  'ज्ञ': 'گی',
  'श्र': 'شر',
};

const DEV_INDEP_VOWELS: Record<string, string> = {
  'अ': 'ا',
  'आ': 'آ',
  'इ': 'اِ',
  'ई': 'ای',
  'उ': 'اُ',
  'ऊ': 'او',
  'ऋ': 'رِ',
  'ए': 'اے',
  'ऐ': 'اے',
  'ओ': 'او',
  'औ': 'او',
  'ऑ': 'آ',
};

const DEV_MATRAS = new Set(['ा', 'ि', 'ी', 'ु', 'ू', 'ृ', 'े', 'ै', 'ो', 'ौ', 'ॉ', 'ं', 'ँ', 'ः', '्']);

function transliterateDevanagariWordToUrdu(rawWord: string): string {
  if (!rawWord || !/[\u0900-\u097F]/.test(rawWord)) return rawWord;

  const trimmedLookup = rawWord.replace(/[।॥,?؛]+$/g, '');
  if (DEVANAGARI_WORD_LEXICON[rawWord]) {
    return DEVANAGARI_WORD_LEXICON[rawWord];
  }
  if (trimmedLookup && DEVANAGARI_WORD_LEXICON[trimmedLookup]) {
    const tail = rawWord.slice(trimmedLookup.length);
    const mappedTail = tail
      .split('')
      .map((c) => DEVANAGARI_PUNCTUATION_MAP[c] || c)
      .join('');
    return DEVANAGARI_WORD_LEXICON[trimmedLookup] + mappedTail;
  }

  const chars = Array.from(rawWord);
  let out = '';

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] || '';
    const next2 = chars[i + 2] || '';

    if (DEVANAGARI_DIGITS_MAP[ch]) {
      out += DEVANAGARI_DIGITS_MAP[ch];
      continue;
    }
    if (DEVANAGARI_PUNCTUATION_MAP[ch]) {
      out += DEVANAGARI_PUNCTUATION_MAP[ch];
      continue;
    }

    // 3-char Devanagari conjuncts like क्ष, त्र, ज्ञ
    const tri = ch + next + next2;
    if (DEV_CONJUNCT_EXCEPTIONS[tri]) {
      out += DEV_CONJUNCT_EXCEPTIONS[tri];
      i += 2;
      continue;
    }

    // Consonant + Nukta (क़, ख़, ग़, ज़, ड़, ढ़, फ़)
    if (next === '\u093C' && DEV_NUKTA_CONSONANTS[ch + '\u093C']) {
      out += DEV_NUKTA_CONSONANTS[ch + '\u093C'];
      i++;
      continue;
    }

    // Independent vowels
    if (DEV_INDEP_VOWELS[ch]) {
      if (i > 0 && (ch === 'आ' || ch === 'ई' || ch === 'ऊ' || ch === 'ए' || ch === 'ओ')) {
        out += ch === 'आ' ? 'ا' : ch === 'ऊ' || ch === 'ओ' ? 'و' : ch === 'ए' ? 'ے' : 'ی';
      } else {
        out += DEV_INDEP_VOWELS[ch];
      }
      continue;
    }

    // Plain consonants
    if (DEV_PLAIN_CONSONANTS[ch]) {
      out += DEV_PLAIN_CONSONANTS[ch];
      continue;
    }

    // Dependent vowel signs & nasalization
    if (ch === 'ा') {
      out += 'ا';
      continue;
    }
    if (ch === 'ि') {
      // Short 'i' is usually unwritten in unvocalized Urdu; preserve slight hint only medially if needed
      continue;
    }
    if (ch === 'ी') {
      out += 'ی';
      continue;
    }
    if (ch === 'ु') {
      continue;
    }
    if (ch === 'ू' || ch === 'ो' || ch === 'ौ') {
      out += 'و';
      continue;
    }
    if (ch === 'े' || ch === 'ै') {
      const remainingDevanagari = chars.slice(i + 1).some((c) => /[\u0905-\u0939]/.test(c));
      out += remainingDevanagari ? 'ی' : 'ے';
      continue;
    }
    if (ch === 'ॉ') {
      out += 'ا';
      continue;
    }
    if (ch === 'ं' || ch === 'ँ') {
      const atWordEnd =
        i === chars.length - 1 ||
        Boolean(DEVANAGARI_PUNCTUATION_MAP[next]) ||
        (!DEV_MATRAS.has(next) && !/[\u0900-\u097F]/.test(next));
      out += atWordEnd ? 'ں' : 'ن';
      continue;
    }
    if (ch === 'ः') {
      out += 'ہ';
      continue;
    }
    if (ch === '्' || ch === '\u093C') {
      continue;
    }

    out += ch;
  }

  return out;
}

/**
 * Phonetically transliterates Devanagari (Hindi/Marathi/Sanskrit) text into Urdu (Nastaliq) script,
 * preserving batch delimiter tokens (§, §L§, [[TT0]]), whitespace, and line structure.
 */
export function transliterateDevanagariToUrdu(input: string): string {
  if (!input) return '';
  const tokenRe = /(\[\[TT\d+\]\]|\n*\s*§L§\s*\n*|\n*\s*§\s*\n*|[।॥,?؛]+|\s+|[^\s\u0900-\u097F]+)/g;
  const parts = input.split(tokenRe);

  return parts
    .map((part) => {
      if (!part) return '';
      if (part.startsWith('[[TT') || part.includes('§') || /^\s+$/.test(part)) {
        return part;
      }
      if (/^[।॥,?؛]+$/.test(part)) {
        return part
          .split('')
          .map((c) => DEVANAGARI_PUNCTUATION_MAP[c] || c)
          .join('');
      }
      if (!/[\u0900-\u097F]/.test(part)) {
        return part
          .split('')
          .map((c) => DEVANAGARI_PUNCTUATION_MAP[c] || DEVANAGARI_DIGITS_MAP[c] || c)
          .join('');
      }
      return transliterateDevanagariWordToUrdu(part);
    })
    .join('');
}

const ARABIC_TARGET_SCRIPTS = new Set(['ar', 'ur', 'fa', 'ks', 'ps', 'sd', 'ug']);
const DEVANAGARI_TARGET_SCRIPTS = new Set(['hi', 'mr', 'sa', 'ne', 'bho', 'mai', 'doi', 'kok', 'mag', 'hne']);

const INDIC_SCRIPT_BASE_OFFSETS: Array<{ start: number; end: number; offset: number }> = [
  { start: 0x0980, end: 0x09ff, offset: 0x0980 - 0x0900 }, // Bengali / Assamese -> Devanagari
  { start: 0x0a00, end: 0x0a7f, offset: 0x0a00 - 0x0900 }, // Gurmukhi (Punjabi) -> Devanagari
  { start: 0x0a80, end: 0x0aff, offset: 0x0a80 - 0x0900 }, // Gujarati -> Devanagari
  { start: 0x0b00, end: 0x0b7f, offset: 0x0b00 - 0x0900 }, // Odia -> Devanagari
  { start: 0x0b80, end: 0x0bff, offset: 0x0b80 - 0x0900 }, // Tamil -> Devanagari
  { start: 0x0c00, end: 0x0c7f, offset: 0x0c00 - 0x0900 }, // Telugu -> Devanagari
  { start: 0x0c80, end: 0x0cff, offset: 0x0c80 - 0x0900 }, // Kannada -> Devanagari
  { start: 0x0d00, end: 0x0d7f, offset: 0x0d00 - 0x0900 }, // Malayalam -> Devanagari
];

const INDIC_SPECIAL_TO_DEVANAGARI: Record<number, string> = {
  // Bengali/Assamese special chars
  0x09ce: 'त्',
  0x09dc: 'ड़',
  0x09dd: 'ढ़',
  0x09df: 'य़',
  0x09f0: 'र',
  0x09f1: 'व',
  // Gurmukhi special chars (Tippi, Addak, Bindi, Nukta letters)
  0x0a70: 'ं',
  0x0a71: '', // Addak marks gemination handled in pass
  0x0a72: 'इ',
  0x0a73: 'उ',
  0x0a59: 'ख़',
  0x0a5a: 'ग़',
  0x0a5b: 'ज़',
  0x0a5c: 'ड़',
  0x0a5e: 'फ़',
  // Tamil approximations for stops
  0x0bb1: 'र',
  0x0bb4: 'ऴ',
  0x0ba9: 'न',
};

const VALID_DEVANAGARI_BLOCK_CODEPOINTS = new Set<number>([
  0x0901, 0x0902, 0x0903, 0x0905, 0x0906, 0x0907, 0x0908, 0x0909, 0x090a, 0x090b, 0x090e, 0x090f,
  0x0910, 0x0912, 0x0913, 0x0914, 0x0915, 0x0916, 0x0917, 0x0918, 0x0919, 0x091a, 0x091b, 0x091c,
  0x091d, 0x091e, 0x091f, 0x0920, 0x0921, 0x0922, 0x0923, 0x0924, 0x0925, 0x0926, 0x0927, 0x0928,
  0x0929, 0x092a, 0x092b, 0x092c, 0x092d, 0x092e, 0x092f, 0x0930, 0x0931, 0x0932, 0x0933, 0x0934,
  0x0935, 0x0936, 0x0937, 0x0938, 0x0939, 0x093c, 0x093d, 0x093e, 0x093f, 0x0940, 0x0941, 0x0942,
  0x0943, 0x0946, 0x0947, 0x0948, 0x094a, 0x094b, 0x094c, 0x094d, 0x0958, 0x0959, 0x095a, 0x095b,
  0x095c, 0x095d, 0x095e, 0x095f, 0x0964, 0x0965, 0x0966, 0x0967, 0x0968, 0x0969, 0x096a, 0x096b,
  0x096c, 0x096d, 0x096e, 0x096f,
]);

function hasRegionalIndicScript(text: string): boolean {
  return /[\u0980-\u0D7F]/.test(text);
}

function transliterateRegionalIndicToDevanagari(input: string): string {
  const tokenRe = /(\[\[TT\d+\]\]|\n*\s*§L§\s*\n*|\n*\s*§\s*\n*)/g;
  const segments = input.split(tokenRe);
  return segments
    .map((seg) => {
      if (!seg || seg.startsWith('[[TT') || seg.includes('§')) return seg;
      let out = '';
      const chars = Array.from(seg);
      for (let i = 0; i < chars.length; i++) {
        const cp = chars[i].codePointAt(0) ?? 0;
        if (INDIC_SPECIAL_TO_DEVANAGARI[cp] !== undefined) {
          if (cp === 0x0a71 && i + 1 < chars.length) {
            // Gurmukhi addak doubles the following consonant
            const nextCp = chars[i + 1].codePointAt(0) ?? 0;
            const mappedNext = nextCp - (0x0a00 - 0x0900);
            if (VALID_DEVANAGARI_BLOCK_CODEPOINTS.has(mappedNext)) {
              out += `${String.fromCodePoint(mappedNext)}्`;
            }
          } else {
            out += INDIC_SPECIAL_TO_DEVANAGARI[cp];
          }
          continue;
        }
        const block = INDIC_SCRIPT_BASE_OFFSETS.find((b) => cp >= b.start && cp <= b.end);
        if (block) {
          const mapped = cp - block.offset;
          if (VALID_DEVANAGARI_BLOCK_CODEPOINTS.has(mapped)) {
            out += String.fromCodePoint(mapped);
            continue;
          }
        }
        out += chars[i];
      }
      return out;
    })
    .join('');
}

const CYRILLIC_TO_DEV: Record<string, string> = {
  а: 'अ', б: 'ब', в: 'व', г: 'ग', д: 'द', е: 'ये', ё: 'यो', ж: 'झ़', з: 'ज़',
  и: 'इ', й: 'य', к: 'क', л: 'ल', м: 'म', н: 'न', о: 'ओ', п: 'प', р: 'र',
  с: 'स', т: 'त', у: 'उ', ф: 'फ़', х: 'ख़', ц: 'त्स', ч: 'च', ш: 'श', щ: 'श्च',
  ъ: '', ы: 'इ', ь: '', э: 'ए', ю: 'यु', я: 'या',
};

const LATIN_PHONETIC_CLUSTERS: Array<[string, string]> = [
  ['sh', 'श'], ['ch', 'च'], ['th', 'थ'], ['dh', 'ध'], ['ph', 'फ'], ['bh', 'भ'],
  ['kh', 'ख'], ['gh', 'घ'], ['jh', 'झ'], ['zh', 'झ़'], ['ng', 'ंग'], ['qu', 'क्व'],
  ['oo', 'ऊ'], ['ee', 'ई'], ['ai', 'ऐ'], ['au', 'औ'], ['ou', 'औ'], ['ea', 'ई'],
  ['tion', 'शन'], ['sion', 'शन'],
];

const LATIN_CONSONANTS: Record<string, string> = {
  b: 'ब', c: 'क', d: 'द', f: 'फ़', g: 'ग', h: 'ह', j: 'ज', k: 'क', l: 'ल',
  m: 'म', n: 'न', p: 'प', q: 'क़', r: 'र', s: 'स', t: 'त', v: 'व', w: 'व',
  x: 'क्स', y: 'य', z: 'ज़',
};

const LATIN_VOWEL_INIT: Record<string, string> = {
  a: 'अ', e: 'ए', i: 'इ', o: 'ओ', u: 'उ',
};

const LATIN_VOWEL_MATRA: Record<string, string> = {
  a: '', e: 'े', i: 'ि', o: 'ो', u: 'ु',
};

function transliterateLatinWordToDevanagari(word: string): string {
  const lower = word.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
  if (!/^[a-z]+$/.test(lower)) return word;
  let out = '';
  let i = 0;
  let prevWasConsonant = false;

  while (i < lower.length) {
    let matchedCluster = false;
    for (const [pat, dev] of LATIN_PHONETIC_CLUSTERS) {
      if (lower.startsWith(pat, i)) {
        const isVowelPat = ['oo', 'ee', 'ai', 'au', 'ou', 'ea'].includes(pat);
        if (isVowelPat && prevWasConsonant) {
          const matraMap: Record<string, string> = { oo: 'ू', ee: 'ी', ai: 'ै', au: 'ौ', ou: 'ौ', ea: 'ी' };
          out += matraMap[pat] || dev;
          prevWasConsonant = false;
        } else {
          out += dev;
          prevWasConsonant = !isVowelPat;
        }
        i += pat.length;
        matchedCluster = true;
        break;
      }
    }
    if (matchedCluster) continue;

    const ch = lower[i];
    if (LATIN_VOWEL_INIT[ch]) {
      if (prevWasConsonant) {
        if (ch === 'a' && i === lower.length - 1) {
          out += 'ा';
        } else {
          out += LATIN_VOWEL_MATRA[ch] ?? '';
        }
      } else {
        out += LATIN_VOWEL_INIT[ch];
      }
      prevWasConsonant = false;
      i++;
      continue;
    }

    if (LATIN_CONSONANTS[ch]) {
      if (prevWasConsonant && lower[i - 1] !== ch) {
        out += '्';
      }
      out += LATIN_CONSONANTS[ch];
      prevWasConsonant = true;
      i++;
      continue;
    }

    out += ch;
    prevWasConsonant = false;
    i++;
  }
  return out || word;
}

function transliterateLatinOrCyrillicToDevanagari(input: string): string {
  const tokenRe = /(\[\[TT\d+\]\]|\n*\s*§L§\s*\n*|\n*\s*§\s*\n*|[A-Za-z\u00C0-\u024F]+|[\u0400-\u04FF]+)/g;
  return input
    .split(tokenRe)
    .map((part) => {
      if (!part || part.startsWith('[[TT') || part.includes('§')) return part;
      if (/^[\u0400-\u04FF]+$/.test(part)) {
        return Array.from(part.toLowerCase())
          .map((c) => CYRILLIC_TO_DEV[c] ?? c)
          .join('');
      }
      if (/^[A-Za-z\u00C0-\u024F]+$/.test(part)) {
        return transliterateLatinWordToDevanagari(part);
      }
      return part;
    })
    .join('');
}

/**
 * Universal deterministic local phonetic transliterator supporting:
 * - Arabic / Urdu / Persian <-> Devanagari
 * - Indian regional scripts (Bengali, Punjabi/Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam) -> Devanagari
 * - Latin & Cyrillic -> Devanagari fallback
 * Preserves delimiter tokens (§, §L§, [[TT0]]), whitespace, and structure.
 */
export function transliterateTextLocally(
  input: string,
  sourceLang = 'auto',
  targetLang = 'hi'
): string {
  if (!input) return '';
  const tlBase = (targetLang || 'hi').split('-')[0].toLowerCase();
  const slBase = (sourceLang || 'auto').split('-')[0].toLowerCase();

  if (ARABIC_TARGET_SCRIPTS.has(tlBase) && (hasDevanagariScript(input) || DEVANAGARI_TARGET_SCRIPTS.has(slBase))) {
    return transliterateDevanagariToUrdu(input);
  }
  if (hasArabicOrUrduScript(input)) {
    return transliterateUrduToDevanagari(input);
  }
  if (hasDevanagariScript(input) && ARABIC_TARGET_SCRIPTS.has(tlBase)) {
    return transliterateDevanagariToUrdu(input);
  }
  if (DEVANAGARI_TARGET_SCRIPTS.has(tlBase) || tlBase === 'auto') {
    let out = input;
    if (hasRegionalIndicScript(out)) {
      out = transliterateRegionalIndicToDevanagari(out);
    }
    if (/[A-Za-z\u00C0-\u024F\u0400-\u04FF]/.test(out)) {
      out = transliterateLatinOrCyrillicToDevanagari(out);
    }
    return out;
  }
  return input;
}

