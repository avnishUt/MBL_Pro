// Server-only module: imported by the /api functions, never by the browser bundle.
import { buildFieldMessages, buildMessages, chatJson, finishOutput } from './extractLlm.js';
import { FIELD_SCHEMA, parseModelJson } from './prompt.js';

/**
 * Google Gemini via its OpenAI-compatible endpoint, so it reuses the local
 * engine's prompt, JSON schema and image format. Enabled by GEMINI_API_KEY;
 * engine.js runs it after the local model, as the fallback for both spoken
 * transcripts and photos.
 */
function cfg() {
  const env = process.env;
  return {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiKey: env.GEMINI_API_KEY || '',
    model: env.GEMINI_MODEL || 'gemini-3.5-flash',
    timeoutMs: Number(env.GEMINI_TIMEOUT_MS || 60_000),
    // Flash models think by default, and thinking tokens count against max_tokens.
    reasoningEffort: env.GEMINI_REASONING_EFFORT || 'low',
    maxTokens: 8192,
    seed: false,
  };
}

export const geminiEnabled = () => Boolean(cfg().apiKey);
export const geminiModel = () => cfg().model;

/** @returns {Promise<{changes: any[], unrecognized: string[], usage: object|null}>} */
export async function extractWithGemini(input) {
  if (!geminiEnabled()) throw new Error('GEMINI_API_KEY not set');
  const { text, usage } = await chatJson(cfg(), buildMessages(input));
  return { ...finishOutput(text, input.transcript), usage };
}

/** One field's value from speech (see FIELD_SYSTEM in prompt.js). */
export async function fieldWithGemini(input) {
  if (!geminiEnabled()) throw new Error('GEMINI_API_KEY not set');
  const { text, usage } = await chatJson({ ...cfg(), schema: FIELD_SCHEMA }, buildFieldMessages(input));
  return { value: String(parseModelJson(text).value ?? '').trim(), usage };
}
