import { NoVisionEngineError, extract } from '../src/lib/engine.js';
import { PROMPT_VERSION } from '../src/lib/prompt.js';
import { validateChanges } from '../src/lib/validate.js';
import { authorized, rateLimited } from './_shared.js';

const MAX_TRANSCRIPT = 1500;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
// Base64 characters. The page downsizes photos to ~1600px JPEG first (well under this),
// and it keeps the body below Vercel's 4.5 MB request limit.
const MAX_IMAGE_B64 = 4_000_000;

/**
 * POST { transcript, image?: { mediaType, data(base64) }, blocks, activeRow, clientNow }
 * With an image, `transcript` is an optional note and the AI reads the photo.
 * → { engine, model, promptVersion, notice, changes, unrecognized, latencyMs }
 *
 * The AI (Claude, or a free local model via LLM_BASE_URL) proposes; validateChanges() checks every proposal against the form
 * (keys, rows, types, spec limits) before the executive sees it.
 */
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ message: 'Method not allowed' });
  if (!authorized(req)) return res.status(401).json({ message: 'Access code required' });

  const { transcript = '', image = null, blocks, activeRow = null, clientNow } = req.body ?? {};
  if (typeof transcript !== 'string') return res.status(400).json({ message: 'Bad transcript' });
  if (image) {
    if (!IMAGE_TYPES.has(image.mediaType) || typeof image.data !== 'string' || !image.data) {
      return res.status(400).json({ message: 'Photo must be a JPEG, PNG or WebP image' });
    }
    if (image.data.length > MAX_IMAGE_B64) return res.status(400).json({ message: 'Photo is too large' });
  } else if (!transcript.trim()) {
    return res.status(400).json({ message: 'Empty transcript' });
  }
  if (transcript.length > MAX_TRANSCRIPT) {
    return res.status(400).json({ message: `Keep each capture under ${MAX_TRANSCRIPT} characters` });
  }
  if (!blocks || typeof blocks !== 'object') return res.status(400).json({ message: 'Missing record state' });
  if (rateLimited(req)) {
    return res.status(429).json({ message: 'Too many captures in the last minute. Wait a moment and try again.' });
  }

  const now = clientNow ? new Date(clientNow) : new Date();
  const state = { blocks };
  const started = Date.now();
  let result;
  try {
    result = await extract({ transcript, image, state, activeRow, now });
  } catch (err) {
    // Only the photo path throws: there is no offline fallback for reading images.
    if (err instanceof NoVisionEngineError) return res.status(400).json({ message: err.message });
    return res.status(502).json({ message: err.message });
  }
  const { raw, engine, model, notice, usage } = result;
  if (usage) console.log('[voice-fill] usage', JSON.stringify(usage));

  res.status(200).json({
    engine,
    model,
    promptVersion: engine === 'local' ? '—' : PROMPT_VERSION,
    notice,
    // AI output is also checked against the transcript (the offline parser
    // quotes its own normalized text, so it skips that check).
    // Photos have no transcript to check quotes against.
    changes: validateChanges(raw.changes, state, { activeRow, now, transcript: engine === 'local' || image ? null : transcript }),
    unrecognized: raw.unrecognized,
    latencyMs: Date.now() - started,
  });
}
