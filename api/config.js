import { engineInfo, visionEnabled } from '../src/lib/engine.js';

export default function handler(req, res) {
  res.status(200).json({
    engine: engineInfo(),
    // Whether the server can read photos (needs a vision-capable AI engine).
    vision: visionEnabled(),
    passwordRequired: Boolean(process.env.DEMO_PASSWORD),
  });
}
