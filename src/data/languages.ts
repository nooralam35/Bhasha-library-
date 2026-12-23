import type { LanguageOption } from '../types.ts';

export const WORLD_LANGUAGES: LanguageOption[] = [
  { code: 'hi', name: 'Hindi', label: 'Hindi (हिन्दी)', shortLabel: 'हिन्दी', speechLang: 'hi-IN', ocrLang: 'hin', isIndian: true },
  { code: 'en', name: 'English', label: 'English', shortLabel: 'English', speechLang: 'en-US', ocrLang: 'eng' },
  { code: 'ur', name: 'Urdu', label: 'Urdu (اردو)', shortLabel: 'اردو', speechLang: 'ur-PK', rtl: true, ocrLang: 'urd', isIndian: true },
  { code: 'ar', name: 'Arabic', label: 'Arabic (العربية)', shortLabel: 'العربية', speechLang: 'ar-SA', rtl: true, ocrLang: 'ara' },
  { code: 'bn', name: 'Bengali', label: 'Bengali (বাংলা)', shortLabel: 'বাংলা', speechLang: 'bn-IN', ocrLang: 'ben', isIndian: true },
  { code: 'ta', name: 'Tamil', label: 'Tamil (தமிழ்)', shortLabel: 'தமிழ்', speechLang: 'ta-IN', ocrLang: 'tam', isIndian: true },
  { code: 'te', name: 'Telugu', label: 'Telugu (తెలుగు)', shortLabel: 'తెలుగు', speechLang: 'te-IN', ocrLang: 'tel', isIndian: true },
  { code: 'mr', name: 'Marathi', label: 'Marathi (मराठी)', shortLabel: 'मराठी', speechLang: 'mr-IN', ocrLang: 'mar', isIndian: true },
  { code: 'gu', name: 'Gujarati', label: 'Gujarati (ગુજરાતી)', shortLabel: 'ગુજરાતી', speechLang: 'gu-IN', ocrLang: 'guj', isIndian: true },
  { code: 'pa', name: 'Punjabi', label: 'Punjabi (ਪੰਜਾਬੀ)', shortLabel: 'ਪੰਜਾਬੀ', speechLang: 'pa-IN', ocrLang: 'pan', isIndian: true },
  { code: 'kn', name: 'Kannada', label: 'Kannada (ಕನ್ನಡ)', shortLabel: 'ಕನ್ನಡ', speechLang: 'kn-IN', ocrLang: 'kan', isIndian: true },
  { code: 'ml', name: 'Malayalam', label: 'Malayalam (മലയാളം)', shortLabel: 'മലയാളം', speechLang: 'ml-IN', ocrLang: 'mal', isIndian: true },
  { code: 'or', name: 'Odia', label: 'Odia (ଓଡ଼ିଆ)', shortLabel: 'ଓଡ଼ିଆ', speechLang: 'or-IN', ocrLang: 'ori', isIndian: true },
  { code: 'as', name: 'Assamese', label: 'Assamese (অসমীয়া)', shortLabel: 'অসমীয়া', speechLang: 'as-IN', ocrLang: 'asm', isIndian: true },
  { code: 'ne', name: 'Nepali', label: 'Nepali (नेपाली)', shortLabel: 'नेपाली', speechLang: 'ne-NP', ocrLang: 'nep', isIndian: true },
  { code: 'sa', name: 'Sanskrit', label: 'Sanskrit (संस्कृतम्)', shortLabel: 'संस्कृतम्', speechLang: 'sa-IN', ocrLang: 'san', isIndian: true },
  { code: 'ks', name: 'Kashmiri', label: 'Kashmiri (कॉशुर / کٲشُر)', shortLabel: 'कॉशुर', speechLang: 'ur-IN', rtl: true, ocrLang: 'urd', isIndian: true },
  { code: 'sd', name: 'Sindhi', label: 'Sindhi (سنڌي)', shortLabel: 'سنڌي', speechLang: 'sd-PK', rtl: true, ocrLang: 'snd', isIndian: true },
  { code: 'bho', name: 'Bhojpuri', label: 'Bhojpuri (भोजपुरी)', shortLabel: 'भोजपुरी', speechLang: 'hi-IN', ocrLang: 'hin', isIndian: true },
  { code: 'mai', name: 'Maithili', label: 'Maithili (मैथिली)', shortLabel: 'मैथिली', speechLang: 'hi-IN', ocrLang: 'hin', isIndian: true },
  { code: 'doi', name: 'Dogri', label: 'Dogri (डोगरी)', shortLabel: 'डोगरी', speechLang: 'hi-IN', ocrLang: 'hin', isIndian: true },
  { code: 'kok', name: 'Konkani', label: 'Konkani (कोंकणी)', shortLabel: 'कोंकणी', speechLang: 'mr-IN', ocrLang: 'hin', isIndian: true },
  { code: 'mni-Mtei', name: 'Manipuri', label: 'Manipuri / Meiteilon (মৈতৈলোন্)', shortLabel: 'মৈতৈলোন্', speechLang: 'bn-IN', ocrLang: 'ben', isIndian: true },
  { code: 'sat', name: 'Santali', label: 'Santali (ᱥᱟᱱᱛᱟᱲᱤ / संताली)', shortLabel: 'संताली', speechLang: 'hi-IN', ocrLang: 'hin', isIndian: true },
  { code: 'brx', name: 'Bodo', label: 'Bodo (बर\' / बड़ो)', shortLabel: 'बड़ो', speechLang: 'hi-IN', ocrLang: 'hin', isIndian: true },
  { code: 'tcy', name: 'Tulu', label: 'Tulu (ತುಳು)', shortLabel: 'ತುಳು', speechLang: 'kn-IN', ocrLang: 'kan', isIndian: true },
  { code: 'mag', name: 'Magahi', label: 'Magahi (मगही)', shortLabel: 'मगही', speechLang: 'hi-IN', ocrLang: 'hin', isIndian: true },
  { code: 'hne', name: 'Chhattisgarhi', label: 'Chhattisgarhi (छत्तीसगढ़ी)', shortLabel: 'छत्तीसगढ़ी', speechLang: 'hi-IN', ocrLang: 'hin', isIndian: true },
  { code: 'lus', name: 'Mizo', label: 'Mizo (Mizo ṭawng)', shortLabel: 'Mizo', speechLang: 'en-IN', ocrLang: 'eng', isIndian: true },
  { code: 'es', name: 'Spanish', label: 'Spanish (Español)', shortLabel: 'Español', speechLang: 'es-ES', ocrLang: 'spa' },
  { code: 'fr', name: 'French', label: 'French (Français)', shortLabel: 'Français', speechLang: 'fr-FR', ocrLang: 'fra' },
  { code: 'de', name: 'German', label: 'German (Deutsch)', shortLabel: 'Deutsch', speechLang: 'de-DE', ocrLang: 'deu' },
  { code: 'pt', name: 'Portuguese', label: 'Portuguese (Português)', shortLabel: 'Português', speechLang: 'pt-BR', ocrLang: 'por' },
  { code: 'ru', name: 'Russian', label: 'Russian (Русский)', shortLabel: 'Русский', speechLang: 'ru-RU', ocrLang: 'rus' },
  { code: 'zh-CN', name: 'Chinese (Simplified)', label: 'Chinese Simplified (简体中文)', shortLabel: '简体中文', speechLang: 'zh-CN', ocrLang: 'chi_sim' },
  { code: 'zh-TW', name: 'Chinese (Traditional)', label: 'Chinese Traditional (繁體中文)', shortLabel: '繁體中文', speechLang: 'zh-TW', ocrLang: 'chi_tra' },
  { code: 'ja', name: 'Japanese', label: 'Japanese (日本語)', shortLabel: '日本語', speechLang: 'ja-JP', ocrLang: 'jpn' },
  { code: 'ko', name: 'Korean', label: 'Korean (한국어)', shortLabel: '한국어', speechLang: 'ko-KR', ocrLang: 'kor' },
  { code: 'tr', name: 'Turkish', label: 'Turkish (Türkçe)', shortLabel: 'Türkçe', speechLang: 'tr-TR', ocrLang: 'tur' },
  { code: 'fa', name: 'Persian', label: 'Persian (فارسی)', shortLabel: 'فارسی', speechLang: 'fa-IR', rtl: true, ocrLang: 'fas' },
  { code: 'ps', name: 'Pashto', label: 'Pashto (پښتو)', shortLabel: 'پښتو', speechLang: 'ps-AF', rtl: true, ocrLang: 'pus' },
  { code: 'id', name: 'Indonesian', label: 'Indonesian (Bahasa Indonesia)', shortLabel: 'Indonesia', speechLang: 'id-ID', ocrLang: 'ind' },
  { code: 'ms', name: 'Malay', label: 'Malay (Bahasa Melayu)', shortLabel: 'Melayu', speechLang: 'ms-MY', ocrLang: 'msa' },
  { code: 'th', name: 'Thai', label: 'Thai (ไทย)', shortLabel: 'ไทย', speechLang: 'th-TH', ocrLang: 'tha' },
  { code: 'vi', name: 'Vietnamese', label: 'Vietnamese (Tiếng Việt)', shortLabel: 'Tiếng Việt', speechLang: 'vi-VN', ocrLang: 'vie' },
  { code: 'it', name: 'Italian', label: 'Italian (Italiano)', shortLabel: 'Italiano', speechLang: 'it-IT', ocrLang: 'ita' },
  { code: 'nl', name: 'Dutch', label: 'Dutch (Nederlands)', shortLabel: 'Nederlands', speechLang: 'nl-NL', ocrLang: 'nld' },
  { code: 'pl', name: 'Polish', label: 'Polish (Polski)', shortLabel: 'Polski', speechLang: 'pl-PL', ocrLang: 'pol' },
  { code: 'uk', name: 'Ukrainian', label: 'Ukrainian (Українська)', shortLabel: 'Українська', speechLang: 'uk-UA', ocrLang: 'ukr' },
  { code: 'he', name: 'Hebrew', label: 'Hebrew (עברית)', shortLabel: 'עברית', speechLang: 'he-IL', rtl: true, ocrLang: 'heb' },
  { code: 'el', name: 'Greek', label: 'Greek (Ελληνικά)', shortLabel: 'Ελληνικά', speechLang: 'el-GR', ocrLang: 'ell' },
  { code: 'sv', name: 'Swedish', label: 'Swedish (Svenska)', shortLabel: 'Svenska', speechLang: 'sv-SE', ocrLang: 'swe' },
  { code: 'no', name: 'Norwegian', label: 'Norwegian (Norsk)', shortLabel: 'Norsk', speechLang: 'nb-NO', ocrLang: 'nor' },
  { code: 'da', name: 'Danish', label: 'Danish (Dansk)', shortLabel: 'Dansk', speechLang: 'da-DK', ocrLang: 'dan' },
  { code: 'fi', name: 'Finnish', label: 'Finnish (Suomi)', shortLabel: 'Suomi', speechLang: 'fi-FI', ocrLang: 'fin' },
  { code: 'cs', name: 'Czech', label: 'Czech (Čeština)', shortLabel: 'Čeština', speechLang: 'cs-CZ', ocrLang: 'ces' },
  { code: 'ro', name: 'Romanian', label: 'Romanian (Română)', shortLabel: 'Română', speechLang: 'ro-RO', ocrLang: 'ron' },
  { code: 'hu', name: 'Hungarian', label: 'Hungarian (Magyar)', shortLabel: 'Magyar', speechLang: 'hu-HU', ocrLang: 'hun' },
  { code: 'bg', name: 'Bulgarian', label: 'Bulgarian (Български)', shortLabel: 'Български', speechLang: 'bg-BG', ocrLang: 'bul' },
  { code: 'sr', name: 'Serbian', label: 'Serbian (Српски)', shortLabel: 'Српски', speechLang: 'sr-RS', ocrLang: 'srp' },
  { code: 'hr', name: 'Croatian', label: 'Croatian (Hrvatski)', shortLabel: 'Hrvatski', speechLang: 'hr-HR', ocrLang: 'hrv' },
  { code: 'sk', name: 'Slovak', label: 'Slovak (Slovenčina)', shortLabel: 'Slovenčina', speechLang: 'sk-SK', ocrLang: 'slk' },
  { code: 'sl', name: 'Slovenian', label: 'Slovenian (Slovenščina)', shortLabel: 'Slovenščina', speechLang: 'sl-SI', ocrLang: 'slv' },
  { code: 'sw', name: 'Swahili', label: 'Swahili (Kiswahili)', shortLabel: 'Kiswahili', speechLang: 'sw-KE', ocrLang: 'swa' },
  { code: 'am', name: 'Amharic', label: 'Amharic (አማርኛ)', shortLabel: 'አማርኛ', speechLang: 'am-ET', ocrLang: 'amh' },
  { code: 'ha', name: 'Hausa', label: 'Hausa', shortLabel: 'Hausa', speechLang: 'ha-NG', ocrLang: 'eng' },
  { code: 'yo', name: 'Yoruba', label: 'Yoruba (Èdè Yorùbá)', shortLabel: 'Yorùbá', speechLang: 'yo-NG', ocrLang: 'eng' },
  { code: 'ig', name: 'Igbo', label: 'Igbo (Asụsụ Igbo)', shortLabel: 'Igbo', speechLang: 'ig-NG', ocrLang: 'eng' },
  { code: 'zu', name: 'Zulu', label: 'Zulu (isiZulu)', shortLabel: 'isiZulu', speechLang: 'zu-ZA', ocrLang: 'eng' },
  { code: 'xh', name: 'Xhosa', label: 'Xhosa (isiXhosa)', shortLabel: 'isiXhosa', speechLang: 'xh-ZA', ocrLang: 'eng' },
  { code: 'af', name: 'Afrikaans', label: 'Afrikaans', shortLabel: 'Afrikaans', speechLang: 'af-ZA', ocrLang: 'afr' },
  { code: 'so', name: 'Somali', label: 'Somali (Soomaali)', shortLabel: 'Soomaali', speechLang: 'so-SO', ocrLang: 'eng' },
  { code: 'om', name: 'Oromo', label: 'Oromo (Afaan Oromoo)', shortLabel: 'Oromo', speechLang: 'om-ET', ocrLang: 'eng' },
  { code: 'ti', name: 'Tigrinya', label: 'Tigrinya (ትግርኛ)', shortLabel: 'ትግርኛ', speechLang: 'ti-ET', ocrLang: 'tir' },
  { code: 'rw', name: 'Kinyarwanda', label: 'Kinyarwanda', shortLabel: 'Kinyarwanda', speechLang: 'rw-RW', ocrLang: 'eng' },
  { code: 'mg', name: 'Malagasy', label: 'Malagasy', shortLabel: 'Malagasy', speechLang: 'mg-MG', ocrLang: 'eng' },
  { code: 'sn', name: 'Shona', label: 'Shona (chiShona)', shortLabel: 'Shona', speechLang: 'sn-ZW', ocrLang: 'eng' },
  { code: 'st', name: 'Sesotho', label: 'Sesotho', shortLabel: 'Sesotho', speechLang: 'st-ZA', ocrLang: 'eng' },
  { code: 'nso', name: 'Sepedi', label: 'Sepedi', shortLabel: 'Sepedi', speechLang: 'nso-ZA', ocrLang: 'eng' },
  { code: 'ts', name: 'Tsonga', label: 'Tsonga (Xitsonga)', shortLabel: 'Tsonga', speechLang: 'ts-ZA', ocrLang: 'eng' },
  { code: 'ak', name: 'Twi', label: 'Twi (Akan)', shortLabel: 'Twi', speechLang: 'ak-GH', ocrLang: 'eng' },
  { code: 'ee', name: 'Ewe', label: 'Ewe (Eʋegbe)', shortLabel: 'Ewe', speechLang: 'ee-GH', ocrLang: 'eng' },
  { code: 'ln', name: 'Lingala', label: 'Lingala', shortLabel: 'Lingala', speechLang: 'ln-CD', ocrLang: 'eng' },
  { code: 'lg', name: 'Luganda', label: 'Luganda', shortLabel: 'Luganda', speechLang: 'lg-UG', ocrLang: 'eng' },
  { code: 'bm', name: 'Bambara', label: 'Bambara (Bamanankan)', shortLabel: 'Bambara', speechLang: 'bm-ML', ocrLang: 'eng' },
  { code: 'kri', name: 'Krio', label: 'Krio', shortLabel: 'Krio', speechLang: 'en-SL', ocrLang: 'eng' },
  { code: 'ny', name: 'Chichewa', label: 'Chichewa', shortLabel: 'Chichewa', speechLang: 'ny-MW', ocrLang: 'eng' },
  { code: 'tl', name: 'Filipino', label: 'Filipino (Tagalog)', shortLabel: 'Filipino', speechLang: 'fil-PH', ocrLang: 'tgl' },
  { code: 'ceb', name: 'Cebuano', label: 'Cebuano', shortLabel: 'Cebuano', speechLang: 'ceb-PH', ocrLang: 'ceb' },
  { code: 'ilo', name: 'Ilocano', label: 'Ilocano', shortLabel: 'Ilocano', speechLang: 'ilo-PH', ocrLang: 'eng' },
  { code: 'jv', name: 'Javanese', label: 'Javanese (Basa Jawa)', shortLabel: 'Jawa', speechLang: 'jv-ID', ocrLang: 'jav' },
  { code: 'su', name: 'Sundanese', label: 'Sundanese (Basa Sunda)', shortLabel: 'Sunda', speechLang: 'su-ID', ocrLang: 'sun' },
  { code: 'km', name: 'Khmer', label: 'Khmer (ខ្មែរ)', shortLabel: 'ខ្មែរ', speechLang: 'km-KH', ocrLang: 'khm' },
  { code: 'lo', name: 'Lao', label: 'Lao (ລາວ)', shortLabel: 'ລາວ', speechLang: 'lo-LA', ocrLang: 'lao' },
  { code: 'my', name: 'Myanmar', label: 'Myanmar (မြန်မာ)', shortLabel: 'မြန်မာ', speechLang: 'my-MM', ocrLang: 'mya' },
  { code: 'si', name: 'Sinhala', label: 'Sinhala (සිංහල)', shortLabel: 'සිංහල', speechLang: 'si-LK', ocrLang: 'sin' },
  { code: 'dv', name: 'Dhivehi', label: 'Dhivehi (ދިވެހި)', shortLabel: 'ދިވެހި', speechLang: 'dv-MV', rtl: true, ocrLang: 'div' },
  { code: 'mn', name: 'Mongolian', label: 'Mongolian (Монгол)', shortLabel: 'Монгол', speechLang: 'mn-MN', ocrLang: 'mon' },
  { code: 'kk', name: 'Kazakh', label: 'Kazakh (Қазақша)', shortLabel: 'Қазақша', speechLang: 'kk-KZ', ocrLang: 'kaz' },
  { code: 'uz', name: 'Uzbek', label: 'Uzbek (Oʻzbek)', shortLabel: 'Oʻzbek', speechLang: 'uz-UZ', ocrLang: 'uzb' },
  { code: 'ky', name: 'Kyrgyz', label: 'Kyrgyz (Кыргызча)', shortLabel: 'Кыргызча', speechLang: 'ky-KG', ocrLang: 'kir' },
  { code: 'tg', name: 'Tajik', label: 'Tajik (Тоҷикӣ)', shortLabel: 'Тоҷикӣ', speechLang: 'tg-TJ', ocrLang: 'tgk' },
  { code: 'tk', name: 'Turkmen', label: 'Turkmen (Türkmençe)', shortLabel: 'Türkmençe', speechLang: 'tk-TM', ocrLang: 'tuk' },
  { code: 'az', name: 'Azerbaijani', label: 'Azerbaijani (Azərbaycan)', shortLabel: 'Azərbaycan', speechLang: 'az-AZ', ocrLang: 'aze' },
  { code: 'ug', name: 'Uyghur', label: 'Uyghur (ئۇيغۇرچە)', shortLabel: 'ئۇيغۇرچە', speechLang: 'ug-CN', rtl: true, ocrLang: 'uig' },
  { code: 'tt', name: 'Tatar', label: 'Tatar (Татарча)', shortLabel: 'Татарча', speechLang: 'tt-RU', ocrLang: 'tat' },
  { code: 'hy', name: 'Armenian', label: 'Armenian (Հայերեն)', shortLabel: 'Հայերեն', speechLang: 'hy-AM', ocrLang: 'hye' },
  { code: 'ka', name: 'Georgian', label: 'Georgian (ქართული)', shortLabel: 'ქართული', speechLang: 'ka-GE', ocrLang: 'kat' },
  { code: 'ku', name: 'Kurdish (Kurmanji)', label: 'Kurdish Kurmanji (Kurdî)', shortLabel: 'Kurdî', speechLang: 'ku-TR', ocrLang: 'kur' },
  { code: 'ckb', name: 'Kurdish (Sorani)', label: 'Kurdish Sorani (سۆرانی)', shortLabel: 'سۆرانی', speechLang: 'ku-IQ', rtl: true, ocrLang: 'ara' },
  { code: 'sq', name: 'Albanian', label: 'Albanian (Shqip)', shortLabel: 'Shqip', speechLang: 'sq-AL', ocrLang: 'sqi' },
  { code: 'mk', name: 'Macedonian', label: 'Macedonian (Македонски)', shortLabel: 'Македонски', speechLang: 'mk-MK', ocrLang: 'mkd' },
  { code: 'bs', name: 'Bosnian', label: 'Bosnian (Bosanski)', shortLabel: 'Bosanski', speechLang: 'bs-BA', ocrLang: 'bos' },
  { code: 'be', name: 'Belarusian', label: 'Belarusian (Беларуская)', shortLabel: 'Беларуская', speechLang: 'be-BY', ocrLang: 'bel' },
  { code: 'lt', name: 'Lithuanian', label: 'Lithuanian (Lietuvių)', shortLabel: 'Lietuvių', speechLang: 'lt-LT', ocrLang: 'lit' },
  { code: 'lv', name: 'Latvian', label: 'Latvian (Latviešu)', shortLabel: 'Latviešu', speechLang: 'lv-LV', ocrLang: 'lav' },
  { code: 'et', name: 'Estonian', label: 'Estonian (Eesti)', shortLabel: 'Eesti', speechLang: 'et-EE', ocrLang: 'est' },
  { code: 'is', name: 'Icelandic', label: 'Icelandic (Íslenska)', shortLabel: 'Íslenska', speechLang: 'is-IS', ocrLang: 'isl' },
  { code: 'ga', name: 'Irish', label: 'Irish (Gaeilge)', shortLabel: 'Gaeilge', speechLang: 'ga-IE', ocrLang: 'gle' },
  { code: 'cy', name: 'Welsh', label: 'Welsh (Cymraeg)', shortLabel: 'Cymraeg', speechLang: 'cy-GB', ocrLang: 'cym' },
  { code: 'gd', name: 'Scots Gaelic', label: 'Scots Gaelic (Gàidhlig)', shortLabel: 'Gàidhlig', speechLang: 'gd-GB', ocrLang: 'gla' },
  { code: 'ca', name: 'Catalan', label: 'Catalan (Català)', shortLabel: 'Català', speechLang: 'ca-ES', ocrLang: 'cat' },
  { code: 'eu', name: 'Basque', label: 'Basque (Euskara)', shortLabel: 'Euskara', speechLang: 'eu-ES', ocrLang: 'eus' },
  { code: 'gl', name: 'Galician', label: 'Galician (Galego)', shortLabel: 'Galego', speechLang: 'gl-ES', ocrLang: 'glg' },
  { code: 'lb', name: 'Luxembourgish', label: 'Luxembourgish (Lëtzebuergesch)', shortLabel: 'Lëtzebuergesch', speechLang: 'lb-LU', ocrLang: 'ltz' },
  { code: 'fy', name: 'Frisian', label: 'Frisian (Frysk)', shortLabel: 'Frysk', speechLang: 'fy-NL', ocrLang: 'fry' },
  { code: 'mt', name: 'Maltese', label: 'Maltese (Malti)', shortLabel: 'Malti', speechLang: 'mt-MT', ocrLang: 'mlt' },
  { code: 'co', name: 'Corsican', label: 'Corsican (Corsu)', shortLabel: 'Corsu', speechLang: 'co-FR', ocrLang: 'fra' },
  { code: 'eo', name: 'Esperanto', label: 'Esperanto', shortLabel: 'Esperanto', speechLang: 'eo', ocrLang: 'epo' },
  { code: 'la', name: 'Latin', label: 'Latin (Latina)', shortLabel: 'Latina', speechLang: 'la', ocrLang: 'lat' },
  { code: 'yi', name: 'Yiddish', label: 'Yiddish (ייִדיש)', shortLabel: 'ייִדיש', speechLang: 'yi', rtl: true, ocrLang: 'yid' },
  { code: 'ht', name: 'Haitian Creole', label: 'Haitian Creole (Kreyòl)', shortLabel: 'Kreyòl', speechLang: 'ht-HT', ocrLang: 'hat' },
  { code: 'gn', name: 'Guarani', label: 'Guarani (Avañeʼẽ)', shortLabel: 'Guarani', speechLang: 'gn-PY', ocrLang: 'spa' },
  { code: 'qu', name: 'Quechua', label: 'Quechua (Runasimi)', shortLabel: 'Quechua', speechLang: 'qu-PE', ocrLang: 'que' },
  { code: 'ay', name: 'Aymara', label: 'Aymara', shortLabel: 'Aymara', speechLang: 'ay-BO', ocrLang: 'spa' },
  { code: 'haw', name: 'Hawaiian', label: 'Hawaiian (ʻŌlelo Hawaiʻi)', shortLabel: 'Hawaiian', speechLang: 'haw-US', ocrLang: 'eng' },
  { code: 'mi', name: 'Maori', label: 'Maori (Te Reo Māori)', shortLabel: 'Māori', speechLang: 'mi-NZ', ocrLang: 'mri' },
  { code: 'sm', name: 'Samoan', label: 'Samoan (Gagana Sāmoa)', shortLabel: 'Samoan', speechLang: 'sm-WS', ocrLang: 'eng' },
  { code: 'hmn', name: 'Hmong', label: 'Hmong', shortLabel: 'Hmong', speechLang: 'hmn', ocrLang: 'eng' },
];

const ISO_639_TO_APP_CODE: Record<string, string> = {
  hi: 'hi', hin: 'hi', hindi: 'hi',
  en: 'en', eng: 'en', english: 'en',
  ur: 'ur', urd: 'ur', urdu: 'ur',
  ar: 'ar', ara: 'ar', arb: 'ar', arabic: 'ar',
  bn: 'bn', ben: 'bn', bng: 'bn', bengali: 'bn', bangla: 'bn',
  ta: 'ta', tam: 'ta', tamil: 'ta',
  te: 'te', tel: 'te', telugu: 'te',
  mr: 'mr', mar: 'mr', marathi: 'mr',
  gu: 'gu', guj: 'gu', gujarati: 'gu',
  pa: 'pa', pan: 'pa', punjabi: 'pa', panjabi: 'pa',
  kn: 'kn', kan: 'kn', kannada: 'kn',
  ml: 'ml', mal: 'ml', malayalam: 'ml',
  or: 'or', ori: 'or', ory: 'or', odia: 'or', oriya: 'or',
  as: 'as', asm: 'as', assamese: 'as',
  ne: 'ne', nep: 'ne', npi: 'ne', nepali: 'ne',
  sa: 'sa', san: 'sa', sanskrit: 'sa',
  ks: 'ks', kas: 'ks', kashmiri: 'ks',
  sd: 'sd', snd: 'sd', sindhi: 'sd',
  bho: 'bho', mai: 'mai', doi: 'doi', kok: 'kok', sat: 'sat', brx: 'brx', tcy: 'tcy', mag: 'mag', hne: 'hne', lus: 'lus',
  mni: 'mni-Mtei', 'mni-mtei': 'mni-Mtei',
  es: 'es', spa: 'es', spanish: 'es',
  fr: 'fr', fre: 'fr', fra: 'fr', french: 'fr',
  de: 'de', ger: 'de', deu: 'de', german: 'de',
  pt: 'pt', por: 'pt', portuguese: 'pt',
  ru: 'ru', rus: 'ru', russian: 'ru',
  zh: 'zh-CN', chi: 'zh-CN', zho: 'zh-CN', cmn: 'zh-CN', 'zh-cn': 'zh-CN', 'zh-hans': 'zh-CN',
  'zh-tw': 'zh-TW', 'zh-hant': 'zh-TW', 'zh-hk': 'zh-TW',
  ja: 'ja', jpn: 'ja', japanese: 'ja',
  ko: 'ko', kor: 'ko', korean: 'ko',
  tr: 'tr', tur: 'tr', turkish: 'tr',
  fa: 'fa', per: 'fa', fas: 'fa', persian: 'fa', farsi: 'fa',
  ps: 'ps', pus: 'ps', pashto: 'ps',
  id: 'id', ind: 'id', indonesian: 'id',
  ms: 'ms', may: 'ms', msa: 'ms', zsm: 'ms', malay: 'ms',
  th: 'th', tha: 'th', thai: 'th',
  vi: 'vi', vie: 'vi', vietnamese: 'vi',
  it: 'it', ita: 'it', italian: 'it',
  nl: 'nl', dut: 'nl', nld: 'nl', dutch: 'nl',
  pl: 'pl', pol: 'pl', polish: 'pl',
  uk: 'uk', ukr: 'uk', ukrainian: 'uk',
  he: 'he', heb: 'he', iw: 'he', hebrew: 'he',
  el: 'el', gre: 'el', ell: 'el', greek: 'el',
  sv: 'sv', swe: 'sv', swedish: 'sv',
  no: 'no', nor: 'no', nob: 'no', nno: 'no', norwegian: 'no',
  da: 'da', dan: 'da', danish: 'da',
  fi: 'fi', fin: 'fi', finnish: 'fi',
  cs: 'cs', cze: 'cs', ces: 'cs', czech: 'cs',
  ro: 'ro', rum: 'ro', ron: 'ro', romanian: 'ro',
  hu: 'hu', hun: 'hu', hungarian: 'hu',
  bg: 'bg', bul: 'bg', bulgarian: 'bg',
  sr: 'sr', srp: 'sr', scc: 'sr', serbian: 'sr',
  hr: 'hr', hrv: 'hr', scr: 'hr', croatian: 'hr',
  sk: 'sk', slo: 'sk', slk: 'sk', slovak: 'sk',
  sl: 'sl', slv: 'sl', slovenian: 'sl',
  sw: 'sw', swa: 'sw', swh: 'sw', swahili: 'sw',
  am: 'am', amh: 'am', amharic: 'am',
  af: 'af', afr: 'af',
  tl: 'tl', tgl: 'tl', fil: 'tl',
  si: 'si', sin: 'si', sinhala: 'si',
  km: 'km', khm: 'km',
  lo: 'lo', lao: 'lo',
  my: 'my', bur: 'my', mya: 'my',
  hy: 'hy', arm: 'hy', hye: 'hy',
  ka: 'ka', geo: 'ka', kat: 'ka',
  be: 'be', bel: 'be',
  lt: 'lt', lit: 'lt',
  lv: 'lv', lav: 'lv',
  et: 'et', est: 'et',
  is: 'is', ice: 'is', isl: 'is',
  ga: 'ga', gle: 'ga',
  cy: 'cy', wel: 'cy', cym: 'cy',
  ca: 'ca', cat: 'ca',
  eu: 'eu', baq: 'eu', eus: 'eu',
  gl: 'gl', glg: 'gl',
  la: 'la', lat: 'la', latin: 'la',
  yi: 'yi', yid: 'yi', ji: 'yi',
  dv: 'dv', div: 'dv',
  mn: 'mn', mon: 'mn',
  kk: 'kk', kaz: 'kk',
  uz: 'uz', uzb: 'uz',
  ky: 'ky', kir: 'ky',
  tg: 'tg', tgk: 'tg',
  tk: 'tk', tuk: 'tk',
  az: 'az', aze: 'az',
  ug: 'ug', uig: 'ug',
  tt: 'tt', tat: 'tt',
  sq: 'sq', alb: 'sq', sqi: 'sq',
  mk: 'mk', mac: 'mk', mkd: 'mk',
  bs: 'bs', bos: 'bs',
  gla: 'gd', gaelic: 'gd',
  irish: 'ga',
  galician: 'gl',
  ltz: 'lb', luxembourgish: 'lb',
  mlt: 'mt', maltese: 'mt',
  epo: 'eo', esperanto: 'eo',
  que: 'qu', quechua: 'qu',
  mri: 'mi', mao: 'mi', maori: 'mi',
  kur: 'ku', kurdish: 'ku',
  ckb: 'ckb', sorani: 'ckb',
  hau: 'ha', hausa: 'ha',
  yor: 'yo', yoruba: 'yo',
  ibo: 'ig', igbo: 'ig',
  zul: 'zu', zulu: 'zu',
  xho: 'xh', xhosa: 'xh',
  som: 'so', somali: 'so',
  orm: 'om', oromo: 'om',
  tir: 'ti', tigrinya: 'ti',
  kin: 'rw', kinyarwanda: 'rw',
  mlg: 'mg', malagasy: 'mg',
  sna: 'sn', shona: 'sn',
  sot: 'st', sesotho: 'st',
  tso: 'ts', tsonga: 'ts',
  aka: 'ak', twi: 'ak',
  ewe: 'ee',
  lin: 'ln', lingala: 'ln',
  lug: 'lg', luganda: 'lg',
  bam: 'bm', bambara: 'bm',
  nya: 'ny', chichewa: 'ny',
  ceb: 'ceb', cebuano: 'ceb',
  ilo: 'ilo', ilocano: 'ilo',
  jav: 'jv', javanese: 'jv',
  sun: 'su', sundanese: 'su',
  khmer: 'km',
  myanmar: 'my', burmese: 'my',
  sinhalese: 'si',
  armenian: 'hy',
  georgian: 'ka',
  afrikaans: 'af',
  haw: 'haw', hawaiian: 'haw',
  smo: 'sm', samoan: 'sm',
  hmn: 'hmn', hmong: 'hmn',
  hat: 'ht', 'haitian creole': 'ht',
  fry: 'fy', frisian: 'fy',
  cos: 'co', corsican: 'co',
  grn: 'gn', guarani: 'gn',
  aym: 'ay', aymara: 'ay',
  nso: 'nso', sepedi: 'nso',
  mnm: 'mni-Mtei',
};

export function normalizeWorldLanguageCode(raw?: string | null): string {
  const clean = (raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!clean) return 'en';
  if (clean === 'auto' || clean === 'all') return clean;
  if (ISO_639_TO_APP_CODE[clean]) return ISO_639_TO_APP_CODE[clean];
  const base = clean.split('-')[0];
  if (ISO_639_TO_APP_CODE[base]) return ISO_639_TO_APP_CODE[base];
  return base || 'en';
}

export function detectQueryScriptLanguage(text: string): string | undefined {
  const clean = (text || '').trim();
  if (!clean) return undefined;
  if (/[\u0900-\u097F]/.test(clean)) return 'hi';
  if (/[\u0980-\u09FF]/.test(clean)) return 'bn';
  if (/[\u0A00-\u0A7F]/.test(clean)) return 'pa';
  if (/[\u0A80-\u0AFF]/.test(clean)) return 'gu';
  if (/[\u0B00-\u0B7F]/.test(clean)) return 'or';
  if (/[\u0B80-\u0BFF]/.test(clean)) return 'ta';
  if (/[\u0C00-\u0C7F]/.test(clean)) return 'te';
  if (/[\u0C80-\u0CFF]/.test(clean)) return 'kn';
  if (/[\u0D00-\u0D7F]/.test(clean)) return 'ml';
  if (/[\u0D80-\u0DFF]/.test(clean)) return 'si';
  if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(clean)) {
    const urduMarkers = (
      clean.match(/[\u0679\u0688\u0691\u06BA\u06C1\u06D2\u06BE\u06AF\u0686\u067E\u0698]/g) || []
    ).length;
    const urduWords = (
      clean.match(/(?:^|\s)(?:کے|کی|کا|کو|میں|ہے|ہیں|نہیں|اور|سے|پر)(?=\s|$)/g) || []
    ).length;
    if (urduMarkers >= 1 || urduWords >= 1) return 'ur';
    const persianMarkers = (
      clean.match(/(?:^|\s)(?:است|در|را|به|از|این|می‌|شد|با)(?=\s|$)/g) || []
    ).length;
    if (persianMarkers >= 1) return 'fa';
    return 'ar';
  }
  if (/[\u0590-\u05FF]/.test(clean)) return 'he';
  if (/[\u0400-\u04FF]/.test(clean)) {
    if (/[іїєґ]/i.test(clean)) return 'uk';
    if (/[ћђљњџ]/i.test(clean)) return 'sr';
    if (/[ў]/i.test(clean)) return 'be';
    if (/[қғңүұһөә]/i.test(clean)) return 'kk';
    return 'ru';
  }
  if (/[\u0370-\u03FF]/.test(clean)) return 'el';
  if (/[\u3040-\u30FF]/.test(clean)) return 'ja';
  if (/[\uAC00-\uD7AF\u1100-\u11FF]/.test(clean)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(clean)) return 'zh-CN';
  if (/[\u0E00-\u0E7F]/.test(clean)) return 'th';
  if (/[\u0E80-\u0EFF]/.test(clean)) return 'lo';
  if (/[\u1000-\u109F]/.test(clean)) return 'my';
  if (/[\u1780-\u17FF]/.test(clean)) return 'km';
  if (/[\u10A0-\u10FF]/.test(clean)) return 'ka';
  if (/[\u0530-\u058F]/.test(clean)) return 'hy';
  if (/[\u1200-\u137F]/.test(clean)) return 'am';
  if (/[\u0780-\u07BF]/.test(clean)) return 'dv';
  return undefined;
}

const IGNORED_CATALOG_LANG_CODES = new Set(['und', 'mul', 'zxx', 'mis', 'unknown', 'auto', 'all', '']);

/**
 * Resolves the true book language across multi-language catalog arrays (e.g. ['eng', 'ara'])
 * without mislabeling non-English or multilingual editions as 'en'.
 */
export function resolvePreferredBookLanguageCode(
  rawLangs?: string | string[] | null,
  preferredLang?: string,
  title?: string,
  extraText?: string
): string {
  const rawList = Array.isArray(rawLangs)
    ? rawLangs
    : rawLangs
    ? [rawLangs]
    : [];
  const normalizedList: string[] = [];
  for (const item of rawList) {
    const rawClean = (item || '').trim().toLowerCase();
    if (!rawClean || IGNORED_CATALOG_LANG_CODES.has(rawClean)) continue;
    const norm = normalizeWorldLanguageCode(rawClean);
    if (norm && !IGNORED_CATALOG_LANG_CODES.has(norm) && !normalizedList.includes(norm)) {
      normalizedList.push(norm);
    }
  }

  const cleanPref = (preferredLang || '').trim().toLowerCase();
  const normPref =
    cleanPref && cleanPref !== 'all' && cleanPref !== 'auto'
      ? normalizeWorldLanguageCode(cleanPref)
      : '';

  if (normPref && normPref !== 'all' && normPref !== 'auto') {
    const matchedPref = normalizedList.find(
      (code) => code === normPref || (normPref.startsWith('zh') && code.startsWith('zh'))
    );
    if (matchedPref) return matchedPref;
  }

  const scriptLang = detectQueryScriptLanguage(`${title || ''} ${extraText || ''}`);
  if (scriptLang) {
    const matchedScript = normalizedList.find(
      (code) => code === scriptLang || (scriptLang.startsWith('zh') && code.startsWith('zh'))
    );
    if (matchedScript) return matchedScript;
    // If catalog omitted language or wrongly tagged a non-Latin title as Latin/English, trust script
    if (normalizedList.length === 0 || (normalizedList.length === 1 && normalizedList[0] === 'en')) {
      return scriptLang;
    }
  }

  if (normalizedList.length > 0) {
    return normalizedList[0];
  }

  if (normPref && normPref !== 'all' && normPref !== 'auto') {
    return normPref;
  }

  return scriptLang || 'en';
}

export const INDIAN_LANGUAGE_CODES = new Set(
  WORLD_LANGUAGES.filter((l) => l.isIndian).map((l) => l.code)
);

export function isIndianLanguageCode(code: string): boolean {
  const normalized = normalizeWorldLanguageCode(code);
  return (
    INDIAN_LANGUAGE_CODES.has(code) ||
    INDIAN_LANGUAGE_CODES.has(normalized) ||
    INDIAN_LANGUAGE_CODES.has(code.split(/[-_]/)[0])
  );
}

let extraCustomLanguages: LanguageOption[] = [];

export function setExtraCustomLanguages(langs: LanguageOption[]): void {
  extraCustomLanguages = langs;
}

export function findWorldLanguage(code: string): LanguageOption {
  const pool = extraCustomLanguages.length > 0
    ? [...extraCustomLanguages, ...WORLD_LANGUAGES]
    : WORLD_LANGUAGES;
  const exact = pool.find((l) => l.code === code);
  if (exact) return exact;
  const normalized = normalizeWorldLanguageCode(code);
  const byNorm = pool.find((l) => l.code.toLowerCase() === normalized.toLowerCase());
  if (byNorm) return byNorm;
  const short = normalized.slice(0, 2).toLowerCase();
  return pool.find((l) => l.code.toLowerCase() === short) || WORLD_LANGUAGES[1];
}

export function isRtlLanguageOrText(langCode?: string, sampleText?: string): boolean {
  if (langCode && langCode !== 'auto') {
    const meta = findWorldLanguage(langCode);
    if (meta?.rtl) return true;
  }
  if (sampleText) {
    return /[\u0600-\u06FF\u0590-\u05FF\u0750-\u077F\u08A0-\u08FF\u0780-\u07BF]/.test(sampleText);
  }
  return false;
}

export function resolveEffectiveOcrLang(
  scriptFilter: string,
  bookLanguage: string | undefined,
  targetOcrLang: string | undefined
): string {
  if (scriptFilter && scriptFilter !== 'auto') return scriptFilter;
  if (bookLanguage && bookLanguage !== 'auto') {
    const matched = findWorldLanguage(bookLanguage);
    if (matched?.ocrLang) return matched.ocrLang;
  }
  if (targetOcrLang && targetOcrLang !== 'auto' && targetOcrLang !== 'eng') {
    return `eng+${targetOcrLang}`;
  }
  return 'eng';
}

