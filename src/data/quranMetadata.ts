export interface SurahMeta {
  number: number;
  name: string;
  englishName: string;
  englishNameTranslation: string;
  numberOfAyahs: number;
  revelationType: 'Meccan' | 'Medinan';
}

export interface JuzMeta {
  number: number;
  nameArabic: string;
  nameEnglish: string;
  startSurah: number;
  startAyah: number;
  endSurah: number;
  endAyah: number;
  startPage: number;
  endPage: number;
}

export interface ManzilMeta {
  number: number;
  title: string;
  dayLabel: string;
  startSurah: number;
  endSurah: number;
  startRef: string;
  endRef: string;
}

export interface QariReciter {
  id: string;
  name: string;
  arabicName: string;
  style: 'Murattal' | 'Mujawwad';
  country: string;
  supportsFullSurahAudio: boolean;
  defaultBitrate: 128 | 64;
}

export interface HadithCollectionMeta {
  id: 'bukhari' | 'muslim' | 'abudawud' | 'tirmidhi' | 'nasai' | 'ibnmajah';
  title: string;
  arabicTitle: string;
  compiler: string;
  approxTotalHadiths: number;
  description: string;
}

export interface QuranWordGloss {
  position: number;
  arabic: string;
  transliteration: string;
  translation: string;
}

export interface MushafLineWordSpan {
  verseKey: string;
  surahNumber: number;
  numberInSurah: number;
  text: string;
  isEndMark: boolean;
}

export interface MushafPageLine {
  lineNumber: number; // 1..15 in 15-line Sunni Indo-Pak Mushaf
  spans: MushafLineWordSpan[];
}

export interface QuranAyahRecord {
  number: number; // Global 1..6236
  surahNumber: number;
  surahName?: string;
  surahEnglishName?: string;
  numberInSurah: number;
  juz: number;
  manzil: number;
  page: number;
  ruku: number;
  hizbQuarter: number;
  arabic: string;
  arabicIndoPak?: string;
  english: string;
  englishAhmedRaza?: string;
  hindi?: string;
  urdu?: string;
  urduKanzulIman?: string;
  urduQadri?: string;
  transliteration?: string;
  muyassarArabic?: string;
}

export interface HadithRecord {
  collectionId: HadithCollectionMeta['id'];
  collectionTitle: string;
  hadithNumber: number | string;
  bookNumber?: number;
  bookTitle?: string;
  arabicText: string;
  englishText: string;
  urduText?: string;
  grade?: string;
  reference: string;
}

export const ALL_114_SURAHS: SurahMeta[] = [
  { number: 1, name: 'سُورَةُ ٱلْفَاتِحَةِ', englishName: 'Al-Faatiha', englishNameTranslation: 'The Opening', numberOfAyahs: 7, revelationType: 'Meccan' },
  { number: 2, name: 'سُورَةُ البَقَرَةِ', englishName: 'Al-Baqara', englishNameTranslation: 'The Cow', numberOfAyahs: 286, revelationType: 'Medinan' },
  { number: 3, name: 'سُورَةُ آلِ عِمۡرَانَ', englishName: 'Aal-i-Imraan', englishNameTranslation: 'The Family of Imraan', numberOfAyahs: 200, revelationType: 'Medinan' },
  { number: 4, name: 'سُورَةُ النِّسَاءِ', englishName: 'An-Nisaa', englishNameTranslation: 'The Women', numberOfAyahs: 176, revelationType: 'Medinan' },
  { number: 5, name: 'سُورَةُ المَائـِدَةِ', englishName: 'Al-Maaida', englishNameTranslation: 'The Table', numberOfAyahs: 120, revelationType: 'Medinan' },
  { number: 6, name: 'سُورَةُ الأَنۡعَامِ', englishName: "Al-An'aam", englishNameTranslation: 'The Cattle', numberOfAyahs: 165, revelationType: 'Meccan' },
  { number: 7, name: 'سُورَةُ الأَعۡرَافِ', englishName: "Al-A'raaf", englishNameTranslation: 'The Heights', numberOfAyahs: 206, revelationType: 'Meccan' },
  { number: 8, name: 'سُورَةُ الأَنفَالِ', englishName: 'Al-Anfaal', englishNameTranslation: 'The Spoils of War', numberOfAyahs: 75, revelationType: 'Medinan' },
  { number: 9, name: 'سُورَةُ التَّوۡبَةِ', englishName: 'At-Tawba', englishNameTranslation: 'The Repentance', numberOfAyahs: 129, revelationType: 'Medinan' },
  { number: 10, name: 'سُورَةُ يُونُسَ', englishName: 'Yunus', englishNameTranslation: 'Jonas', numberOfAyahs: 109, revelationType: 'Meccan' },
  { number: 11, name: 'سُورَةُ هُودٍ', englishName: 'Hud', englishNameTranslation: 'Hud', numberOfAyahs: 123, revelationType: 'Meccan' },
  { number: 12, name: 'سُورَةُ يُوسُفَ', englishName: 'Yusuf', englishNameTranslation: 'Joseph', numberOfAyahs: 111, revelationType: 'Meccan' },
  { number: 13, name: 'سُورَةُ الرَّعۡدِ', englishName: "Ar-Ra'd", englishNameTranslation: 'The Thunder', numberOfAyahs: 43, revelationType: 'Medinan' },
  { number: 14, name: 'سُورَةُ إِبۡرَاهِيمَ', englishName: 'Ibrahim', englishNameTranslation: 'Abraham', numberOfAyahs: 52, revelationType: 'Meccan' },
  { number: 15, name: 'سُورَةُ الحِجۡرِ', englishName: 'Al-Hijr', englishNameTranslation: 'The Rock', numberOfAyahs: 99, revelationType: 'Meccan' },
  { number: 16, name: 'سُورَةُ النَّحۡلِ', englishName: 'An-Nahl', englishNameTranslation: 'The Bee', numberOfAyahs: 128, revelationType: 'Meccan' },
  { number: 17, name: 'سُورَةُ الإِسۡرَاءِ', englishName: 'Al-Israa', englishNameTranslation: 'The Night Journey', numberOfAyahs: 111, revelationType: 'Meccan' },
  { number: 18, name: 'سُورَةُ الكَهۡفِ', englishName: 'Al-Kahf', englishNameTranslation: 'The Cave', numberOfAyahs: 110, revelationType: 'Meccan' },
  { number: 19, name: 'سُورَةُ مَرۡيَمَ', englishName: 'Maryam', englishNameTranslation: 'Mary', numberOfAyahs: 98, revelationType: 'Meccan' },
  { number: 20, name: 'سُورَةُ طه', englishName: 'Taa-Haa', englishNameTranslation: 'Taa-Haa', numberOfAyahs: 135, revelationType: 'Meccan' },
  { number: 21, name: 'سُورَةُ الأَنبِيَاءِ', englishName: 'Al-Anbiyaa', englishNameTranslation: 'The Prophets', numberOfAyahs: 112, revelationType: 'Meccan' },
  { number: 22, name: 'سُورَةُ الحَجِّ', englishName: 'Al-Hajj', englishNameTranslation: 'The Pilgrimage', numberOfAyahs: 78, revelationType: 'Medinan' },
  { number: 23, name: 'سُورَةُ المُؤۡمِنُونَ', englishName: 'Al-Muminoon', englishNameTranslation: 'The Believers', numberOfAyahs: 118, revelationType: 'Meccan' },
  { number: 24, name: 'سُورَةُ النُّورِ', englishName: 'An-Noor', englishNameTranslation: 'The Light', numberOfAyahs: 64, revelationType: 'Medinan' },
  { number: 25, name: 'سُورَةُ الفُرۡقَانِ', englishName: 'Al-Furqaan', englishNameTranslation: 'The Criterion', numberOfAyahs: 77, revelationType: 'Meccan' },
  { number: 26, name: 'سُورَةُ الشُّعَرَاءِ', englishName: "Ash-Shu'araa", englishNameTranslation: 'The Poets', numberOfAyahs: 227, revelationType: 'Meccan' },
  { number: 27, name: 'سُورَةُ النَّمۡلِ', englishName: 'An-Naml', englishNameTranslation: 'The Ant', numberOfAyahs: 93, revelationType: 'Meccan' },
  { number: 28, name: 'سُورَةُ القَصَصِ', englishName: 'Al-Qasas', englishNameTranslation: 'The Stories', numberOfAyahs: 88, revelationType: 'Meccan' },
  { number: 29, name: 'سُورَةُ العَنكَبُوتِ', englishName: 'Al-Ankaboot', englishNameTranslation: 'The Spider', numberOfAyahs: 69, revelationType: 'Meccan' },
  { number: 30, name: 'سُورَةُ الرُّومِ', englishName: 'Ar-Room', englishNameTranslation: 'The Romans', numberOfAyahs: 60, revelationType: 'Meccan' },
  { number: 31, name: 'سُورَةُ لُقۡمَانَ', englishName: 'Luqman', englishNameTranslation: 'Luqman', numberOfAyahs: 34, revelationType: 'Meccan' },
  { number: 32, name: 'سُورَةُ السَّجۡدَةِ', englishName: 'As-Sajda', englishNameTranslation: 'The Prostration', numberOfAyahs: 30, revelationType: 'Meccan' },
  { number: 33, name: 'سُورَةُ الأَحۡزَابِ', englishName: 'Al-Ahzaab', englishNameTranslation: 'The Clans', numberOfAyahs: 73, revelationType: 'Medinan' },
  { number: 34, name: 'سُورَةُ سَبَإٍ', englishName: 'Saba', englishNameTranslation: 'Sheba', numberOfAyahs: 54, revelationType: 'Meccan' },
  { number: 35, name: 'سُورَةُ فَاطِرٍ', englishName: 'Faatir', englishNameTranslation: 'The Originator', numberOfAyahs: 45, revelationType: 'Meccan' },
  { number: 36, name: 'سُورَةُ يسٓ', englishName: 'Yaseen', englishNameTranslation: 'Yaseen', numberOfAyahs: 83, revelationType: 'Meccan' },
  { number: 37, name: 'سُورَةُ الصَّافَّاتِ', englishName: 'As-Saaffaat', englishNameTranslation: 'Those drawn up in Ranks', numberOfAyahs: 182, revelationType: 'Meccan' },
  { number: 38, name: 'سُورَةُ صٓ', englishName: 'Saad', englishNameTranslation: 'The letter Saad', numberOfAyahs: 88, revelationType: 'Meccan' },
  { number: 39, name: 'سُورَةُ الزُّمَرِ', englishName: 'Az-Zumar', englishNameTranslation: 'The Groups', numberOfAyahs: 75, revelationType: 'Meccan' },
  { number: 40, name: 'سُورَةُ غَافِرٍ', englishName: 'Ghafir', englishNameTranslation: 'The Forgiver', numberOfAyahs: 85, revelationType: 'Meccan' },
  { number: 41, name: 'سُورَةُ فُصِّلَتۡ', englishName: 'Fussilat', englishNameTranslation: 'Explained in detail', numberOfAyahs: 54, revelationType: 'Meccan' },
  { number: 42, name: 'سُورَةُ الشُّورَىٰ', englishName: 'Ash-Shura', englishNameTranslation: 'Consultation', numberOfAyahs: 53, revelationType: 'Meccan' },
  { number: 43, name: 'سُورَةُ الزُّخۡرُفِ', englishName: 'Az-Zukhruf', englishNameTranslation: 'Ornaments of gold', numberOfAyahs: 89, revelationType: 'Meccan' },
  { number: 44, name: 'سُورَةُ الدُّخَانِ', englishName: 'Ad-Dukhaan', englishNameTranslation: 'The Smoke', numberOfAyahs: 59, revelationType: 'Meccan' },
  { number: 45, name: 'سُورَةُ الجَاثِيَةِ', englishName: 'Al-Jaathiya', englishNameTranslation: 'Crouching', numberOfAyahs: 37, revelationType: 'Meccan' },
  { number: 46, name: 'سُورَةُ الأَحۡقَافِ', englishName: 'Al-Ahqaf', englishNameTranslation: 'The Dunes', numberOfAyahs: 35, revelationType: 'Meccan' },
  { number: 47, name: 'سُورَةُ مُحَمَّدٍ', englishName: 'Muhammad', englishNameTranslation: 'Muhammad', numberOfAyahs: 38, revelationType: 'Medinan' },
  { number: 48, name: 'سُورَةُ الفَتۡحِ', englishName: 'Al-Fath', englishNameTranslation: 'The Victory', numberOfAyahs: 29, revelationType: 'Medinan' },
  { number: 49, name: 'سُورَةُ الحُجُرَاتِ', englishName: 'Al-Hujuraat', englishNameTranslation: 'The Inner Apartments', numberOfAyahs: 18, revelationType: 'Medinan' },
  { number: 50, name: 'سُورَةُ قٓ', englishName: 'Qaaf', englishNameTranslation: 'The letter Qaaf', numberOfAyahs: 45, revelationType: 'Meccan' },
  { number: 51, name: 'سُورَةُ الذَّارِيَاتِ', englishName: 'Adh-Dhaariyat', englishNameTranslation: 'The Winnowing Winds', numberOfAyahs: 60, revelationType: 'Meccan' },
  { number: 52, name: 'سُورَةُ الطُّورِ', englishName: 'At-Tur', englishNameTranslation: 'The Mount', numberOfAyahs: 49, revelationType: 'Meccan' },
  { number: 53, name: 'سُورَةُ النَّجۡمِ', englishName: 'An-Najm', englishNameTranslation: 'The Star', numberOfAyahs: 62, revelationType: 'Meccan' },
  { number: 54, name: 'سُورَةُ القَمَرِ', englishName: 'Al-Qamar', englishNameTranslation: 'The Moon', numberOfAyahs: 55, revelationType: 'Meccan' },
  { number: 55, name: 'سُورَةُ الرَّحۡمَٰنِ', englishName: 'Ar-Rahmaan', englishNameTranslation: 'The Beneficent', numberOfAyahs: 78, revelationType: 'Medinan' },
  { number: 56, name: 'سُورَةُ الوَاقِعَةِ', englishName: 'Al-Waaqia', englishNameTranslation: 'The Inevitable', numberOfAyahs: 96, revelationType: 'Meccan' },
  { number: 57, name: 'سُورَةُ الحَدِيدِ', englishName: 'Al-Hadid', englishNameTranslation: 'The Iron', numberOfAyahs: 29, revelationType: 'Medinan' },
  { number: 58, name: 'سُورَةُ المُجَادَلَةِ', englishName: 'Al-Mujaadila', englishNameTranslation: 'The Pleading Woman', numberOfAyahs: 22, revelationType: 'Medinan' },
  { number: 59, name: 'سُورَةُ الحَشۡرِ', englishName: 'Al-Hashr', englishNameTranslation: 'The Exile', numberOfAyahs: 24, revelationType: 'Medinan' },
  { number: 60, name: 'سُورَةُ المُمۡتَحَنَةِ', englishName: 'Al-Mumtahana', englishNameTranslation: 'She that is to be examined', numberOfAyahs: 13, revelationType: 'Medinan' },
  { number: 61, name: 'سُورَةُ الصَّفِّ', englishName: 'As-Saff', englishNameTranslation: 'The Ranks', numberOfAyahs: 14, revelationType: 'Medinan' },
  { number: 62, name: 'سُورَةُ الجُمُعَةِ', englishName: "Al-Jumu'a", englishNameTranslation: 'Friday', numberOfAyahs: 11, revelationType: 'Medinan' },
  { number: 63, name: 'سُورَةُ المُنَافِقُونَ', englishName: 'Al-Munaafiqoon', englishNameTranslation: 'The Hypocrites', numberOfAyahs: 11, revelationType: 'Medinan' },
  { number: 64, name: 'سُورَةُ التَّغَابُنِ', englishName: 'At-Taghaabun', englishNameTranslation: 'Mutual Disillusion', numberOfAyahs: 18, revelationType: 'Medinan' },
  { number: 65, name: 'سُورَةُ الطَّلَاقِ', englishName: 'At-Talaaq', englishNameTranslation: 'Divorce', numberOfAyahs: 12, revelationType: 'Medinan' },
  { number: 66, name: 'سُورَةُ التَّحۡرِيمِ', englishName: 'At-Tahrim', englishNameTranslation: 'The Prohibition', numberOfAyahs: 12, revelationType: 'Medinan' },
  { number: 67, name: 'سُورَةُ المُلۡكِ', englishName: 'Al-Mulk', englishNameTranslation: 'The Sovereignty', numberOfAyahs: 30, revelationType: 'Meccan' },
  { number: 68, name: 'سُورَةُ القَلَمِ', englishName: 'Al-Qalam', englishNameTranslation: 'The Pen', numberOfAyahs: 52, revelationType: 'Meccan' },
  { number: 69, name: 'سُورَةُ الحَاقَّةِ', englishName: 'Al-Haaqqa', englishNameTranslation: 'The Reality', numberOfAyahs: 52, revelationType: 'Meccan' },
  { number: 70, name: 'سُورَةُ المَعَارِجِ', englishName: "Al-Ma'aarij", englishNameTranslation: 'The Ascending Stairways', numberOfAyahs: 44, revelationType: 'Meccan' },
  { number: 71, name: 'سُورَةُ نُوحٍ', englishName: 'Nooh', englishNameTranslation: 'Noah', numberOfAyahs: 28, revelationType: 'Meccan' },
  { number: 72, name: 'سُورَةُ الجِنِّ', englishName: 'Al-Jinn', englishNameTranslation: 'The Jinn', numberOfAyahs: 28, revelationType: 'Meccan' },
  { number: 73, name: 'سُورَةُ المُزَّمِّلِ', englishName: 'Al-Muzzammil', englishNameTranslation: 'The Enshrouded One', numberOfAyahs: 20, revelationType: 'Meccan' },
  { number: 74, name: 'سُورَةُ المُدَّثِّرِ', englishName: 'Al-Muddaththir', englishNameTranslation: 'The Cloaked One', numberOfAyahs: 56, revelationType: 'Meccan' },
  { number: 75, name: 'سُورَةُ القِيَامَةِ', englishName: 'Al-Qiyaama', englishNameTranslation: 'The Resurrection', numberOfAyahs: 40, revelationType: 'Meccan' },
  { number: 76, name: 'سُورَةُ الإِنسَانِ', englishName: 'Al-Insaan', englishNameTranslation: 'Man', numberOfAyahs: 31, revelationType: 'Medinan' },
  { number: 77, name: 'سُورَةُ المُرۡسَلَاتِ', englishName: 'Al-Mursalaat', englishNameTranslation: 'The Emissaries', numberOfAyahs: 50, revelationType: 'Meccan' },
  { number: 78, name: 'سُورَةُ النَّبَإِ', englishName: 'An-Naba', englishNameTranslation: 'The Announcement', numberOfAyahs: 40, revelationType: 'Meccan' },
  { number: 79, name: 'سُورَةُ النَّازِعَاتِ', englishName: "An-Naazi'aat", englishNameTranslation: 'Those who drag forth', numberOfAyahs: 46, revelationType: 'Meccan' },
  { number: 80, name: 'سُورَةُ عَبَسَ', englishName: 'Abasa', englishNameTranslation: 'He frowned', numberOfAyahs: 42, revelationType: 'Meccan' },
  { number: 81, name: 'سُورَةُ التَّكۡوِيرِ', englishName: 'At-Takwir', englishNameTranslation: 'The Overthrowing', numberOfAyahs: 29, revelationType: 'Meccan' },
  { number: 82, name: 'سُورَةُ الانفِطَارِ', englishName: 'Al-Infitaar', englishNameTranslation: 'The Cleaving', numberOfAyahs: 19, revelationType: 'Meccan' },
  { number: 83, name: 'سُورَةُ المُطَفِّفِينَ', englishName: 'Al-Mutaffifin', englishNameTranslation: 'Defrauding', numberOfAyahs: 36, revelationType: 'Meccan' },
  { number: 84, name: 'سُورَةُ الانشِقَاقِ', englishName: 'Al-Inshiqaaq', englishNameTranslation: 'The Splitting Open', numberOfAyahs: 25, revelationType: 'Meccan' },
  { number: 85, name: 'سُورَةُ البُرُوجِ', englishName: 'Al-Burooj', englishNameTranslation: 'The Constellations', numberOfAyahs: 22, revelationType: 'Meccan' },
  { number: 86, name: 'سُورَةُ الطَّارِقِ', englishName: 'At-Taariq', englishNameTranslation: 'The Morning Star', numberOfAyahs: 17, revelationType: 'Meccan' },
  { number: 87, name: 'سُورَةُ الأَعۡلَىٰ', englishName: "Al-A'laa", englishNameTranslation: 'The Most High', numberOfAyahs: 19, revelationType: 'Meccan' },
  { number: 88, name: 'سُورَةُ الغَاشِيَةِ', englishName: 'Al-Ghaashiya', englishNameTranslation: 'The Overwhelming', numberOfAyahs: 26, revelationType: 'Meccan' },
  { number: 89, name: 'سُورَةُ الفَجۡرِ', englishName: 'Al-Fajr', englishNameTranslation: 'The Dawn', numberOfAyahs: 30, revelationType: 'Meccan' },
  { number: 90, name: 'سُورَةُ البَلَدِ', englishName: 'Al-Balad', englishNameTranslation: 'The City', numberOfAyahs: 20, revelationType: 'Meccan' },
  { number: 91, name: 'سُورَةُ الشَّمۡسِ', englishName: 'Ash-Shams', englishNameTranslation: 'The Sun', numberOfAyahs: 15, revelationType: 'Meccan' },
  { number: 92, name: 'سُورَةُ اللَّيۡلِ', englishName: 'Al-Lail', englishNameTranslation: 'The Night', numberOfAyahs: 21, revelationType: 'Meccan' },
  { number: 93, name: 'سُورَةُ الضُّحَىٰ', englishName: 'Ad-Dhuhaa', englishNameTranslation: 'The Morning Hours', numberOfAyahs: 11, revelationType: 'Meccan' },
  { number: 94, name: 'سُورَةُ الشَّرۡحِ', englishName: 'Ash-Sharh', englishNameTranslation: 'The Consolation', numberOfAyahs: 8, revelationType: 'Meccan' },
  { number: 95, name: 'سُورَةُ التِّينِ', englishName: 'At-Tin', englishNameTranslation: 'The Fig', numberOfAyahs: 8, revelationType: 'Meccan' },
  { number: 96, name: 'سُورَةُ العَلَقِ', englishName: 'Al-Alaq', englishNameTranslation: 'The Clot', numberOfAyahs: 19, revelationType: 'Meccan' },
  { number: 97, name: 'سُورَةُ القَدۡرِ', englishName: 'Al-Qadr', englishNameTranslation: 'The Power, Fate', numberOfAyahs: 5, revelationType: 'Meccan' },
  { number: 98, name: 'سُورَةُ البَيِّنَةِ', englishName: 'Al-Bayyina', englishNameTranslation: 'The Evidence', numberOfAyahs: 8, revelationType: 'Medinan' },
  { number: 99, name: 'سُورَةُ الزَّلۡزَلَةِ', englishName: 'Az-Zalzala', englishNameTranslation: 'The Earthquake', numberOfAyahs: 8, revelationType: 'Medinan' },
  { number: 100, name: 'سُورَةُ العَادِيَاتِ', englishName: 'Al-Aadiyaat', englishNameTranslation: 'The Chargers', numberOfAyahs: 11, revelationType: 'Meccan' },
  { number: 101, name: 'سُورَةُ القَارِعَةِ', englishName: "Al-Qaari'a", englishNameTranslation: 'The Calamity', numberOfAyahs: 11, revelationType: 'Meccan' },
  { number: 102, name: 'سُورَةُ التَّكَاثُرِ', englishName: 'At-Takaathur', englishNameTranslation: 'Competition', numberOfAyahs: 8, revelationType: 'Meccan' },
  { number: 103, name: 'سُورَةُ العَصۡرِ', englishName: 'Al-Asr', englishNameTranslation: 'The Declining Day', numberOfAyahs: 3, revelationType: 'Meccan' },
  { number: 104, name: 'سُورَةُ الهُمَزَةِ', englishName: 'Al-Humaza', englishNameTranslation: 'The Traducer', numberOfAyahs: 9, revelationType: 'Meccan' },
  { number: 105, name: 'سُورَةُ الفِيلِ', englishName: 'Al-Fil', englishNameTranslation: 'The Elephant', numberOfAyahs: 5, revelationType: 'Meccan' },
  { number: 106, name: 'سُورَةُ قُرَيۡشٍ', englishName: 'Quraish', englishNameTranslation: 'Quraysh', numberOfAyahs: 4, revelationType: 'Meccan' },
  { number: 107, name: 'سُورَةُ المَاعُونِ', englishName: "Al-Maa'un", englishNameTranslation: 'Almsgiving', numberOfAyahs: 7, revelationType: 'Meccan' },
  { number: 108, name: 'سُورَةُ الكَوۡثَرِ', englishName: 'Al-Kawthar', englishNameTranslation: 'Abundance', numberOfAyahs: 3, revelationType: 'Meccan' },
  { number: 109, name: 'سُورَةُ الكَافِرُونَ', englishName: 'Al-Kaafiroon', englishNameTranslation: 'The Disbelievers', numberOfAyahs: 6, revelationType: 'Meccan' },
  { number: 110, name: 'سُورَةُ النَّصۡرِ', englishName: 'An-Nasr', englishNameTranslation: 'Divine Support', numberOfAyahs: 3, revelationType: 'Medinan' },
  { number: 111, name: 'سُورَةُ المَسَدِ', englishName: 'Al-Masad', englishNameTranslation: 'The Palm Fibre', numberOfAyahs: 5, revelationType: 'Meccan' },
  { number: 112, name: 'سُورَةُ الإِخۡلَاصِ', englishName: 'Al-Ikhlaas', englishNameTranslation: 'Sincerity', numberOfAyahs: 4, revelationType: 'Meccan' },
  { number: 113, name: 'سُورَةُ الفَلَقِ', englishName: 'Al-Falaq', englishNameTranslation: 'The Dawn', numberOfAyahs: 5, revelationType: 'Meccan' },
  { number: 114, name: 'سُورَةُ النَّاسِ', englishName: 'An-Naas', englishNameTranslation: 'Mankind', numberOfAyahs: 6, revelationType: 'Meccan' },
];

export const TOTAL_QURAN_AYAHS = ALL_114_SURAHS.reduce((sum, s) => sum + s.numberOfAyahs, 0);

export const TOTAL_MUSHAF_PAGES = 604;

export const ALL_30_JUZ: JuzMeta[] = [
  { number: 1, nameArabic: 'آلم', nameEnglish: 'Alif Lam Meem', startSurah: 1, startAyah: 1, endSurah: 2, endAyah: 141, startPage: 1, endPage: 21 },
  { number: 2, nameArabic: 'سَيَقُولُ', nameEnglish: 'Sayaqool', startSurah: 2, startAyah: 142, endSurah: 2, endAyah: 252, startPage: 22, endPage: 41 },
  { number: 3, nameArabic: 'تِلْكَ الرُّسُلُ', nameEnglish: 'Tilkal Rusul', startSurah: 2, startAyah: 253, endSurah: 3, endAyah: 92, startPage: 42, endPage: 61 },
  { number: 4, nameArabic: 'لَنْ تَنَالُوا', nameEnglish: 'Lan Tana Loo', startSurah: 3, startAyah: 93, endSurah: 4, endAyah: 23, startPage: 62, endPage: 81 },
  { number: 5, nameArabic: 'وَالْمُحْصَنَاتُ', nameEnglish: 'Wal Mohsanat', startSurah: 4, startAyah: 24, endSurah: 4, endAyah: 147, startPage: 82, endPage: 101 },
  { number: 6, nameArabic: 'لَا يُحِبُّ اللَّهُ', nameEnglish: 'La Yuhibbullah', startSurah: 4, startAyah: 148, endSurah: 5, endAyah: 81, startPage: 102, endPage: 121 },
  { number: 7, nameArabic: 'وَإِذَا سَمِعُوا', nameEnglish: 'Wa Iza Samiu', startSurah: 5, startAyah: 82, endSurah: 6, endAyah: 110, startPage: 122, endPage: 141 },
  { number: 8, nameArabic: 'وَلَوْ أَنَّنَا', nameEnglish: 'Wa Lau Annana', startSurah: 6, startAyah: 111, endSurah: 7, endAyah: 87, startPage: 142, endPage: 161 },
  { number: 9, nameArabic: 'قَالَ الْمَلَأُ', nameEnglish: 'Qalal Malao', startSurah: 7, startAyah: 88, endSurah: 8, endAyah: 40, startPage: 162, endPage: 181 },
  { number: 10, nameArabic: 'وَاعْلَمُوا', nameEnglish: 'Wa Alamu', startSurah: 8, startAyah: 41, endSurah: 9, endAyah: 92, startPage: 182, endPage: 201 },
  { number: 11, nameArabic: 'يَعْتَذِرُونَ', nameEnglish: 'Yatazeroon', startSurah: 9, startAyah: 93, endSurah: 11, endAyah: 5, startPage: 202, endPage: 221 },
  { number: 12, nameArabic: 'وَمَا مِنْ دَابَّةٍ', nameEnglish: 'Wa Mamin Daabat', startSurah: 11, startAyah: 6, endSurah: 12, endAyah: 52, startPage: 222, endPage: 241 },
  { number: 13, nameArabic: 'وَمَا أُبَرِّئُ', nameEnglish: 'Wa Ma Ubarrio', startSurah: 12, startAyah: 53, endSurah: 14, endAyah: 52, startPage: 242, endPage: 261 },
  { number: 14, nameArabic: 'رُبَمَا', nameEnglish: 'Rubama', startSurah: 15, startAyah: 1, endSurah: 16, endAyah: 128, startPage: 262, endPage: 281 },
  { number: 15, nameArabic: 'سُبْحَانَ الَّذِي', nameEnglish: 'Subhanallazi', startSurah: 17, startAyah: 1, endSurah: 18, endAyah: 74, startPage: 282, endPage: 301 },
  { number: 16, nameArabic: 'قَالَ أَلَمْ', nameEnglish: 'Qal Alam', startSurah: 18, startAyah: 75, endSurah: 20, endAyah: 135, startPage: 302, endPage: 321 },
  { number: 17, nameArabic: 'اقْتَرَبَ', nameEnglish: 'Aqtarabo', startSurah: 21, startAyah: 1, endSurah: 22, endAyah: 78, startPage: 322, endPage: 341 },
  { number: 18, nameArabic: 'قَدْ أَفْلَحَ', nameEnglish: 'Qadd Aflaha', startSurah: 23, startAyah: 1, endSurah: 25, endAyah: 20, startPage: 342, endPage: 361 },
  { number: 19, nameArabic: 'وَقَالَ الَّذِينَ', nameEnglish: 'Wa Qalallazina', startSurah: 25, startAyah: 21, endSurah: 27, endAyah: 55, startPage: 362, endPage: 381 },
  { number: 20, nameArabic: 'أَمَّنْ خَلَقَ', nameEnglish: 'Amman Khalaqa', startSurah: 27, startAyah: 56, endSurah: 29, endAyah: 45, startPage: 382, endPage: 401 },
  { number: 21, nameArabic: 'اتْلُ مَا أُوحِيَ', nameEnglish: 'Utlu Ma Oohiya', startSurah: 29, startAyah: 46, endSurah: 33, endAyah: 30, startPage: 402, endPage: 421 },
  { number: 22, nameArabic: 'وَمَنْ يَقْنُتْ', nameEnglish: 'Wa Manyaqnut', startSurah: 33, startAyah: 31, endSurah: 36, endAyah: 27, startPage: 422, endPage: 441 },
  { number: 23, nameArabic: 'وَمَا لِيَ', nameEnglish: 'Wa Mali', startSurah: 36, startAyah: 28, endSurah: 39, endAyah: 31, startPage: 442, endPage: 461 },
  { number: 24, nameArabic: 'فَمَنْ أَظْلَمُ', nameEnglish: 'Faman Azlam', startSurah: 39, startAyah: 32, endSurah: 41, endAyah: 46, startPage: 462, endPage: 481 },
  { number: 25, nameArabic: 'إِلَيْهِ يُرَدُّ', nameEnglish: 'Elahe Yuruddo', startSurah: 41, startAyah: 47, endSurah: 45, endAyah: 37, startPage: 482, endPage: 501 },
  { number: 26, nameArabic: 'حم', nameEnglish: 'Ha Meem', startSurah: 46, startAyah: 1, endSurah: 51, endAyah: 30, startPage: 502, endPage: 521 },
  { number: 27, nameArabic: 'قَالَ فَمَا خَطْبُكُمْ', nameEnglish: 'Qala Fama Khatbukum', startSurah: 51, startAyah: 31, endSurah: 57, endAyah: 29, startPage: 522, endPage: 541 },
  { number: 28, nameArabic: 'قَدْ سَمِعَ اللَّهُ', nameEnglish: 'Qadd Sami Allah', startSurah: 58, startAyah: 1, endSurah: 66, endAyah: 12, startPage: 542, endPage: 561 },
  { number: 29, nameArabic: 'تَبَارَكَ الَّذِي', nameEnglish: 'Tabarakallazi', startSurah: 67, startAyah: 1, endSurah: 77, endAyah: 50, startPage: 562, endPage: 581 },
  { number: 30, nameArabic: 'عَمَّ', nameEnglish: 'Amma Yatasaaloon', startSurah: 78, startAyah: 1, endSurah: 114, endAyah: 6, startPage: 582, endPage: 604 },
];

const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

export function toArabicIndicDigits(value: number): string {
  return String(Math.max(0, Math.round(value)))
    .split('')
    .map((ch) => ARABIC_INDIC_DIGITS[Number(ch)] ?? ch)
    .join('');
}

export function clampMushafPage(pageNumber: number): number {
  if (!Number.isFinite(pageNumber)) return 1;
  return Math.max(1, Math.min(TOTAL_MUSHAF_PAGES, Math.round(pageNumber)));
}

export function getJuzForMushafPage(pageNumber: number): JuzMeta {
  const safe = clampMushafPage(pageNumber);
  return (
    ALL_30_JUZ.find((j) => safe >= j.startPage && safe <= j.endPage) ||
    ALL_30_JUZ[0]
  );
}

export function getOpenBookPagePair(pageNumber: number): { rightPage: number; leftPage: number | null } {
  const safe = clampMushafPage(pageNumber);
  const rightPage = safe % 2 === 1 ? safe : safe - 1;
  const leftPage = rightPage + 1 <= TOTAL_MUSHAF_PAGES ? rightPage + 1 : null;
  return { rightPage, leftPage };
}

export type QuranMushafVisualStyle = 'scan_color' | 'scan_ink' | 'script';

/**
 * Verified 604-page physical Mushaf scan image CDNs with automatic multi-host fallback.
 * Page numbering matches standard 604-page Medina/Sunni layout (001..604).
 */
export function getMushafScanImageCandidates(
  pageNumber: number,
  style: Exclude<QuranMushafVisualStyle, 'script'> = 'scan_color'
): string[] {
  const safe = clampMushafPage(pageNumber);
  const pad3 = String(safe).padStart(3, '0');
  if (style === 'scan_ink') {
    return [
      `https://android.quran.com/data/width_1280/page${pad3}.png`,
      `https://android.quran.com/data/width_1024/page${pad3}.png`,
    ];
  }
  return [
    `https://raw.githubusercontent.com/GovarJabbar/Quran-PNG/master/${pad3}.png`,
    `https://android.quran.com/data/width_1280/page${pad3}.png`,
    `https://android.quran.com/data/width_1024/page${pad3}.png`,
  ];
}

const BISMILLAH_PREFIX_RE =
  /^\s*(?:بِسْمِ\s+ٱللَّهِ\s+ٱلرَّحْمَٰنِ\s+ٱلرَّحِيمِ|بِسۡمِ\s+اللهِ\s+الرَّحۡمٰنِ\s+الرَّحِيۡمِ)\s*/;

export function stripLeadingBismillahForMushaf(
  arabicText: string,
  surahNumber: number,
  numberInSurah: number
): { showSeparateBismillah: boolean; bodyText: string } {
  if (numberInSurah !== 1 || surahNumber === 1 || surahNumber === 9) {
    return { showSeparateBismillah: false, bodyText: arabicText };
  }
  const stripped = arabicText.replace(BISMILLAH_PREFIX_RE, '').trim();
  return {
    showSeparateBismillah: true,
    bodyText: stripped || arabicText,
  };
}

export const ALL_7_MANZILS: ManzilMeta[] = [
  { number: 1, title: 'Manzil 1', dayLabel: 'Friday · Al-Fatiha to An-Nisa', startSurah: 1, endSurah: 4, startRef: '1:1', endRef: '4:176' },
  { number: 2, title: 'Manzil 2', dayLabel: 'Saturday · Al-Maida to At-Tawbah', startSurah: 5, endSurah: 9, startRef: '5:1', endRef: '9:129' },
  { number: 3, title: 'Manzil 3', dayLabel: 'Sunday · Yunus to An-Nahl', startSurah: 10, endSurah: 16, startRef: '10:1', endRef: '16:128' },
  { number: 4, title: 'Manzil 4', dayLabel: 'Monday · Al-Isra to Al-Furqan', startSurah: 17, endSurah: 25, startRef: '17:1', endRef: '25:77' },
  { number: 5, title: 'Manzil 5', dayLabel: 'Tuesday · Ash-Shuara to Yaseen', startSurah: 26, endSurah: 36, startRef: '26:1', endRef: '36:83' },
  { number: 6, title: 'Manzil 6', dayLabel: 'Wednesday · As-Saffat to Al-Hujurat', startSurah: 37, endSurah: 49, startRef: '37:1', endRef: '49:18' },
  { number: 7, title: 'Manzil 7', dayLabel: 'Thursday · Qaf to An-Nas', startSurah: 50, endSurah: 114, startRef: '50:1', endRef: '114:6' },
];

export const QARI_RECITERS: QariReciter[] = [
  {
    id: 'ar.alafasy',
    name: 'Mishary Rashid Alafasy',
    arabicName: 'مشاري بن راشد العفاسي',
    style: 'Murattal',
    country: 'Kuwait',
    supportsFullSurahAudio: true,
    defaultBitrate: 128,
  },
  {
    id: 'ar.husary',
    name: 'Mahmoud Khalil Al-Husary',
    arabicName: 'محمود خليل الحصري',
    style: 'Murattal',
    country: 'Egypt',
    supportsFullSurahAudio: true,
    defaultBitrate: 128,
  },
  {
    id: 'ar.abdulbasitmurattal',
    name: "Abdul Basit 'Abd us-Samad",
    arabicName: 'عبد الباسط عبد الصمد',
    style: 'Murattal',
    country: 'Egypt',
    supportsFullSurahAudio: true,
    defaultBitrate: 128,
  },
  {
    id: 'ar.minshawi',
    name: 'Mohamed Siddiq Al-Minshawi',
    arabicName: 'محمد صديق المنشاوي',
    style: 'Murattal',
    country: 'Egypt',
    supportsFullSurahAudio: true,
    defaultBitrate: 128,
  },
  {
    id: 'ar.shaatree',
    name: 'Abu Bakr Al-Shatri',
    arabicName: 'أبو بكر الشاطري',
    style: 'Murattal',
    country: 'Saudi Arabia',
    supportsFullSurahAudio: true,
    defaultBitrate: 128,
  },
  {
    id: 'ar.mahermuaiqly',
    name: 'Maher Al Muaiqly',
    arabicName: 'ماهر المعيقلي',
    style: 'Murattal',
    country: 'Saudi Arabia',
    supportsFullSurahAudio: true,
    defaultBitrate: 128,
  },
];

export const HADITH_COLLECTIONS: HadithCollectionMeta[] = [
  {
    id: 'bukhari',
    title: 'Sahih al-Bukhari',
    arabicTitle: 'صحيح البخاري',
    compiler: 'Imam Muhammad ibn Ismail al-Bukhari',
    approxTotalHadiths: 7563,
    description: 'Most authentic Sunni Hadith compilation organized across 97 Books.',
  },
  {
    id: 'muslim',
    title: 'Sahih Muslim',
    arabicTitle: 'صحيح مسلم',
    compiler: 'Imam Muslim ibn al-Hajjaj',
    approxTotalHadiths: 7453,
    description: 'Canonical Sahih collection known for precise chain organization.',
  },
  {
    id: 'abudawud',
    title: 'Sunan Abi Dawud',
    arabicTitle: 'سنن أبي داود',
    compiler: 'Imam Abu Dawud Sulayman al-Sijistani',
    approxTotalHadiths: 5274,
    description: 'Core legal & devotional traditions among the Six Canonical Books.',
  },
  {
    id: 'tirmidhi',
    title: "Jami' at-Tirmidhi",
    arabicTitle: 'جامع الترمذي',
    compiler: 'Imam Muhammad ibn Isa at-Tirmidhi',
    approxTotalHadiths: 3956,
    description: 'Includes scholarly grading commentary and juristic comparisons.',
  },
  {
    id: 'nasai',
    title: "Sunan an-Nasa'i",
    arabicTitle: 'سنن النسائي',
    compiler: "Imam Ahmad ibn Shu'ayb an-Nasa'i",
    approxTotalHadiths: 5758,
    description: 'Renowned for strict authentication criteria across worship & ethics.',
  },
  {
    id: 'ibnmajah',
    title: 'Sunan Ibn Majah',
    arabicTitle: 'سنن ابن ماجه',
    compiler: 'Imam Muhammad ibn Yazid Ibn Majah',
    approxTotalHadiths: 4341,
    description: 'Final volume of Kutub al-Sittah with well-structured thematic chapters.',
  },
];

export function computeGlobalAyahNumber(surahNumber: number, ayahInSurah: number): number {
  let offset = 0;
  for (const s of ALL_114_SURAHS) {
    if (s.number === surahNumber) {
      return offset + Math.max(1, Math.min(ayahInSurah, s.numberOfAyahs));
    }
    offset += s.numberOfAyahs;
  }
  return Math.max(1, ayahInSurah);
}

export function getSurahMeta(surahNumber: number): SurahMeta {
  return ALL_114_SURAHS.find((s) => s.number === surahNumber) || ALL_114_SURAHS[0];
}

// Curated authentic offline core Surahs (1, 112, 113, 114) so reader works instantaneously offline
export const OFFLINE_STARTER_SURAHS: Record<number, QuranAyahRecord[]> = {
  1: [
    {
      number: 1,
      surahNumber: 1,
      surahName: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahEnglishName: 'Al-Faatiha',
      numberInSurah: 1,
      juz: 1,
      manzil: 1,
      page: 1,
      ruku: 1,
      hizbQuarter: 1,
      arabic: 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ',
      english: 'In the name of Allah, the Entirely Merciful, the Especially Merciful.',
      hindi: 'अल्लाह के नाम से जो बड़ा मेहरबान, निहायत रहम वाला है।',
      urdu: 'شروع اللہ کے نام سے جو بڑا مہربان نہایت رحم والا ہے۔',
      transliteration: 'Bismillaahir Rahmaanir Raheem',
    },
    {
      number: 2,
      surahNumber: 1,
      surahName: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahEnglishName: 'Al-Faatiha',
      numberInSurah: 2,
      juz: 1,
      manzil: 1,
      page: 1,
      ruku: 1,
      hizbQuarter: 1,
      arabic: 'ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ',
      english: 'All praise is due to Allah, Lord of the worlds.',
      hindi: 'सारी प्रशंसा अल्लाह के लिए है जो सारे जहानों का पालनहार है।',
      urdu: 'سب تعریفیں اللہ ہی کے لیے ہیں جو تمام جہانوں کا پالنے والا ہے۔',
      transliteration: "Alhamdu lillaahi Rabbil 'aalameen",
    },
    {
      number: 3,
      surahNumber: 1,
      surahName: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahEnglishName: 'Al-Faatiha',
      numberInSurah: 3,
      juz: 1,
      manzil: 1,
      page: 1,
      ruku: 1,
      hizbQuarter: 1,
      arabic: 'ٱلرَّحْمَٰنِ ٱلرَّحِيمِ',
      english: 'The Entirely Merciful, the Especially Merciful,',
      hindi: 'बड़ा मेहरबान, निहायत रहम वाला,',
      urdu: 'بڑا مہربان نہایت رحم والا،',
      transliteration: 'Ar-Rahmaanir-Raheem',
    },
    {
      number: 4,
      surahNumber: 1,
      surahName: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahEnglishName: 'Al-Faatiha',
      numberInSurah: 4,
      juz: 1,
      manzil: 1,
      page: 1,
      ruku: 1,
      hizbQuarter: 1,
      arabic: 'مَٰلِكِ يَوْمِ ٱلدِّينِ',
      english: 'Sovereign of the Day of Recompense.',
      hindi: 'बदले के दिन (क़ियामत) का मालिक।',
      urdu: 'بدلے کے دن (قیامت) کا مالک۔',
      transliteration: 'Maaliki Yawmid-Deen',
    },
    {
      number: 5,
      surahNumber: 1,
      surahName: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahEnglishName: 'Al-Faatiha',
      numberInSurah: 5,
      juz: 1,
      manzil: 1,
      page: 1,
      ruku: 1,
      hizbQuarter: 1,
      arabic: 'إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ',
      english: 'It is You we worship and You we ask for help.',
      hindi: 'हम केवल तेरी ही इबादत करते हैं और केवल तुझी से मदद माँगते हैं।',
      urdu: 'ہم تیری ہی عبادت کرتے ہیں اور تجھی سے مدد مانگتے ہیں۔',
      transliteration: "Iyyaaka na'budu wa lyyaaka nasta'een",
    },
    {
      number: 6,
      surahNumber: 1,
      surahName: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahEnglishName: 'Al-Faatiha',
      numberInSurah: 6,
      juz: 1,
      manzil: 1,
      page: 1,
      ruku: 1,
      hizbQuarter: 1,
      arabic: 'ٱهْدِنَا ٱلصِّرَٰطَ ٱلْمُسْتَقِيمَ',
      english: 'Guide us to the straight path,',
      hindi: 'हमें सीधा रास्ता दिखा,',
      urdu: 'ہمیں سیدھا راستہ دکھا،',
      transliteration: 'Ihdinas-Siraatal-Mustaqeem',
    },
    {
      number: 7,
      surahNumber: 1,
      surahName: 'سُورَةُ ٱلْفَاتِحَةِ',
      surahEnglishName: 'Al-Faatiha',
      numberInSurah: 7,
      juz: 1,
      manzil: 1,
      page: 1,
      ruku: 1,
      hizbQuarter: 1,
      arabic: 'صِرَٰطَ ٱلَّذِينَ أَنْعَمْتَ عَلَيْهِمْ غَيْرِ ٱلْمَغْضُوبِ عَلَيْهِمْ وَلَا ٱلضَّآلِّينَ',
      english: 'The path of those upon whom You have bestowed favor, not of those who have evoked anger or of those who are astray.',
      hindi: 'उन लोगों का रास्ता जिन पर तूने इनाम (अनुग्रह) किया, न कि उन लोगों का जिन पर तेरा प्रकोप हुआ और न गुमराह लोगों का।',
      urdu: 'ان لوگوں کا راستہ جن پر تو نے انعام کیا، ان کا نہیں جن پر غضب کیا گیا اور نہ گمراہوں کا۔',
      transliteration: "Siraatal-lazeena an'amta 'alaihim ghayril-maghdoobi 'alaihim wa lad-daaalleen",
    },
  ],
  112: [
    {
      number: 6222,
      surahNumber: 112,
      surahName: 'سُورَةُ الإِخۡلَاصِ',
      surahEnglishName: 'Al-Ikhlaas',
      numberInSurah: 1,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 554,
      hizbQuarter: 240,
      arabic: 'قُلْ هُوَ ٱللَّهُ أَحَدٌ',
      english: 'Say, "He is Allah, [who is] One,',
      hindi: 'कह दो कि वह अल्लाह एक (अद्वितीय) है।',
      urdu: 'کہہ دیجیے کہ وہ اللہ ایک ہے۔',
      transliteration: 'Qul huwal laahu ahad',
    },
    {
      number: 6223,
      surahNumber: 112,
      surahName: 'سُورَةُ الإِخۡلَاصِ',
      surahEnglishName: 'Al-Ikhlaas',
      numberInSurah: 2,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 554,
      hizbQuarter: 240,
      arabic: 'ٱللَّهُ ٱلصَّمَدُ',
      english: 'Allah, the Eternal Refuge.',
      hindi: 'अल्लाह बेनियाज़ (सर्वोपरि और निस्पृह) है।',
      urdu: 'اللہ بے نیاز ہے۔',
      transliteration: 'Allaahus-Samad',
    },
    {
      number: 6224,
      surahNumber: 112,
      surahName: 'سُورَةُ الإِخۡلَاصِ',
      surahEnglishName: 'Al-Ikhlaas',
      numberInSurah: 3,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 554,
      hizbQuarter: 240,
      arabic: 'لَمْ يَلِدْ وَلَمْ يُولَدْ',
      english: 'He neither begets nor is born,',
      hindi: 'न उसने किसी को जना है और न वह किसी से जना गया है।',
      urdu: 'نہ اس نے کسی کو جنا اور نہ وہ کسی سے جنا گیا۔',
      transliteration: 'Lam yalid wa lam yoolad',
    },
    {
      number: 6225,
      surahNumber: 112,
      surahName: 'سُورَةُ الإِخۡلَاصِ',
      surahEnglishName: 'Al-Ikhlaas',
      numberInSurah: 4,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 554,
      hizbQuarter: 240,
      arabic: 'وَلَمْ يَكُن لَّهُۥ كُفُوًا أَحَدٌۢ',
      english: 'Nor is there to Him any equivalent."',
      hindi: 'और न कोई उसके बराबर (समान) है।',
      urdu: 'اور کوئی اس کے ہمسر نہیں ہے۔',
      transliteration: 'Wa lam yakul-lahoo kufuwan ahad',
    },
  ],
  113: [
    {
      number: 6226,
      surahNumber: 113,
      surahName: 'سُورَةُ الفَلَقِ',
      surahEnglishName: 'Al-Falaq',
      numberInSurah: 1,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 555,
      hizbQuarter: 240,
      arabic: 'قُلْ أَعُوذُ بِرَبِّ ٱلْفَلَقِ',
      english: 'Say, "I seek refuge in the Lord of daybreak',
      hindi: 'कह दो कि मैं सुबह के रब की पनाह माँगता हूँ,',
      urdu: 'کہہ دیجیے میں صبح کے رب کی پناہ مانگتا ہوں،',
      transliteration: "Qul a'oozu bi rabbil-falaq",
    },
    {
      number: 6227,
      surahNumber: 113,
      surahName: 'سُورَةُ الفَلَقِ',
      surahEnglishName: 'Al-Falaq',
      numberInSurah: 2,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 555,
      hizbQuarter: 240,
      arabic: 'مِن شَرِّ مَا خَلَقَ',
      english: 'From the evil of that which He created',
      hindi: 'हर उस चीज़ की बुराई से जो उसने पैदा की है,',
      urdu: 'ہر اس چیز کے شر سے جو اس نے پیدا کی،',
      transliteration: 'Min sharri maa khalaq',
    },
    {
      number: 6228,
      surahNumber: 113,
      surahName: 'سُورَةُ الفَلَقِ',
      surahEnglishName: 'Al-Falaq',
      numberInSurah: 3,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 555,
      hizbQuarter: 240,
      arabic: 'وَمِن شَرِّ غَاسِقٍ إِذَا وَقَبَ',
      english: 'And from the evil of darkness when it settles',
      hindi: 'और अँधेरी रात की बुराई से जब वह छा जाए,',
      urdu: 'اور اندھیری رات کے شر سے جب وہ چھا جائے،',
      transliteration: 'Wa min sharri ghaasiqin izaa waqab',
    },
    {
      number: 6229,
      surahNumber: 113,
      surahName: 'سُورَةُ الفَلَقِ',
      surahEnglishName: 'Al-Falaq',
      numberInSurah: 4,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 555,
      hizbQuarter: 240,
      arabic: 'وَمِن شَرِّ ٱلنَّفَّٰثَٰتِ فِى ٱلْعُقَدِ',
      english: 'And from the evil of the blowers in knots',
      hindi: 'और गाँठों में फूँक मारने वालियों (जादू) की बुराई से,',
      urdu: 'اور گرہوں میں پھونک مارنے والیوں کے شر سے،',
      transliteration: "Wa min sharrin-naffaathaati fil 'uqad",
    },
    {
      number: 6230,
      surahNumber: 113,
      surahName: 'سُورَةُ الفَلَقِ',
      surahEnglishName: 'Al-Falaq',
      numberInSurah: 5,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 555,
      hizbQuarter: 240,
      arabic: 'وَمِن شَرِّ حَاسِدٍ إِذَا حَسَدَ',
      english: 'And from the evil of an envier when he envies."',
      hindi: 'और हसद (ईर्ष्या) करने वाले की बुराई से जब वह ईर्ष्या करे।',
      urdu: 'اور حسد کرنے والے کے شر سے جب وہ حسد کرے۔',
      transliteration: 'Wa min sharri haasidin izaa hasad',
    },
  ],
  114: [
    {
      number: 6231,
      surahNumber: 114,
      surahName: 'سُورَةُ النَّاسِ',
      surahEnglishName: 'An-Naas',
      numberInSurah: 1,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 556,
      hizbQuarter: 240,
      arabic: 'قُلْ أَعُوذُ بِرَبِّ ٱلنَّاسِ',
      english: 'Say, "I seek refuge in the Lord of mankind,',
      hindi: 'कह दो कि मैं लोगों के रब की पनाह माँगता हूँ,',
      urdu: 'کہہ دیجیے کہ میں لوگوں کے رب کی پناہ مانگتا ہوں،',
      transliteration: "Qul a'oozu bi rabbin-naas",
    },
    {
      number: 6232,
      surahNumber: 114,
      surahName: 'سُورَةُ النَّاسِ',
      surahEnglishName: 'An-Naas',
      numberInSurah: 2,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 556,
      hizbQuarter: 240,
      arabic: 'مَلِكِ ٱلنَّاسِ',
      english: 'The Sovereign of mankind.',
      hindi: 'लोगों के बादशाह,',
      urdu: 'لوگوں کے بادشاہ،',
      transliteration: 'Malikin-naas',
    },
    {
      number: 6233,
      surahNumber: 114,
      surahName: 'سُورَةُ النَّاسِ',
      surahEnglishName: 'An-Naas',
      numberInSurah: 3,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 556,
      hizbQuarter: 240,
      arabic: 'إِلَٰهِ ٱلنَّاسِ',
      english: 'The God of mankind,',
      hindi: 'लोगों के माबूद (पूज्य),',
      urdu: 'لوگوں کے معبود،',
      transliteration: 'Ilaahin-naas',
    },
    {
      number: 6234,
      surahNumber: 114,
      surahName: 'سُورَةُ النَّاسِ',
      surahEnglishName: 'An-Naas',
      numberInSurah: 4,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 556,
      hizbQuarter: 240,
      arabic: 'مِن شَرِّ ٱلْوَسْوَاسِ ٱلْخَنَّاسِ',
      english: 'From the evil of the retreating whisperer -',
      hindi: 'वसवसा डालने वाले (भ्रमित करने वाले) की बुराई से जो पीछे हट जाता है,',
      urdu: 'وسوسہ ڈالنے والے کے شر سے جو پیچھے ہٹ جاتا ہے،',
      transliteration: 'Min sharril-waswaasil-khannaas',
    },
    {
      number: 6235,
      surahNumber: 114,
      surahName: 'سُورَةُ النَّاسِ',
      surahEnglishName: 'An-Naas',
      numberInSurah: 5,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 556,
      hizbQuarter: 240,
      arabic: 'ٱلَّذِى يُوَسْوِسُ فِى صُدُورِ ٱلنَّاسِ',
      english: 'Who whispers [evil] into the breasts of mankind -',
      hindi: 'जो लोगों के सीनों में वसवसा डालता है,',
      urdu: 'جو لوگوں کے سینوں میں وسوسہ ڈالتا ہے،',
      transliteration: 'Allazee yuwaswisu fee sudoorin-naas',
    },
    {
      number: 6236,
      surahNumber: 114,
      surahName: 'سُورَةُ النَّاسِ',
      surahEnglishName: 'An-Naas',
      numberInSurah: 6,
      juz: 30,
      manzil: 7,
      page: 604,
      ruku: 556,
      hizbQuarter: 240,
      arabic: 'مِنَ ٱلْجِنَّةِ وَٱلنَّاسِ',
      english: 'From among the jinn and mankind."',
      hindi: 'जिन्नों और इंसानों में से।',
      urdu: 'جنوں اور انسانوں میں سے۔',
      transliteration: 'Minal-jinnati wan-naas',
    },
  ],
};

// Authentic verified Hadith fallback starter items for zero-network offline resilience
export const OFFLINE_STARTER_HADITHS: Record<HadithCollectionMeta['id'], HadithRecord[]> = {
  bukhari: [
    {
      collectionId: 'bukhari',
      collectionTitle: 'Sahih al-Bukhari',
      hadithNumber: 1,
      bookNumber: 1,
      bookTitle: 'Revelation (Kitab Al-Wahy)',
      arabicText:
        'إِنَّمَا الأَعْمَالُ بِالنِّيَّاتِ، وَإِنَّمَا لِكُلِّ امْرِئٍ مَا نَوَى، فَمَنْ كَانَتْ هِجْرَتُهُ إِلَى دُنْيَا يُصِيبُهَا أَوْ إِلَى امْرَأَةٍ يَنْكِحُهَا، فَهِجْرَتُهُ إِلَى مَا هَاجَرَ إِلَيْهِ',
      englishText:
        "Narrated 'Umar bin Al-Khattab: I heard Allah's Messenger (ﷺ) saying, 'The reward of deeds depends upon the intentions and every person will get the reward according to what he has intended.'",
      grade: 'Sahih',
      reference: 'Sahih al-Bukhari 1 (Book 1, Hadith 1)',
    },
    {
      collectionId: 'bukhari',
      collectionTitle: 'Sahih al-Bukhari',
      hadithNumber: 5027,
      bookNumber: 66,
      bookTitle: 'Virtues of the Quran',
      arabicText: 'خَيْرُكُمْ مَنْ تَعَلَّمَ الْقُرْآنَ وَعَلَّمَهُ',
      englishText:
        "Narrated 'Uthman: The Prophet (ﷺ) said, 'The best among you (Muslims) are those who learn the Qur'an and teach it.'",
      grade: 'Sahih',
      reference: 'Sahih al-Bukhari 5027 (Book 66, Hadith 49)',
    },
  ],
  muslim: [
    {
      collectionId: 'muslim',
      collectionTitle: 'Sahih Muslim',
      hadithNumber: 8,
      bookNumber: 1,
      bookTitle: 'The Book of Faith (Kitab Al-Iman)',
      arabicText:
        'بُنِيَ الإِسْلاَمُ عَلَى خَمْسٍ شَهَادَةِ أَنْ لاَ إِلَهَ إِلاَّ اللَّهُ وَأَنَّ مُحَمَّدًا عَبْدُهُ وَرَسُولُهُ وَإِقَامِ الصَّلاَةِ وَإِيتَاءِ الزَّكَاةِ وَحَجِّ الْبَيْتِ وَصَوْمِ رَمَضَانَ',
      englishText:
        'It is narrated on the authority of Ibn Umar that the Messenger of Allah (ﷺ) said: Islam is founded on five (pillars): bearing witness that there is no god but Allah and Muhammad is His servant and Messenger, establishing prayer, paying Zakah, performing Hajj, and fasting in Ramadan.',
      grade: 'Sahih',
      reference: 'Sahih Muslim 16c (Book 1, Hadith 21)',
    },
  ],
  abudawud: [],
  tirmidhi: [],
  nasai: [],
  ibnmajah: [],
};
