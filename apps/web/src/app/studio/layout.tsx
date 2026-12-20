import type { Metadata } from 'next';
import { APP_CONFIG } from '@/config/app';

export const metadata: Metadata = {
  title: 'PulseCut AI Studio — Multi-Duration Video Clipper & Caption Editor',
  description:
    'Upload videos or preview YouTube timestamps. Generate 15s, 30s, 60s, and 90s clips in 9:16, 1:1, 4:5, or 16:9 with draggable captions and in-browser FFmpeg rendering.',
  alternates: {
    canonical: `${APP_CONFIG.url}/studio`,
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'PulseCut AI Studio — Multi-Duration Video Clipper & Caption Editor',
    description:
      'Generate 15s, 30s, 60s, and 90s short clips with draggable captions, phone-frame preview, and in-browser rendering.',
    url: `${APP_CONFIG.url}/studio`,
    siteName: 'PulseCut AI',
    type: 'website',
    images: [{ url: 'https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png', width: 1200, height: 630, alt: 'PulseCut AI browser video clipping studio' }],
  },
  twitter: {
    card: 'summary_large_image',
    images: ['https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png'],
    title: 'PulseCut AI Studio — Multi-Duration Video Clipper & Caption Editor',
    description:
      'Generate 15s–90s vertical and widescreen clips with in-browser FFmpeg rendering and custom draggable captions.',
  },
};

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
