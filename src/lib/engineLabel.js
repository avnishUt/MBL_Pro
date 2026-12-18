// Browser-safe display names for the engine that produced a proposal.
const NAMES = { claude: 'Claude', llm: 'Local AI', gemini: 'Gemini' };

export function engineLabel(kind, model) {
  return NAMES[kind] ? `${NAMES[kind]} · ${model}` : 'Offline parser';
}

export const ENGINE_TITLES = {
  claude: 'Claude maps the transcript onto this form',
  llm: 'A free, self-hosted model (Ollama / Docker Model Runner) maps the transcript onto this form. Nothing leaves your servers.',
  gemini: 'Google Gemini maps the transcript onto this form',
  local: 'No AI configured: a keyword parser stands in for the AI',
};
