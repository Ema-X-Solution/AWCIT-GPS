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
  // A site-ownership verification tag, read by a crawler from the served HTML head. It belongs in the
  // root layout's metadata so it renders on every route, not on whichever page happened to have it.
  other: { 'strix-verification': 'strix-verify-35250e3abbafe5f34e34e1757dc1dbc7' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        {/* The saved choice, or the system preference on a first visit, applied before first paint. */}
        <script dangerouslySetInnerHTML={{ __html:
          "try{var s=localStorage.getItem('awcit.theme');var d=s==='dark'||(s!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';document.documentElement.style.colorScheme=d?'dark':'light';}catch(e){}" }} />
      </head>
      <body className="font-sans antialiased"><Providers>{children}</Providers></body>
    </html>
  );
}
