import React, { useEffect } from 'react';
import { Keyboard, Volume2, BookOpen, Compass, X } from 'lucide-react';

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ShortcutRow {
  keys: string[];
  description: string;
}

const PLAYBACK_SHORTCUTS: ShortcutRow[] = [
  { keys: ['Space', 'or', 'K'], description: 'Play / Pause continuous audiobook & resume saved spot' },
  { keys: ['J', 'or', 'Alt', '←'], description: 'Previous sentence' },
  { keys: ['L', 'or', 'Alt', '→'], description: 'Next sentence' },
  { keys: ['Shift', '← / →'], description: 'Previous / Next page or chapter' },
  { keys: [',', '/', '.'], description: 'Decrease / Increase reading speed (or Shift + ↑ / ↓)' },
  { keys: ['R'], description: 'Reset narration speed to 1.0x Normal' },
  { keys: ['M'], description: 'Mute / Unmute voice volume' },
  { keys: ['S'], description: 'Stop audiobook completely' },
];

const READER_SHORTCUTS: ShortcutRow[] = [
  { keys: ['← / PageUp'], description: 'Previous PDF page or chapter' },
  { keys: ['→ / PageDown'], description: 'Next PDF page or chapter' },
  { keys: ['Home / End'], description: 'Jump to first / last page or chapter' },
  { keys: ['D'], description: 'Toggle Dual-Pane side-by-side reader' },
  { keys: ['T'], description: 'Switch Original / Translated reading view' },
  { keys: ['B'], description: 'Bookmark or unmark current page & sentence' },
  { keys: ['+ / - / 0'], description: 'Zoom PDF in / out / reset to 115%' },
  { keys: ['[ / ]'], description: 'Decrease / Increase reader font size' },
];

const NAVIGATION_SHORTCUTS: ShortcutRow[] = [
  { keys: ['Ctrl / ⌘', 'K'], description: 'Open Quick Feature & Book Switcher' },
  { keys: ['?'], description: 'Open or close this Keyboard Shortcuts guide' },
  { keys: ['Shift', 'T'], description: 'Toggle Warm Paper Light / Deep Focus Dark theme' },
  { keys: ['Alt', '1 – 6'], description: 'Switch tabs: Home, World, Reader, Library, Quran, Store' },
  { keys: ['Esc'], description: 'Close active dialog or menu' },
];

function ShortcutGroup({
  title,
  icon,
  rows,
}: {
  title: string;
  icon: React.ReactNode;
  rows: ShortcutRow[];
}) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#9A3412] dark:text-[#EA580C]">
        {icon}
        <span>{title}</span>
      </h3>
      <div className="divide-y divide-[#E5DEC9] dark:divide-[#2E2924] rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/55 dark:bg-[#201D1A]/70">
        {rows.map((row) => (
          <div
            key={row.description}
            className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
          >
            <span className="text-[#1C1917] dark:text-[#F5F2EB]">{row.description}</span>
            <div className="flex items-center gap-1 shrink-0">
              {row.keys.map((token, idx) =>
                token === 'or' || token === '/' ? (
                  <span
                    key={`${token}-${idx}`}
                    className="text-[10px] text-[#78716C] dark:text-[#A8A095] px-0.5"
                  >
                    {token}
                  </span>
                ) : (
                  <kbd
                    key={`${token}-${idx}`}
                    className="px-1.5 py-0.5 rounded border border-[#D6CEBE] dark:border-[#443D36] bg-[#FBF9F5] dark:bg-[#161412] font-mono text-[11px] font-medium text-[#1C1917] dark:text-[#F5F2EB] shadow-2xs"
                  >
                    {token}
                  </kbd>
                )
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  open,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts guide"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-2xl border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#1B1815] shadow-2xl overflow-hidden text-[#1C1917] dark:text-[#F5F2EB]">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#D6CEBE] dark:border-[#3A342E]">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg border border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6] dark:bg-[#201D1A] flex items-center justify-center">
              <Keyboard className="w-4 h-4 text-[#9A3412] dark:text-[#EA580C]" />
            </span>
            <div>
              <h2 className="font-serif text-base font-semibold leading-tight">
                Keyboard Shortcuts &amp; Continuous Controls
              </h2>
              <p className="text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
                Works anywhere outside text inputs; lock-screen media keys also stay active when screen turns off.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="min-w-[34px] min-h-[34px] rounded-lg hover:bg-[#EBE6DF] dark:hover:bg-[#2A2622] inline-flex items-center justify-center text-[#57534E] dark:text-[#B8B0A4] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-4 sm:p-5 space-y-4">
          <ShortcutGroup
            title="Audiobook & Playback"
            icon={<Volume2 className="w-3.5 h-3.5" />}
            rows={PLAYBACK_SHORTCUTS}
          />
          <ShortcutGroup
            title="Reader Navigation & View"
            icon={<BookOpen className="w-3.5 h-3.5" />}
            rows={READER_SHORTCUTS}
          />
          <ShortcutGroup
            title="Workspace & Tools"
            icon={<Compass className="w-3.5 h-3.5" />}
            rows={NAVIGATION_SHORTCUTS}
          />
        </div>

        <div className="px-4 sm:px-5 py-2.5 border-t border-[#D6CEBE] dark:border-[#3A342E] bg-[#F3EFE6]/70 dark:bg-[#161412] flex items-center justify-between text-[11px] text-[#57534E] dark:text-[#B8B0A4]">
          <span>Press ? anytime to toggle this guide</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded border border-[#D6CEBE] dark:border-[#3A342E] bg-[#FBF9F5] dark:bg-[#201D1A] text-xs font-medium text-[#1C1917] dark:text-[#F5F2EB] cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
