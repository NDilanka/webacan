/** The six domains baked by scripts/build-presets.ts. */
export const PRESET_DOMAINS = [
  'stripe.com',
  'linear.app',
  'anthropic.com',
  'vercel.com',
  'context.dev',
  'github.com',
] as const;

export type PresetDomain = (typeof PRESET_DOMAINS)[number];
