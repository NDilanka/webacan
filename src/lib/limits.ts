import type { Store } from './store';

export const RATE_WINDOW_S = 60 * 60;
export const RATE_MAX_LIVE_BUILDS = 8;
export const CREDIT_CAP = Number(process.env.WEBACAN_CREDIT_CAP) || 25_000;
export const CREDIT_RESERVE = Number(process.env.WEBACAN_CREDIT_RESERVE) || 20_000;

/** Returns a user-facing reason live builds are paused, or null. Reads the shared store, so it holds across instances. */
export async function liveBudgetProblem(store: Store): Promise<string | null> {
  if (process.env.WEBACAN_LIVE_ENABLED === 'false') {
    return 'Live builds are paused. Pick a pre-baked preset to explore.';
  }
  const [spent, balance] = await Promise.all([store.getSpend(), store.getBalance()]);
  if (spent >= CREDIT_CAP) {
    return 'The launch credit budget is used up. The presets still work.';
  }
  if (balance !== null && balance < CREDIT_RESERVE) {
    return 'The Context.dev credit balance is below its reserve. The presets still work.';
  }
  return null;
}

export async function recordLiveSpend(
  store: Store,
  creditsConsumed: number,
  creditsRemaining: number | null
): Promise<void> {
  if (creditsConsumed > 0) await store.addSpend(creditsConsumed);
  if (creditsRemaining !== null) await store.setBalance(creditsRemaining);
}
