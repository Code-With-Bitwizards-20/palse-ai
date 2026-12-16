import type { Metadata } from 'next';
import { APP_CONFIG } from '@/config/app';

export const metadata: Metadata = {
  title: 'PulseCut AI Studio — Multi-Duration Video Clipper & Caption Editor',
  description:
    'Upload videos or preview YouTube timestamps. Generate 15s, 30s, 60s, and 90s clips in 9:16, 1:1, 4:5, or 16:9 with draggable captions and remote cloud FFmpeg rendering.',
  alternates: {
    canonical: `${APP_CONFIG.url}/studio`,
  },
  openGraph: {
    title: 'PulseCut AI Studio — Multi-Duration Video Clipper & Caption Editor',
    description:
      'Generate 15s, 30s, 60s, and 90s short clips with draggable captions, phone-frame preview, and remote cloud rendering.',
    url: `${APP_CONFIG.url}/studio`,
    siteName: 'PulseCut AI',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'PulseCut AI Studio — Multi-Duration Video Clipper & Caption Editor',
    description:
      'Generate 15s–90s vertical and widescreen clips with remote FFmpeg cloud rendering and custom draggable captions.',
  },
};

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
