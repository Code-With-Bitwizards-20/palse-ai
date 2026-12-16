import type { Metadata } from 'next';
import { APP_CONFIG } from '@/config/app';

export const metadata: Metadata = {
  title: 'Contact Developer — Code With Bitwizards | PulseCut AI',
  description:
    'Contact Code With Bitwizards for support, self-hosted cloud worker deployment questions, or custom video clipping pipelines on PulseCut AI.',
  alternates: { canonical: `${APP_CONFIG.url}/contact` },
  openGraph: {
    title: 'Contact PulseCut AI — Code With Bitwizards',
    description: 'Get in touch with the developer of PulseCut AI.',
    url: `${APP_CONFIG.url}/contact`,
    siteName: 'PulseCut AI',
    type: 'website',
  },
};

export default function ContactLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
