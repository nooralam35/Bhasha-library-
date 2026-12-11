const COVER_PALETTES = [
  { bg: '#1F2937', accent: '#D97706', ink: '#F9FAFB', sub: '#D1D5DB', border: '#374151' },
  { bg: '#2C221E', accent: '#9A3412', ink: '#FBF9F5', sub: '#D6CEBE', border: '#4A3933' },
  { bg: '#1E293B', accent: '#2563EB', ink: '#F8FAFC', sub: '#CBD5E1', border: '#334155' },
  { bg: '#14332B', accent: '#B45309', ink: '#F5F7F5', sub: '#C7D3CC', border: '#214D41' },
  { bg: '#312338', accent: '#C2410C', ink: '#FAF8FB', sub: '#D8CEDD', border: '#4A3654' },
  { bg: '#2B2D2F', accent: '#0F766E', ink: '#F7F7F6', sub: '#CFD2D4', border: '#424548' },
];

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, Math.max(3, maxChars - 1)) + '…';
  }
  return lines;
}

export function generateTypographicCoverSvg(
  title: string,
  author: string,
  category: string
): string {
  const palette = COVER_PALETTES[hashString(`${title}:${author}`) % COVER_PALETTES.length];
  const titleLines = wrapLines(title || 'Untitled Volume', 16, 4);
  const authorLine = (author || 'Unknown Author').slice(0, 30);
  const categoryLine = (category || 'Archive Edition').slice(0, 28);

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="36" y="${142 + idx * 34}" font-family="Georgia, 'Times New Roman', serif" font-size="25" font-weight="600" fill="${palette.ink}">${escapeXml(line)}</text>`
    )
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 420" width="300" height="420">
  <rect width="300" height="420" fill="${palette.bg}" />
  <rect x="16" y="16" width="268" height="388" fill="none" stroke="${palette.border}" stroke-width="1.2" />
  <rect x="22" y="22" width="256" height="376" fill="none" stroke="${palette.accent}" stroke-opacity="0.55" stroke-width="0.75" />
  <rect x="36" y="42" width="38" height="3" fill="${palette.accent}" />
  <text x="36" y="68" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" letter-spacing="1.6" fill="${palette.sub}">${escapeXml(categoryLine.toUpperCase())}</text>
  ${titleSvg}
  <line x1="36" y1="330" x2="264" y2="330" stroke="${palette.border}" stroke-width="1" />
  <text x="36" y="358" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="500" fill="${palette.ink}">${escapeXml(authorLine)}</text>
  <text x="36" y="378" font-family="system-ui, -apple-system, sans-serif" font-size="10" letter-spacing="1" fill="${palette.sub}">BHASHABOOK ARCHIVE</text>
</svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Scans inward from all 4 edges (capped at 18% per side) to strip solid white/black
 * scanner borders and small corner archive stamps without clipping artwork.
 */
export async function cropScannerBordersToWebp(sourceCanvas: HTMLCanvasElement): Promise<Blob> {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });

  if (!ctx || width < 40 || height < 40) {
    return canvasToCompressedWebp(sourceCanvas);
  }

  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  const maxCropX = Math.floor(width * 0.18);
  const maxCropY = Math.floor(height * 0.18);

  const getLuma = (x: number, y: number): number => {
    const idx = (y * width + x) * 4;
    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  };

  // Determine whether an edge row/column is uniform white/black margin
  // (allows up to 4.5% outlier pixels so small corner archive stamps are cleanly skipped/cropped)
  const isRowBorder = (y: number): boolean => {
    let whiteCount = 0;
    let blackCount = 0;
    const samples = 48;
    const step = Math.max(1, Math.floor(width / samples));
    let total = 0;

    for (let x = 0; x < width; x += step) {
      const luma = getLuma(x, y);
      if (luma >= 238) whiteCount++;
      else if (luma <= 24) blackCount++;
      total++;
    }
    return whiteCount / total >= 0.94 || blackCount / total >= 0.94;
  };

  const isColBorder = (x: number, yStart: number, yEnd: number): boolean => {
    let whiteCount = 0;
    let blackCount = 0;
    const span = Math.max(1, yEnd - yStart);
    const samples = 48;
    const step = Math.max(1, Math.floor(span / samples));
    let total = 0;

    for (let y = yStart; y < yEnd; y += step) {
      const luma = getLuma(x, y);
      if (luma >= 238) whiteCount++;
      else if (luma <= 24) blackCount++;
      total++;
    }
    return whiteCount / total >= 0.94 || blackCount / total >= 0.94;
  };

  let top = 0;
  while (top < maxCropY && isRowBorder(top)) top++;

  let bottom = height - 1;
  while (height - 1 - bottom < maxCropY && bottom > top + 20 && isRowBorder(bottom)) bottom--;

  let left = 0;
  while (left < maxCropX && isColBorder(left, top, bottom)) left++;

  let right = width - 1;
  while (width - 1 - right < maxCropX && right > left + 20 && isColBorder(right, top, bottom)) right--;

  const cropWidth = Math.max(40, right - left + 1);
  const cropHeight = Math.max(40, bottom - top + 1);

  // Scale down oversized covers to keep IndexedDB crisp and lightweight (max 640px width)
  const targetWidth = Math.min(640, cropWidth);
  const targetHeight = Math.round((cropHeight / cropWidth) * targetWidth);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetWidth;
  outCanvas.height = targetHeight;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return canvasToCompressedWebp(sourceCanvas);

  outCtx.drawImage(sourceCanvas, left, top, cropWidth, cropHeight, 0, 0, targetWidth, targetHeight);
  return canvasToCompressedWebp(outCanvas);
}

function canvasToCompressedWebp(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        canvas.toBlob(
          (pngBlob) => {
            if (pngBlob) resolve(pngBlob);
            else reject(new Error('Failed to encode cover image'));
          },
          'image/png'
        );
      },
      'image/webp',
      0.85
    );
  });
}

export async function imageBlobToCroppedWebp(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid cover image'));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.min(900, img.naturalWidth || 400);
    canvas.height = Math.round(((img.naturalHeight || 560) / (img.naturalWidth || 400)) * canvas.width);
    const ctx = canvas.getContext('2d');
    if (!ctx) return blob;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await cropScannerBordersToWebp(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}
