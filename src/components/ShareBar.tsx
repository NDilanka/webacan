'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { downloadFactoryCard, factoryCardPng, saveBlob } from '@/lib/card';
import type { FactoryModel } from '@/lib/types';
import { postText } from './client-model';

interface Props {
  model: FactoryModel;
  link: string;
  onNotice: (message: string) => void;
  /** Returns a problem to show, or null once the comparison has started. */
  onCompare: (domain: string) => string | null;
}

export default function ShareBar({ model, link, onNotice, onCompare }: Props) {
  const [comparing, setComparing] = useState(false);
  const [target, setTarget] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [canShare, setCanShare] = useState(false);

  useEffect(() => {
    setCanShare(typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches);
  }, []);

  const text = postText(model);
  const fileName = `webacan-${model.domain}.png`;

  const exportPng = async () => {
    try {
      await downloadFactoryCard(model, link);
      onNotice('Factory Card saved as PNG.');
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Card export failed.');
    }
  };

  const copyImage = async () => {
    let blob: Blob;
    try {
      blob = await factoryCardPng(model, link);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Could not render the card image.');
      return;
    }
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('unsupported');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      onNotice('Factory Card image copied.');
    } catch {
      saveBlob(blob, fileName);
      onNotice('Image copy is not available in this browser, so the PNG was downloaded instead.');
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      onNotice('Share link copied.');
    } catch {
      onNotice('Copy failed. Select the link and copy it by hand.');
    }
  };

  const shareNative = async () => {
    try {
      const data: ShareData = { title: `WebAcan: ${model.domain}`, text, url: link };
      const blob = await factoryCardPng(model, link).catch(() => null);
      if (blob) {
        const file = new File([blob], fileName, { type: 'image/png' });
        if (navigator.canShare?.({ files: [file] })) data.files = [file];
      }
      await navigator.share(data);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) onNotice('Sharing did not complete.');
    }
  };

  const submitCompare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = onCompare(target);
    setProblem(result);
    if (result === null) setComparing(false);
  };

  return (
    <section className="share" aria-label="Share and compare">
      <button type="button" onClick={() => void exportPng()}>Export PNG</button>
      <button type="button" onClick={() => void copyImage()}>Copy image</button>
      <a className="button-link" href={`https://x.com/intent/post?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
        Post on X
      </a>
      <button type="button" onClick={() => void copyLink()}>Copy share link</button>
      {canShare ? <button type="button" onClick={() => void shareNative()}>Share…</button> : null}
      <button type="button" aria-expanded={comparing} onClick={() => setComparing((open) => !open)}>
        Compare (VS)
      </button>
      <a className="button-link" href="/gallery">Gallery</a>
      {comparing ? (
        <form className="compare" onSubmit={submitCompare}>
          <label htmlFor="vs-domain">Compare with</label>
          <input
            id="vs-domain"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            placeholder="another-site.com"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit">Compare</button>
          {problem ? <span className="warn" role="alert">{problem}</span> : null}
        </form>
      ) : null}
    </section>
  );
}
