export const STRICT_JSON_ONLY_INSTRUCTION =
  'Output strictly in valid JSON format only. Do not include any preamble, markdown formatting like code blocks, or conversational text. The response must contain only the JSON payload.';

/**
 * Strips any accidental markdown code fences, preambles, or conversational suffix
 * around a JSON object/array payload and parses strictly into typed data.
 */
export function extractJsonPayloadText(rawText: string, expectedType?: 'array' | 'object'): string {
  let clean = (rawText || '').trim();
  if (!clean) return '';

  // Remove markdown fenced block wrapper if present anywhere
  const fencedMatch = clean.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch && fencedMatch[1]) {
    clean = fencedMatch[1].trim();
  }

  if (expectedType === 'array') {
    const start = clean.indexOf('[');
    const end = clean.lastIndexOf(']');
    if (start !== -1 && end > start) {
      return clean.slice(start, end + 1).trim();
    }
  } else if (expectedType === 'object') {
    const start = clean.indexOf('{');
    const end = clean.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return clean.slice(start, end + 1).trim();
    }
  }

  const firstObj = clean.indexOf('{');
  const firstArr = clean.indexOf('[');
  if (firstArr !== -1 && (firstObj === -1 || firstArr < firstObj)) {
    const lastArr = clean.lastIndexOf(']');
    if (lastArr > firstArr) return clean.slice(firstArr, lastArr + 1).trim();
  }
  if (firstObj !== -1) {
    const lastObj = clean.lastIndexOf('}');
    if (lastObj > firstObj) return clean.slice(firstObj, lastObj + 1).trim();
  }

  return clean;
}

export function parseStrictJsonObject<T extends Record<string, unknown>>(rawText: string): T {
  const direct = (rawText || '').trim();
  if (direct.startsWith('{') && direct.endsWith('}')) {
    try {
      const parsed = JSON.parse(direct);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as T;
      }
    } catch {
      // fall through to extraction recovery
    }
  }

  const extracted = extractJsonPayloadText(direct, 'object');
  const recovered = JSON.parse(extracted);
  if (!recovered || typeof recovered !== 'object' || Array.isArray(recovered)) {
    throw new Error('Model did not return a valid JSON object payload.');
  }
  return recovered as T;
}

export function parseStrictJsonBlocks(rawText: string): unknown[] {
  const direct = (rawText || '').trim();
  if (!direct) return [];

  const tryParse = (candidate: string): unknown[] | null => {
    const parsed = JSON.parse(candidate);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { blocks?: unknown[] }).blocks)) {
      return (parsed as { blocks: unknown[] }).blocks;
    }
    return null;
  };

  if (!direct.startsWith('```')) {
    try {
      const res = tryParse(direct);
      if (res !== null) return res;
    } catch {
      // recover from fenced/conversational noise below
    }
  }

  const arrCandidate = extractJsonPayloadText(direct, 'array');
  if (arrCandidate.startsWith('[')) {
    try {
      const res = tryParse(arrCandidate);
      if (res !== null) return res;
    } catch {
      // try object wrapper
    }
  }

  const objCandidate = extractJsonPayloadText(direct, 'object');
  if (objCandidate.startsWith('{')) {
    const res = tryParse(objCandidate);
    if (res !== null) return res;
  }

  throw new Error('Malformed JSON payload returned by AI model.');
}
