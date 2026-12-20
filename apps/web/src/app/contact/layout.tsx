import type { Metadata } from 'next';
import { APP_CONFIG } from '@/config/app';

export const metadata: Metadata = {
  title: 'Contact Developer — Code With Bitwizards | PulseCut AI',
  description:
    'Contact Code With Bitwizards for support or custom video clipping pipelines on PulseCut AI.',
  alternates: { canonical: `${APP_CONFIG.url}/contact` },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'Contact PulseCut AI — Code With Bitwizards',
    description: 'Get in touch with the developer of PulseCut AI.',
    url: `${APP_CONFIG.url}/contact`,
    siteName: 'PulseCut AI',
    type: 'website',
    images: [{ url: 'https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png', width: 1200, height: 630, alt: 'PulseCut AI browser video clipping studio' }],
  },
};

export default function ContactLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
