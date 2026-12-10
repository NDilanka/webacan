import type { Metadata, Viewport } from 'next';
import { Doto, Rethink_Sans } from 'next/font/google';
import './globals.css';

const rethink = Rethink_Sans({ subsets: ['latin'], variable: '--font-rethink', display: 'swap' });
const doto = Doto({ subsets: ['latin'], variable: '--font-doto', display: 'swap' });

export const metadata: Metadata = {
  title: 'WebAcan · Factorio Map of the Live Internet',
  description:
    'Point WebAcan at any website and watch a Factorio-style factory built from real Context.dev responses: URLs mapped, pages turned into Markdown, brand colors extracted.',
  openGraph: {
    title: 'WebAcan · Factorio Map of the Live Internet',
    description: 'A playable factory map of any live website, powered by Context.dev.',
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
