import type { Metadata } from 'next';
import './globals.css';
import { Providers } from './providers';
import { ar } from '@/lib/i18n/locales/ar';

// The fonts are vendored under public/fonts and declared in fonts.css: the build no longer fetches
// them from Google, so it works with no network at all. Cairo has no Chinese or Devanagari glyphs,
// so those two families are only used for their own language (see globals.css).

// Server-rendered tags are Arabic (the default); the browser title follows the chosen language.
const { title, description } = ar.meta;

export const metadata: Metadata = {
  metadataBase: new URL('https://awcit.tech'),
  title,
  description,
  openGraph: { title, description, siteName: 'AWCIT GPS', locale: 'ar_EG', type: 'website' },
  twitter: { card: 'summary_large_image', title, description },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        {/* Light only, applied before first paint. A stored choice from before this change is dropped
            here rather than read, so a stale value cannot bring dark back. */}
        <script dangerouslySetInnerHTML={{ __html:
          "try{localStorage.removeItem('awcit.theme');}catch(e){}document.documentElement.dataset.theme='light';document.documentElement.style.colorScheme='light';" }} />
      </head>
      <body className="font-sans antialiased"><Providers>{children}</Providers></body>
    </html>
  );
}
