import type { FactoryModel, GalleryEntry } from './types';

export type StoreBackend = 'upstash' | 'memory';

/** Shared state: spend, balance, cached models, rate windows and the live gallery. */
export interface Store {
  readonly backend: StoreBackend;
  getSpend(): Promise<number>;
  addSpend(credits: number): Promise<number>;
  getBalance(): Promise<number | null>;
  setBalance(remaining: number): Promise<void>;
  getCachedModel(domain: string): Promise<FactoryModel | null>;
  setCachedModel(domain: string, model: FactoryModel): Promise<void>;
  /** Counts one event in a fixed window. Returns false once the window's limit is passed. */
  takeRateSlot(subject: string, limit: number, windowSeconds: number): Promise<boolean>;
  addGalleryEntry(entry: GalleryEntry): Promise<void>;
  listGallery(limit: number): Promise<GalleryEntry[]>;
}

export const CACHE_TTL_SECONDS = 24 * 60 * 60;
export const GALLERY_KEEP = 40;

const KEY_PREFIX = 'webacan:';

/** In-process fallback. State lives per server instance and resets on restart. */
export function createMemoryStore(clock: () => number = Date.now): Store {
  let spend = 0;
  let balance: number | null = null;
  let gallery: GalleryEntry[] = [];
  const models = new Map<string, { model: FactoryModel; expiresAt: number }>();
  const windows = new Map<string, { bucket: number; count: number }>();
  return {
    backend: 'memory',
    async getSpend() {
      return spend;
    },
    async addSpend(credits) {
      spend += credits;
      return spend;
    },
    async getBalance() {
      return balance;
    },
    async setBalance(remaining) {
      balance = remaining;
    },
    async getCachedModel(domain) {
      const hit = models.get(domain);
      if (!hit) return null;
      if (hit.expiresAt <= clock()) {
        models.delete(domain);
        return null;
      }
      return hit.model;
    },
    async setCachedModel(domain, model) {
      models.set(domain, { model, expiresAt: clock() + CACHE_TTL_SECONDS * 1000 });
    },
    async takeRateSlot(subject, limit, windowSeconds) {
      const bucket = Math.floor(clock() / 1000 / windowSeconds);
      const current = windows.get(subject);
      const count = current?.bucket === bucket ? current.count + 1 : 1;
      windows.set(subject, { bucket, count });
      return count <= limit;
    },
    async addGalleryEntry(entry) {
      gallery = [entry, ...gallery].slice(0, GALLERY_KEEP);
    },
    async listGallery(limit) {
      return gallery.slice(0, limit);
    },
  };
}

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** Upstash Redis over its REST API. Every call is one POST of a JSON command array. */
export function createUpstashStore(config: { url: string; token: string; fetcher?: Fetcher }): Store {
  const base = config.url.replace(/\/+$/, '');
  const fetcher: Fetcher = config.fetcher ?? ((input, init) => fetch(input, init));
  const key = (name: string) => `${KEY_PREFIX}${name}`;

  async function command(args: Array<string | number>): Promise<unknown> {
    const res = await fetcher(base, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(5_000),
    });
    const json = (await res.json().catch(() => null)) as { result?: unknown; error?: string } | null;
    if (!res.ok || !json || json.error !== undefined) {
      throw new Error(`Upstash command ${String(args[0])} failed with HTTP ${res.status}.`);
    }
    return json.result ?? null;
  }

  return {
    backend: 'upstash',
    async getSpend() {
      return Number((await command(['GET', key('spend')])) ?? 0);
    },
    async addSpend(credits) {
      return Number(await command(['INCRBY', key('spend'), credits]));
    },
    async getBalance() {
      const value = await command(['GET', key('balance')]);
      return value === null ? null : Number(value);
    },
    async setBalance(remaining) {
      await command(['SET', key('balance'), remaining]);
    },
    async getCachedModel(domain) {
      const raw = await command(['GET', key(`model:${domain}`)]);
      return typeof raw === 'string' ? (JSON.parse(raw) as FactoryModel) : null;
    },
    async setCachedModel(domain, model) {
      await command(['SET', key(`model:${domain}`), JSON.stringify(model), 'EX', CACHE_TTL_SECONDS]);
    },
    async takeRateSlot(subject, limit, windowSeconds) {
      const bucket = Math.floor(Date.now() / 1000 / windowSeconds);
      const redisKey = key(`rl:${subject}:${bucket}`);
      const count = Number(await command(['INCR', redisKey]));
      if (count === 1) await command(['EXPIRE', redisKey, windowSeconds * 2]);
      return count <= limit;
    },
    async addGalleryEntry(entry) {
      await command(['LPUSH', key('gallery'), JSON.stringify(entry)]);
      await command(['LTRIM', key('gallery'), 0, GALLERY_KEEP - 1]);
    },
    async listGallery(limit) {
      const rows = await command(['LRANGE', key('gallery'), 0, limit - 1]);
      return Array.isArray(rows) ? rows.map((row) => JSON.parse(String(row)) as GalleryEntry) : [];
    },
  };
}

let shared: Store | null = null;

/** Upstash when both REST variables are set, otherwise the in-process fallback. */
export function getStore(): Store {
  if (shared) return shared;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  shared = url && token ? createUpstashStore({ url, token }) : createMemoryStore();
  return shared;
}
