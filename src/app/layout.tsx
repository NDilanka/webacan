import type { Metadata, Viewport } from 'next';
import { Doto, Rethink_Sans } from 'next/font/google';
import './globals.css';
import { SITE_URL } from '@/lib/og-card';

const rethink = Rethink_Sans({ subsets: ['latin'], variable: '--font-rethink', display: 'swap' });
const doto = Doto({ subsets: ['latin'], variable: '--font-doto', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'WebAcan — Live Agent Factory Map of Public Websites',
  description:
    'Point WebAcan at a public website and watch a live agent factory map built from real Context.dev responses: URLs mapped, pages turned into Markdown, brand colors extracted.',
  openGraph: {
    title: 'WebAcan — Live Agent Factory Map of Public Websites',
    description: 'A live agent factory map of public websites, powered by Context.dev.',
    type: 'website',
  },
};

export const viewport: Viewport = {
  themeColor: '#FFFFFF',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${rethink.variable} ${doto.variable}`}>
      <body>{children}</body>
    </html>
  );
}
