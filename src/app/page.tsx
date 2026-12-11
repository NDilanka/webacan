import type { Metadata } from 'next';
import FactoryApp from '@/components/FactoryApp';
import { normalizeDomain, validatePublicDomain } from '@/lib/domain';
import { OG_HEIGHT, OG_WIDTH } from '@/lib/og-card';

const DEFAULT_TITLE = 'WebAcan · Live agent factory map of public websites';
const DEFAULT_DESCRIPTION =
  'Point WebAcan at any public website and see its agent factory: URLs mapped, pages turned into Markdown, and an AX grade. Powered by Context.dev.';

type PageProps = { searchParams: Promise<{ domain?: string | string[] }> };

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const { domain: raw } = await searchParams;
  const value = Array.isArray(raw) ? raw[0] : raw;
  const domain = normalizeDomain(value ?? '');
  const named = domain !== '' && validatePublicDomain(domain) === null;
  const title = named ? `${domain} · WebAcan agent factory map` : DEFAULT_TITLE;
  const description = named
    ? `The agent factory map of ${domain}: URLs mapped, pages turned into Markdown, and an AX grade. API credits provided by Context.dev.`
    : DEFAULT_DESCRIPTION;
  const image = {
    url: `/api/og?domain=${encodeURIComponent(named ? domain : '')}`,
    width: OG_WIDTH,
    height: OG_HEIGHT,
    alt: named ? `WebAcan factory map of ${domain}` : 'WebAcan: build an agent factory map of a public website',
  };
  return {
    title,
    description,
    openGraph: { title, description, type: 'website', images: [image] },
    twitter: { card: 'summary_large_image', title, description, images: [image.url] },
  };
}

export default function Page() {
  return <FactoryApp />;
}
