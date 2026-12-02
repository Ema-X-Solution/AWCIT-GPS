import type { Metadata } from 'next';
import { Cairo } from 'next/font/google';
import './globals.css';

const cairo = Cairo({ subsets: ['arabic', 'latin'], variable: '--font-cairo' });

const title = 'AWCIT GPS | تتبع العربيات والأساطيل لحظة بلحظة';
const description =
  'تتبع لحظي لأسطولك على خريطة حية: السرعة والإشعال والبطارية، رحلات وتقارير يومية، وتنبيهات تجاوز السرعة والدخول والخروج من المناطق. من AWCIT على awcit.tech.';

export const metadata: Metadata = {
  metadataBase: new URL('https://awcit.tech'),
  title,
  description,
  openGraph: { title, description, siteName: 'AWCIT GPS', locale: 'ar_EG', type: 'website' },
  twitter: { card: 'summary_large_image', title, description },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={cairo.variable}>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
