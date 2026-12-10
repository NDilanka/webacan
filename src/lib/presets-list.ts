/** Preset factories in display order. The first one is the default. Baked by scripts/build-presets.ts. */
export const PRESET_ORDER = [
  'posthog.com',
  'linear.app',
  'g2.com',
  'stripe.com',
  'anthropic.com',
  'vercel.com',
  'context.dev',
  'github.com',
] as const;

export const PRESET_DOMAINS = PRESET_ORDER;

export type PresetDomain = (typeof PRESET_ORDER)[number];
