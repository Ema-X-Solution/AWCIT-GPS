import type { Metadata } from 'next';
import { Cairo, Noto_Sans_SC, Noto_Sans_Devanagari } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';
import { ar } from '@/lib/i18n/locales/ar';

const cairo = Cairo({ subsets: ['arabic', 'latin'], variable: '--font-cairo' });
// Cairo has no Chinese or Devanagari glyphs; these load only for their language (see globals.css).
const notoSc = Noto_Sans_SC({ weight: ['400', '700'], preload: false, variable: '--font-noto-sc' });
const notoHi = Noto_Sans_Devanagari({ subsets: ['devanagari'], preload: false, variable: '--font-noto-hi' });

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
    <html lang="ar" dir="rtl" suppressHydrationWarning className={`${cairo.variable} ${notoSc.variable} ${notoHi.variable}`}>
      <head>
        {/* The saved choice, or the system preference on a first visit, applied before first paint. */}
        <script dangerouslySetInnerHTML={{ __html:
          "try{var s=localStorage.getItem('awcit.theme');var d=s==='dark'||(s!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';document.documentElement.style.colorScheme=d?'dark':'light';}catch(e){}" }} />
      </head>
      <body className="font-sans antialiased"><Providers>{children}</Providers></body>
    </html>
  );
}
