import { NextResponse } from 'next/server';
import presetFile from '@/data/presets.json';
import { STORE_DOWN_MESSAGE } from '@/lib/gateway';
import { jsonError } from '@/lib/http';
import { PRESET_ORDER } from '@/lib/presets-list';
import { toGalleryEntry } from '@/lib/public';
import { getStore } from '@/lib/store';
import type { GalleryEntry, PresetFile } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const GALLERY_LIMIT = 20;
const presets = presetFile as PresetFile;

/** Entries written before the per-site flags existed read as not flagged. */
function withFlags(entry: GalleryEntry): GalleryEntry {
  return {
    ...entry,
    speaksMarkdown: entry.speaksMarkdown === true,
    hasLlmsTxt: entry.hasLlmsTxt === true,
    blocksRawCurl: entry.blocksRawCurl === true,
  };
}

const PRESET_GALLERY: GalleryEntry[] = PRESET_ORDER.flatMap((domain) => {
  const model = presets.models[domain];
  return model ? [toGalleryEntry(model)] : [];
});

/** The shipped presets in display order, then live builds that are not already listed. */
function mergeGallery(live: GalleryEntry[]): GalleryEntry[] {
  const listed = new Set(PRESET_GALLERY.map((entry) => entry.domain));
  return [...PRESET_GALLERY, ...live.map(withFlags).filter((entry) => !listed.has(entry.domain))];
}

export async function GET() {
  try {
    const store = getStore();
    const items = mergeGallery(await store.listGallery(GALLERY_LIMIT));
    return NextResponse.json(
      { items, backend: store.backend },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
    );
  } catch (error) {
    console.error('webacan gallery unavailable', error instanceof Error ? error.name : 'unknown');
    return jsonError(STORE_DOWN_MESSAGE, 503);
  }
}
