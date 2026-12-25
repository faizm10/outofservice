/** Models are reached through Vercel AI Gateway. Without credentials every AI step uses its deterministic fallback. */
export const REASONING_MODEL = process.env.CITYPULSE_MODEL ?? "anthropic/claude-sonnet-5.6";
export const FAST_MODEL = process.env.CITYPULSE_FAST_MODEL ?? "anthropic/claude-haiku-5.5";
export const llmEnabled = () => process.env.CITYPULSE_LLM !== "off" && !!(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL);
