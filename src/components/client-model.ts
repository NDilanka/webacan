import presetFile from '@/data/presets.json';
import { contentShare } from '@/lib/scene';
import type { FactoryModel, PresetFile, StreamEvent } from '@/lib/types';
import { share } from './FactoryPanels';

const presets = presetFile as PresetFile;

/** The recorded snapshot for a preset domain, or null when the domain is not a preset. */
export function presetModel(domain: string): FactoryModel | null {
  return Object.prototype.hasOwnProperty.call(presets.models, domain) ? presets.models[domain] ?? null : null;
}

/** Reads the server's reason for a failed response. Only called after res.ok is false. */
async function failureMessage(res: Response): Promise<string> {
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('application/json')) {
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body.error === 'string' && body.error) return body.error;
    } catch {
      // Fall through to the generic message below.
    }
  }
  return `The server answered HTTP ${res.status} without a readable reason. Try again, or pick a preset.`;
}

/** A finished live model from the non-streamed route. */
export async function fetchLiveModel(domain: string, signal?: AbortSignal): Promise<FactoryModel> {
  const res = await fetch(`/api/factory?domain=${encodeURIComponent(domain)}`, { cache: 'no-store', signal });
  if (!res.ok) throw new Error(await failureMessage(res));
  try {
    return (await res.json()) as FactoryModel;
  } catch {
    throw new Error('The server sent a reply that is not a factory model. Try again.');
  }
}

function parseFrame(frame: string): StreamEvent | null {
  const data: string[] = [];
  for (const line of frame.split('\n')) {
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
  }
  if (data.length === 0) return null;
  try {
    const parsed = JSON.parse(data.join('\n')) as StreamEvent;
    return parsed && typeof parsed.type === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Streams a live build. Each SSE frame is handed to onEvent as it arrives.
 * Resolves after a complete or error event; rejects if the connection fails or ends early.
 */
export async function streamBuild(
  domain: string,
  signal: AbortSignal,
  onEvent: (event: StreamEvent) => void,
): Promise<void> {
  const res = await fetch(`/api/factory/stream?domain=${encodeURIComponent(domain)}`, {
    cache: 'no-store',
    headers: { Accept: 'text/event-stream' },
    signal,
  });
  if (!res.ok) throw new Error(await failureMessage(res));
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('text/event-stream') || !res.body) {
    throw new Error(`Expected a live stream but the server sent ${type || 'no content type'}. Try again, or pick a preset.`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  const handle = (frame: string) => {
    const event = parseFrame(frame);
    if (!event) return;
    if (event.type === 'complete' || event.type === 'error') finished = true;
    onEvent(event);
  };

  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r\n/g, '\n');
    let cut = buffer.indexOf('\n\n');
    while (cut >= 0) {
      handle(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 2);
      cut = buffer.indexOf('\n\n');
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) handle(buffer);
  if (!finished) throw new Error('The live build stopped before it finished. Try again.');
}

/**
 * The text for the main X post. It carries no link (the link belongs in the self-reply) and names
 * the credit provider, as the brand rules require on every shared artifact.
 */
export function postText(model: FactoryModel): string {
  const t = model.totals;
  const home = model.pages.find((p) => p.kind === 'home') ?? model.pages[0];
  const ratio = home ? contentShare(home) : null;
  const pages = t.pagesOk === t.pagesTotal ? `${t.pagesOk} pages` : `${t.pagesOk} of ${t.pagesTotal} pages`;
  const homeLine = ratio === null ? '' : ` The home page's Markdown is ${share(ratio)} of its HTML size.`;
  return `I pointed WebAcan at ${model.domain}. Context.dev mapped ${t.urlsDiscovered.toLocaleString('en-US')} URLs and read ${pages}.${homeLine} AX grade ${model.ax.grade} (${model.ax.score}/100). API credits provided by Context.dev.`;
}
