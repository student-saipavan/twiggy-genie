import type { Metadata } from 'next';
import localFont from 'next/font/local';
import type { ReactNode } from 'react';
import './globals.css';

const displayFont = localFont({ src: './fonts/bricolage-grotesque.woff2', weight: '600 800', display: 'swap', variable: '--font-display' });
const bodyFont = localFont({ src: './fonts/dm-sans.woff2', weight: '400 700', display: 'swap', variable: '--font-body' });

export const metadata: Metadata = {
  title: 'Twiggy Genie',
  description: 'Food ordering with Twiggy Genie',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className={`${displayFont.variable} ${bodyFont.variable}`}>{children}</body>
    </html>
  );
}
