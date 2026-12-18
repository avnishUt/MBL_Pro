import { extractField } from '../src/lib/engine.js';
import { findField } from '../src/lib/form.js';
import { FIELD_PROMPT_VERSION } from '../src/lib/prompt.js';
import { authorized, rateLimited } from './_shared.js';

const MAX_TRANSCRIPT = 1500;

/**
 * POST { transcript, blockKey, fieldKey, lang, clientNow }
 * → { value, engine, model, promptVersion, notice, latencyMs }
 *
 * The mic beside one field: whatever language was spoken, the value comes
 * back in English, already checked against the field's type
 * (normalizeValue). value null = nothing usable was heard.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  if (!authorized(req)) return res.status(401).json({ message: 'Access code required' });

  const { transcript = '', blockKey, fieldKey, lang = 'en-IN', clientNow } = req.body ?? {};
  if (typeof transcript !== 'string' || !transcript.trim()) return res.status(400).json({ message: 'Empty transcript' });
  if (transcript.length > MAX_TRANSCRIPT) return res.status(400).json({ message: `Keep it under ${MAX_TRANSCRIPT} characters` });
  const field = findField(blockKey, fieldKey);
  if (!field) return res.status(400).json({ message: 'Unknown field' });
  if (rateLimited(req)) return res.status(429).json({ message: 'Too many captures in the last minute. Wait a moment and try again.' });

  const now = clientNow ? new Date(clientNow) : new Date();
  const started = Date.now();
  try {
    const result = await extractField({ transcript: transcript.trim(), field, now, lang: String(lang) });
    res.status(200).json({ ...result, promptVersion: result.engine === 'local' ? '—' : FIELD_PROMPT_VERSION, latencyMs: Date.now() - started });
  } catch (err) {
    res.status(err.status === 422 ? 422 : 502).json({ message: err.message });
  }
}
