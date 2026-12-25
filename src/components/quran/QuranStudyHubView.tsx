import React, { useEffect, useState } from 'react';
import {
  Bookmark,
  Flame,
  HardDrive,
  History,
  ListMusic,
  Play,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { TOTAL_QURAN_AYAHS } from '../../data/quranMetadata';
import {
  clearAllQuranOfflineCache,
  deleteOfflineHadithSection,
  deleteOfflineJuzBundle,
  deleteOfflineSurahAudio,
  deleteOfflineSurahBundle,
  formatBytesCompact,
  getOfflineStorageSummary,
  type OfflineStorageSummary,
  type QuranAudioEngineMode,
  type QuranStudentState,
} from '../../services/quranOfflineStore';

interface QuranStudyHubViewProps {
  studentState: QuranStudentState;
  offlineRefreshNonce: number;
  onUpdateGoalTarget: (target: number) => void;
  onRemoveBookmark: (id: string) => void;
  onRemoveNote: (key: string) => void;
  onRemovePlaylistItem: (id: string) => void;
  onJumpToAyah: (surah: number, ayah: number, autoPlayMode?: QuranAudioEngineMode) => void;
  onOfflineChanged: () => void;
}

export const QuranStudyHubView: React.FC<QuranStudyHubViewProps> = ({
  studentState,
  offlineRefreshNonce,
  onUpdateGoalTarget,
  onRemoveBookmark,
  onRemoveNote,
  onRemovePlaylistItem,
  onJumpToAyah,
  onOfflineChanged,
}) => {
  const [storageSummary, setStorageSummary] = useState<OfflineStorageSummary | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getOfflineStorageSummary().then((summary) => {
      if (active) setStorageSummary(summary);
    });
    return () => {
      active = false;
    };
  }, [offlineRefreshNonce]);

  const goalPct = Math.min(
    100,
    Math.round((studentState.goal.todayAyahsCount / Math.max(1, studentState.goal.dailyAyahTarget)) * 100)
  );
  const overallQuranPct = Math.min(
    100,
    Number(((studentState.readAyahKeys.length / TOTAL_QURAN_AYAHS) * 100).toFixed(1))
  );
  const notesList = Object.values(studentState.notes).sort((a, b) => b.updatedAt - a.updatedAt);
  const highlightsCount = Object.keys(studentState.highlights).length;

  return (
    <div className="space-y-5">
      {/* Row 1: Daily Reading Goal & Overall Completion */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-[#9A3412] dark:text-[#FDBA74]" />
              <h3 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
                Daily Reading Goal
              </h3>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#9A3412] dark:text-[#FDBA74]">
              {studentState.goal.streakDays} day streak
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[#57534E] dark:text-[#B8B0A4]">
              <span className="font-mono tabular-nums">
                {studentState.goal.todayAyahsCount} / {studentState.goal.dailyAyahTarget} Ayahs today
              </span>
              <span className="font-mono tabular-nums">{goalPct}%</span>
            </div>
            <div className="h-2 rounded-full bg-[#EBE6DF] dark:bg-[#2E2924] overflow-hidden">
              <div className="h-full bg-[#9A3412] transition-all" style={{ width: `${goalPct}%` }} />
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 text-xs text-[#57534E] dark:text-[#B8B0A4] pt-1">
            <span>Daily Ayah Target</span>
            <select
              aria-label="Daily Ayah Target"
              value={studentState.goal.dailyAyahTarget}
              onChange={(e) => onUpdateGoalTarget(Number(e.target.value))}
              className="h-[32px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#161412] text-xs font-mono tabular-nums text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
            >
              {[5, 10, 15, 25, 50, 100].map((v) => (
                <option key={v} value={v}>
                  {v} Ayahs / day
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 space-y-3">
          <h3 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
            Personal Study Progress
          </h3>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[#57534E] dark:text-[#B8B0A4]">
              <span className="font-mono tabular-nums">
                {studentState.readAyahKeys.length} / {TOTAL_QURAN_AYAHS} Ayahs explored
              </span>
              <span className="font-mono tabular-nums">{overallQuranPct}%</span>
            </div>
            <div className="h-2 rounded-full bg-[#EBE6DF] dark:bg-[#2E2924] overflow-hidden">
              <div className="h-full bg-[#1C1917] dark:bg-[#F5F2EB]" style={{ width: `${overallQuranPct}%` }} />
            </div>
          </div>
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
            {studentState.bookmarks.length} Bookmarks · {highlightsCount} Highlights · {notesList.length} Notes · {studentState.playlist.length} Queued
          </p>
        </div>
      </div>

      {/* Row 2: Bookmarks & Playlist */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Bookmark className="w-4 h-4 text-[#9A3412]" />
            <h3 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Saved Bookmarks ({studentState.bookmarks.length})
            </h3>
          </div>
          {studentState.bookmarks.length === 0 ? (
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
              Bookmark any Ayah, Hadith, or Arabic Book to access it quickly here.
            </p>
          ) : (
            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {studentState.bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  className="p-2.5 rounded border border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#161412] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] truncate">
                      {bm.title}
                    </p>
                    <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] truncate">
                      {bm.subtitle}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {bm.kind === 'ayah' && bm.surahNumber && (
                      <button
                        type="button"
                        onClick={() => onJumpToAyah(bm.surahNumber!, bm.ayahNumber || 1)}
                        className="h-[28px] px-2 rounded bg-[#9A3412] text-[#FBF9F5] text-[11px] font-medium cursor-pointer"
                      >
                        Open
                      </button>
                    )}
                    {bm.kind === 'book' && bm.url && (
                      <a
                        href={bm.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-[28px] px-2 rounded bg-[#1C1917] text-[#FBF9F5] text-[11px] font-medium inline-flex items-center"
                      >
                        Open
                      </a>
                    )}
                    <button
                      type="button"
                      aria-label={`Remove ${bm.title}`}
                      onClick={() => onRemoveBookmark(bm.id)}
                      className="h-[28px] w-[28px] rounded border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center text-[#57534E] hover:text-[#9A3412] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <ListMusic className="w-4 h-4 text-[#9A3412]" />
            <h3 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Listening Playlist ({studentState.playlist.length})
            </h3>
          </div>
          {studentState.playlist.length === 0 ? (
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
              Use "+ Queue Surah" inside the Quran Reader to build your recitation or study playlist.
            </p>
          ) : (
            <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
              {studentState.playlist.map((pl) => (
                <div
                  key={pl.id}
                  className="p-2.5 rounded border border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#161412] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] truncate">
                      {pl.surahNumber}. {pl.surahName} (Ayah {pl.ayahStart}–{pl.ayahEnd})
                    </p>
                    <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                      {pl.mode === 'qari' ? 'Qari Tilawat' : 'Arabic Reader Voice'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onJumpToAyah(pl.surahNumber, pl.ayahStart, pl.mode)}
                      className="h-[28px] px-2 rounded bg-[#9A3412] text-[#FBF9F5] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      Play
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${pl.surahName}`}
                      onClick={() => onRemovePlaylistItem(pl.id)}
                      className="h-[28px] w-[28px] rounded border border-[#D6CEBE] dark:border-[#3A342E] flex items-center justify-center text-[#57534E] hover:text-[#9A3412] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Personal Verse Notes & Listening History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <StickyNote className="w-4 h-4 text-[#9A3412]" />
            <h3 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Verse Notes ({notesList.length})
            </h3>
          </div>
          {notesList.length === 0 ? (
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
              No verse reflections saved yet. Click "Note" on any Ayah to jot study reminders.
            </p>
          ) : (
            <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
              {notesList.map((n) => (
                <div
                  key={n.key}
                  className="p-2.5 rounded border border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#161412] space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => onJumpToAyah(n.surahNumber, n.ayahNumber)}
                      className="text-xs font-mono font-medium text-[#9A3412] dark:text-[#FDBA74] hover:underline cursor-pointer"
                    >
                      Surah {n.surahNumber}:{n.ayahNumber}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveNote(n.key)}
                      className="text-[11px] text-[#57534E] hover:text-[#9A3412] cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                  <p className="text-xs text-[#1C1917] dark:text-[#F5F2EB] whitespace-pre-wrap">
                    {n.note}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 space-y-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#9A3412]" />
            <h3 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Recent Listening History
            </h3>
          </div>
          {studentState.listeningHistory.length === 0 ? (
            <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
              Your recent Qari recitations and Arabic voice readings will appear here.
            </p>
          ) : (
            <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
              {studentState.listeningHistory.slice(0, 15).map((item) => (
                <div
                  key={item.id}
                  className="p-2.5 rounded border border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#161412] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] truncate">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4] truncate">
                      {item.subtitle} · {new Date(item.listenedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onJumpToAyah(item.surahNumber, item.ayahNumber, item.mode)}
                    className="h-[28px] px-2.5 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] shrink-0 cursor-pointer"
                  >
                    Resume
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Row 4: Offline Downloads & Storage Manager */}
      <div className="rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#9A3412]" />
            <h3 className="font-serif text-base font-semibold text-[#1C1917] dark:text-[#F5F2EB]">
              Offline Quran, Audio & Hadith Downloads
            </h3>
            {storageSummary && (
              <span className="text-xs font-mono tabular-nums text-[#57534E] dark:text-[#B8B0A4]">
                · Total {formatBytesCompact(storageSummary.totalBytes)}
              </span>
            )}
          </div>

          {storageSummary && storageSummary.totalBytes > 0 && (
            <button
              type="button"
              disabled={busyKey === 'clear-all'}
              onClick={async () => {
                setBusyKey('clear-all');
                await clearAllQuranOfflineCache();
                setBusyKey(null);
                onOfflineChanged();
              }}
              className="h-[32px] px-3 rounded border border-[#9A3412]/40 text-xs font-medium text-[#9A3412] dark:text-[#FCA5A5] hover:bg-[#9A3412]/10 cursor-pointer"
            >
              Clear Offline Cache
            </button>
          )}
        </div>

        {!storageSummary || storageSummary.totalBytes === 0 ? (
          <p className="text-xs text-[#57534E] dark:text-[#B8B0A4]">
            No Surahs or Hadith chapters downloaded yet. Use "Save Surah Offline" in the Reader or "Save Book Offline" in Hadith Library to study without internet.
          </p>
        ) : (
          <div className="space-y-2">
            {storageSummary.juzList.map((j) => (
              <div
                key={`juz-${j.juzNumber}`}
                className="p-2.5 rounded border border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#161412] flex items-center justify-between gap-2"
              >
                <div className="text-xs">
                  <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                    Para {j.juzNumber} · {j.nameEnglish}
                  </span>
                  <span className="text-[#57534E] dark:text-[#B8B0A4] ml-2 font-mono tabular-nums">
                    {j.ayahCount} Ayahs · {formatBytesCompact(j.byteSize)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteOfflineJuzBundle(j.juzNumber);
                    onOfflineChanged();
                  }}
                  className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] text-[#57534E] hover:text-[#9A3412] cursor-pointer"
                >
                  Delete
                </button>
              </div>
            ))}

            {storageSummary.surahs.map((s) => (
              <div
                key={s.surahNumber}
                className="p-2.5 rounded border border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#161412] flex items-center justify-between gap-2"
              >
                <div className="text-xs">
                  <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                    Surah {s.surahNumber}. {s.englishName}
                  </span>
                  <span className="text-[#57534E] dark:text-[#B8B0A4] ml-2 font-mono tabular-nums">
                    {s.ayahCount} Ayahs · {formatBytesCompact(s.byteSize)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onJumpToAyah(s.surahNumber, 1)}
                    className="h-[28px] px-2.5 rounded bg-[#9A3412] text-[#FBF9F5] text-[11px] font-medium cursor-pointer"
                  >
                    Read Offline
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteOfflineSurahBundle(s.surahNumber);
                      await deleteOfflineSurahAudio(s.surahNumber);
                      onOfflineChanged();
                    }}
                    className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] text-[#57534E] hover:text-[#9A3412] cursor-pointer"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}

            {storageSummary.audioItemCount > 0 && (
              <p className="text-xs text-[#57534E] dark:text-[#B8B0A4] font-mono tabular-nums">
                Cached Qari Audio Files: {storageSummary.audioItemCount} tracks ({formatBytesCompact(storageSummary.audioBytes)})
              </p>
            )}

            {storageSummary.hadithSections.map((hs) => (
              <div
                key={hs.key}
                className="p-2.5 rounded border border-[#EBE6DF] dark:border-[#2E2924] bg-[#F3EFE6]/70 dark:bg-[#161412] flex items-center justify-between gap-2"
              >
                <div className="text-xs">
                  <span className="font-medium text-[#1C1917] dark:text-[#F5F2EB]">
                    Hadith · {hs.collectionId.toUpperCase()} — {hs.title}
                  </span>
                  <span className="text-[#57534E] dark:text-[#B8B0A4] ml-2 font-mono tabular-nums">
                    {hs.count} narrations · {formatBytesCompact(hs.byteSize)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteOfflineHadithSection(hs.key);
                    onOfflineChanged();
                  }}
                  className="h-[28px] px-2 rounded border border-[#D6CEBE] dark:border-[#3A342E] text-[11px] text-[#57534E] hover:text-[#9A3412] cursor-pointer"
                >
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
