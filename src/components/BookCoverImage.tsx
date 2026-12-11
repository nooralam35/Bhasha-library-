import React, { useEffect, useMemo, useState } from 'react';
import { generateTypographicCoverSvg } from '../services/coverCropper';

interface BookCoverImageProps {
  title: string;
  author: string;
  category?: string;
  coverUrl?: string;
  iaIdentifier?: string;
  extraCandidateUrls?: string[];
  alt: string;
  className?: string;
}

function normalizeDirectCoverUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'covers.openlibrary.org' && !u.searchParams.has('default')) {
      u.searchParams.set('default', 'false');
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

export const BookCoverImage: React.FC<BookCoverImageProps> = ({
  title,
  author,
  category = 'Public Domain',
  coverUrl,
  iaIdentifier,
  extraCandidateUrls,
  alt,
  className = 'w-full h-full object-cover',
}) => {
  const fallbackCover = useMemo(
    () => generateTypographicCoverSvg(title, author, category),
    [title, author, category]
  );

  const candidates = useMemo(() => {
    const list: string[] = [];
    const seen = new Set<string>();
    const add = (u?: string | null) => {
      if (!u || seen.has(u)) return;
      seen.add(u);
      list.push(u);
    };

    const trimmedCover = (coverUrl || '').trim();
    const safeIa = iaIdentifier && /^[a-zA-Z0-9._-]+$/.test(iaIdentifier) ? iaIdentifier : '';

    // 1. Same-origin smart cover endpoint (disk-cached, rejects 1x1/blank placeholders, cascades Archive page-0 & OL fallbacks)
    if (
      (trimmedCover && !trimmedCover.startsWith('data:') && !trimmedCover.startsWith('/api/')) ||
      safeIa
    ) {
      const params = new URLSearchParams();
      if (trimmedCover && !trimmedCover.startsWith('data:') && !trimmedCover.startsWith('/api/')) {
        params.set('url', trimmedCover);
      }
      if (safeIa) {
        params.set('ia', safeIa);
      }
      add(`/api/book-cover?${params.toString()}`);
    } else if (trimmedCover.startsWith('/api/')) {
      add(trimmedCover);
    }

    // 2. Extra verified candidates (e.g., initial page scan image from Quick View)
    if (extraCandidateUrls) {
      for (const extra of extraCandidateUrls) {
        add(extra);
      }
    }

    // 3. Direct remote fallbacks in case proxy endpoint fails transiently
    if (trimmedCover && !trimmedCover.startsWith('data:') && !trimmedCover.startsWith('/api/')) {
      add(normalizeDirectCoverUrl(trimmedCover));
    }
    if (safeIa) {
      add(`https://archive.org/services/img/${encodeURIComponent(safeIa)}`);
      add(`https://archive.org/download/${encodeURIComponent(safeIa)}/page/n0_w400.jpg`);
    }

    // 4. Final deterministic typographic cover fallback
    add(fallbackCover);
    return list;
  }, [coverUrl, iaIdentifier, extraCandidateUrls, fallbackCover]);

  const candidatesKey = candidates.join('||');
  const [candidateIdx, setCandidateIdx] = useState(0);

  useEffect(() => {
    setCandidateIdx(0);
  }, [candidatesKey]);

  const activeSrc = candidates[candidateIdx] || fallbackCover;
  const isFallback = activeSrc === fallbackCover;

  const advanceCandidate = () => {
    setCandidateIdx((prev) => {
      const next = prev + 1;
      return next < candidates.length ? next : candidates.length - 1;
    });
  };

  return (
    <img
      src={activeSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => {
        if (!isFallback) advanceCandidate();
      }}
      onLoad={(e) => {
        if (!isFallback && (e.currentTarget.naturalWidth < 12 || e.currentTarget.naturalHeight < 12)) {
          advanceCandidate();
        }
      }}
      className={className}
    />
  );
};
