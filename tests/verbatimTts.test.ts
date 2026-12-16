import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildVerbatimTtsStyleInstruction,
  prepareTextForTts,
  splitProsodySegments,
  STRICT_VERBATIM_TTS_RULE,
  TEACHER_VOICE_STYLE_INSTRUCTION,
} from '../src/services/speechProsody';

test('Verbatim TTS instructions forbid interpretation or hallucination and enforce visible Hindi articulation', () => {
  assert.match(STRICT_VERBATIM_TTS_RULE, /strictly verbatim/i);
  assert.match(STRICT_VERBATIM_TTS_RULE, /Do NOT interpret/i);
  assert.match(STRICT_VERBATIM_TTS_RULE, /hallucinations/i);
  assert.match(STRICT_VERBATIM_TTS_RULE, /visible words/i);
  assert.match(STRICT_VERBATIM_TTS_RULE, /punctuation marks/i);

  assert.match(TEACHER_VOICE_STYLE_INSTRUCTION, /strictly verbatim/i);
  assert.match(TEACHER_VOICE_STYLE_INSTRUCTION, /hallucinations/i);

  const hindiStyle = buildVerbatimTtsStyleInstruction('Calm narrator tone.', 'hi');
  assert.match(hindiStyle, /strictly verbatim/i);
  assert.match(hindiStyle, /Hindi Devanagari/i);
  assert.match(hindiStyle, /Do NOT interpret/i);

  const customWrapped = buildVerbatimTtsStyleInstruction('', 'hi-IN', 'Soft clear tone.');
  assert.match(customWrapped, /STRICT VERBATIM READING/);
  assert.match(customWrapped, /Soft clear tone\./);
  assert.match(customWrapped, /Hindi Devanagari/);
});

test('prepareTextForTts and splitProsodySegments preserve Hindi visible words, numeric tokens, and punctuation marks verbatim', () => {
  const input = 'अध्याय 1: लागत 3.5 प्रतिशत, यानी 1,250 रुपये (समय 10:30 बजे) निर्धारित की गई है। क्या यह स्पष्ट है?';
  const prepared = prepareTextForTts(input, 'hi');

  assert.ok(prepared.includes('3.5'), `Expected decimal 3.5 intact, got: ${prepared}`);
  assert.ok(prepared.includes('1,250'), `Expected 1,250 intact, got: ${prepared}`);
  assert.ok(prepared.includes('10:30'), `Expected 10:30 intact, got: ${prepared}`);
  assert.ok(prepared.includes('अध्याय 1:'));
  assert.ok(prepared.includes('है।'));
  assert.ok(prepared.includes('है?'));

  const segs = splitProsodySegments(input, 165, 'hi', { finePunctuation: true });
  const joined = segs.map((s) => s.text).join(' ');
  assert.ok(joined.includes('3.5'));
  assert.ok(joined.includes('1,250'));
  assert.ok(joined.includes('10:30'));
  assert.ok(joined.includes('निर्धारित की गई है।'));
  assert.ok(joined.includes('क्या यह स्पष्ट है?'));
});

test('Server TTS route uses Interactions API, strict verbatim Hindi directives, and verbatim-v2 cache busting', () => {
  const serverSource = fs.readFileSync(path.join(process.cwd(), 'server.ts'), 'utf8');
  const engineSource = fs.readFileSync(
    path.join(process.cwd(), 'src/services/audiobookEngine.ts'),
    'utf8'
  );

  assert.match(serverSource, /ttsAi\.interactions\.create/);
  assert.match(serverSource, /model:\s*['"]gemini-3\.8-flash-lite-tts['"]/);
  assert.match(serverSource, /buildVerbatimTtsStyleInstruction/);
  assert.match(serverSource, /`verbatim-v2::\$\{tl\}/);
  assert.doesNotMatch(serverSource, /explains every concept/i);
  assert.doesNotMatch(serverSource, /Explain this point/i);
  assert.match(engineSource, /`verbatim-v2::\$\{effectiveTl\}/);
});
