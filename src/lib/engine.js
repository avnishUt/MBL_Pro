// Server-only module: imported by the /api functions, never by the browser bundle.
import { claudeEnabled, extractWithClaude, fieldWithClaude, MODEL as CLAUDE_MODEL } from './extractClaude.js';
import { extractWithLlm, fieldWithLlm, llmEnabled, llmModel, llmVisionEnabled } from './extractLlm.js';
import { extractLocally } from './extractLocal.js';
import { extractWithGemini, fieldWithGemini, geminiEnabled, geminiModel } from './extractGemini.js';
import { hasDevanagari, singleSpokenNumber } from './spokenNumber.js';
import { normalizeValue } from './validate.js';

const cleanEnv = (v) => String(v || '').trim().replace(/^["']|["']$/g, '');

/**
 * Engine order: Gemini (if GEMINI_API_KEY) → Claude (if ANTHROPIC_API_KEY) →
 * local LLM (if LLM_BASE_URL + LLM_MODEL) → offline keyword parser. Each failure
 * falls through to the next, so a live demo never dead-ends. AI_ENGINE pins the first choice.
 */
const ENGINES = [
  { kind: 'gemini', label: 'Gemini', model: geminiModel, enabled: geminiEnabled, vision: geminiEnabled, run: extractWithGemini, field: fieldWithGemini },
  { kind: 'claude', label: 'Claude', model: () => CLAUDE_MODEL, enabled: claudeEnabled, vision: claudeEnabled, run: extractWithClaude, field: fieldWithClaude },
  { kind: 'llm', label: 'Local AI', model: llmModel, enabled: llmEnabled, vision: llmVisionEnabled, run: extractWithLlm, field: fieldWithLlm },
];

function ordered(filterFn, preferred) {
  const on = ENGINES.filter(filterFn);
  const i = on.findIndex((e) => e.kind === preferred);
  return i > 0 ? [on[i], ...on.filter((_, j) => j !== i)] : on;
}

/** Engines that can read a photo. The offline parser can't, so AI_ENGINE=offline doesn't apply here. */
function visionChain() {
  return ordered((e) => e.vision(), cleanEnv(process.env.AI_ENGINE || 'auto').toLowerCase());
}
export const visionEnabled = () => visionChain().length > 0;

export class NoVisionEngineError extends Error {
  constructor() {
    super('Reading photos needs AI. Set GEMINI_API_KEY, ANTHROPIC_API_KEY or LLM_VISION_MODEL (a local vision model) on the server.');
  }
}

function chain() {
  const preferred = cleanEnv(process.env.AI_ENGINE || 'auto').toLowerCase();
  if (preferred === 'offline') return [];
  return ordered((e) => e.enabled(), preferred);
}

export const OFFLINE_MODEL = 'offline-parser-v1';

/** What the UI shows before any capture. */
export function engineInfo() {
  const first = chain()[0];
  return first ? { kind: first.kind, label: first.label, model: first.model() } : { kind: 'local', label: 'Offline parser' };
}

const failureReason = (err) =>
  err.name === 'TimeoutError'
    ? 'timed out'
    : err.status
      ? `HTTP ${err.status}${err.detail ? `: ${err.detail}` : ''}`
      : err.message === 'fetch failed'
        ? 'not reachable'
        : err.message;

/**
 * @param {{transcript: string, state: object, activeRow: number|null, now: Date}} input
 * @param {{offlineOnly?: boolean}} [opts]
 * @returns {Promise<{raw: {changes: any[], unrecognized: string[]}, engine: string, model: string, notice: string|null, usage: object|null}>}
 */
export async function extract(input, { offlineOnly = false } = {}) {
  const failures = [];
  const engines = input.image ? visionChain() : offlineOnly ? [] : chain();
  if (input.image && engines.length === 0) throw new NoVisionEngineError();
  for (const engine of engines) {
    try {
      const { usage, model, ...raw } = await engine.run(input);
      const notice = failures.length ? `${failures.join('; ')}, so ${engine.label} was used` : null;
      return { raw, engine: engine.kind, model: model ?? engine.model(), notice, usage: usage ?? null };
    } catch (err) {
      console.error(`[voice-fill] ${engine.label} extraction failed:`, err.message);
      failures.push(`${engine.label} unavailable (${failureReason(err)})`);
    }
  }
  if (input.image) throw new Error(`Couldn't read the photo: ${failures.join('; ')}`);
  return {
    raw: extractLocally(input),
    engine: 'local',
    model: OFFLINE_MODEL,
    notice: failures.length ? `${failures.join('; ')}, so the offline parser was used` : null,
    usage: null,
  };
}

/** English speech into a text field needs no AI: tidy it and keep the words. */
function tidySentence(text) {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return '';
  const s = t[0].toUpperCase() + t.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/**
 * The mic beside one field: speech in English, Hindi or Hinglish → that
 * field's value in English. Cheapest path first:
 *   1. no AI — a single spoken number (decimal), or a plain English time/date;
 *   2. the AI chain — readings in AI_ENGINE order (e.g. local LLM → Gemini),
 *      remarks in FIELD_TRANSLATE_ENGINE order (default Gemini first) — each answer
 *      checked with normalizeValue(); an invalid answer falls to the next.
 * @param {{transcript: string, field: object, now: Date, lang?: string}} input
 * @returns {Promise<{value: string|null, engine: string, model: string, notice: string|null}>}
 *   value null: nothing usable was heard for this field.
 */
export async function extractField({ transcript, field, now, lang = 'en-IN' }) {
  if (field.type === 'decimal') {
    const n = singleSpokenNumber(transcript);
    if (n !== null && normalizeValue(field, n, now)) return { value: normalizeValue(field, n, now), engine: 'local', model: OFFLINE_MODEL, notice: null };
  }
  // A remark always goes to the AI: Hindi spoken with the English recogniser
  // comes out as Latin-script Hinglish or near-English words, so "no Devanagari"
  // doesn't mean "English". The AI returns real English unchanged (tidied).
  const english = !hasDevanagari(transcript) && !lang.startsWith('hi');
  if (field.type !== 'text' && english) {
    const v = normalizeValue(field, transcript.replace(/^(at|on)\s+/i, ''), now);
    if (v) return { value: v, engine: 'local', model: OFFLINE_MODEL, notice: null };
  }

  const failures = [];
  // Translating a Hindi remark needs a strong model: a 3B local model changes
  // the meaning (e.g. "looked dirty" → "smelled sour"). So remarks go to
  // FIELD_TRANSLATE_ENGINE first (default Gemini), readings follow AI_ENGINE.
  const preferred = cleanEnv(field.type === 'text' ? process.env.FIELD_TRANSLATE_ENGINE || 'gemini' : process.env.AI_ENGINE || 'auto').toLowerCase();
  const engines = preferred === 'offline' ? [] : ordered((e) => e.enabled(), preferred);
  for (const engine of engines) {
    try {
      const { value, usage, model } = await engine.field({ transcript, field, now });
      if (usage) console.log('[voice-fill] field usage', engine.kind, JSON.stringify(usage));
      if (value === '') {
        // The model heard nothing usable: a stronger model won't invent one.
        return { value: null, engine: engine.kind, model: model ?? engine.model(), notice: failures.length ? `${failures.join('; ')}, so ${engine.label} was used` : null };
      }
      const v = normalizeValue(field, value, now);
      if (!v) throw new Error(`gave "${value}", not a valid ${field.type}`);
      const notice = failures.length ? `${failures.join('; ')}, so ${engine.label} was used` : null;
      return { value: v, engine: engine.kind, model: model ?? engine.model(), notice };
    } catch (err) {
      console.error(`[voice-fill] ${engine.label} field fill failed:`, err.message);
      failures.push(`${engine.label} unavailable (${failureReason(err)})`);
    }
  }
  // No AI could help. A remark is still worth keeping as spoken; a reading is not.
  if (field.type === 'text') {
    return { value: tidySentence(transcript), engine: 'local', model: OFFLINE_MODEL, notice: `${failures.join('; ') || 'No AI configured'}, so it was kept as spoken (not translated)` };
  }
  const err = new Error(`Couldn't get a ${field.type} from "${transcript}"${failures.length ? ` (${failures.join('; ')})` : ''}`);
  err.status = 422;
  throw err;
}
