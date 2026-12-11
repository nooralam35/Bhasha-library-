import {
  inferSpeechLangCode,
  prepareTextForTts,
  splitSpeechChunks,
} from './audiobookEngine';

export async function downloadChapterAudioMp3(
  sentences: string[],
  langCode: string,
  fileTitle: string,
  onProgress?: (percent: number) => void
): Promise<void> {
  const joinedHint = sentences.slice(0, 6).join(' ');
  const resolvedLang = inferSpeechLangCode(joinedHint, langCode);
  const preparedSentences = sentences
    .map((s) => prepareTextForTts(s, resolvedLang))
    .filter(Boolean);

  const chunks: string[] = [];
  let buf = '';
  for (const s of preparedSentences) {
    const parts = splitSpeechChunks(s, 165, resolvedLang);
    for (const part of parts) {
      if (buf && buf.length + 1 + part.length > 165) {
        chunks.push(buf);
        buf = part;
      } else {
        buf = buf ? `${buf} ${part}` : part;
      }
    }
  }
  if (buf) chunks.push(buf);

  const bounded = chunks.slice(0, 60);
  if (bounded.length === 0) {
    throw new Error('No text available to export as audio.');
  }

  const buffers: ArrayBuffer[] = [];
  let isWavExport = false;

  for (let i = 0; i < bounded.length; i++) {
    const chunkTl = inferSpeechLangCode(bounded[i], resolvedLang);
    const res = await fetch(
      `/api/tts?tl=${encodeURIComponent(chunkTl)}&category=teacher&tone=teacher&q=${encodeURIComponent(bounded[i])}`
    );
    if (!res.ok) {
      throw new Error(`Audio synthesis unavailable (${res.status}).`);
    }
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (i === 0 && ctype.includes('wav')) {
      isWavExport = true;
    }
    const audioData = await res.arrayBuffer();
    if (audioData.byteLength < 64) {
      throw new Error('Received empty audio segment from speech server.');
    }
    buffers.push(audioData);
    onProgress?.(Math.round(((i + 1) / bounded.length) * 100));
  }

  let outBlob: Blob;
  let ext = 'mp3';
  if (isWavExport && buffers[0].byteLength > 44) {
    // Strip 44-byte RIFF WAV headers after chunk 0 and update RIFF & data sizes
    const pcmParts: ArrayBuffer[] = [buffers[0].slice(44)];
    for (let i = 1; i < buffers.length; i++) {
      if (buffers[i].byteLength > 44) {
        pcmParts.push(buffers[i].slice(44));
      }
    }
    const totalPcmBytes = pcmParts.reduce((sum, p) => sum + p.byteLength, 0);
    const header = buffers[0].slice(0, 44);
    const view = new DataView(header);
    view.setUint32(4, 36 + totalPcmBytes, true);
    view.setUint32(40, totalPcmBytes, true);
    outBlob = new Blob([header, ...pcmParts], { type: 'audio/wav' });
    ext = 'wav';
  } else {
    outBlob = new Blob(buffers, { type: 'audio/mpeg' });
  }

  const url = URL.createObjectURL(outBlob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = (fileTitle || 'bhashabook-audio')
    .replace(/[^a-z0-9]+/gi, '-')
    .toLowerCase()
    .slice(0, 48);
  a.download = `${safeName}-${resolvedLang}.${ext}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
