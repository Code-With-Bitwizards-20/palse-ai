import React from 'react';
import Link from 'next/link';
import { Maximize2, Sparkles, ShieldCheck, ArrowRight, Eye, Smartphone } from 'lucide-react';
import type { Metadata } from 'next';
import { APP_CONFIG } from '@/config/app';

export const metadata: Metadata = {
  title: 'Smart Reframe — 9:16, 1:1, 4:5 & 16:9 Video Framing | PulseCut AI',
  description:
    'Convert widescreen 16:9 videos into 9:16 vertical, 1:1 square, or 4:5 portrait clips in your browser with FFmpeg.wasm, gameplay HUD framing, and blurred backgrounds.',
  alternates: { canonical: `${APP_CONFIG.url}/smart-reframe` },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'Smart Reframe — 9:16, 1:1, 4:5 & 16:9 Video Framing | PulseCut AI',
    description: 'In-browser FFmpeg.wasm aspect-ratio cropping, blurred letterbox backgrounds, and GTA/gaming HUD framing.',
    url: `${APP_CONFIG.url}/smart-reframe`,
    siteName: 'PulseCut AI',
    type: 'website',
    images: [{ url: 'https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png', width: 1200, height: 630, alt: 'PulseCut AI browser video clipping studio' }],
  },
  twitter: {
    card: 'summary_large_image',
    images: ['https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png'],
    title: 'Smart Reframe — PulseCut AI',
    description: 'Convert widescreen videos into vertical 9:16 and 4:5 clips in your browser with FFmpeg.wasm.',
  },
};

export default function SmartReframePage() {
  const modes = [
    {
      title: 'AI Smart Pan',
      desc: 'Smoothed framing coordinates that transition cleanly across widescreen scenes in the browser.',
    },
    {
      title: 'Face / Speaker Focus',
      desc: 'Configurable horizontal and vertical focal centers tailored to podcasts, talking-head videos, and interviews.',
    },
    {
      title: 'Fit + Blur Background',
      desc: 'Preserves the full 16:9 source frame centered inside a 9:16 canvas with an FFmpeg box-blurred background fill.',
    },
    {
      title: 'Multi-Aspect Outputs',
      desc: 'Render to 9:16 Shorts/Reels, 1:1 Square feeds, 4:5 Portrait, or 16:9 widescreen directly in your browser with FFmpeg.wasm.',
    },
    {
      title: 'Gameplay Focus',
      desc: 'Calibrated focal offsets for HUD elements, radar zones, and weapon crosshairs in GTA and gaming footage.',
    },
    {
      title: 'Manual Pan Control',
      desc: 'Adjust horizontal focal anchor from 10% left to 90% right inside the Studio preview.',
    },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 py-16 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto space-y-16">
      <div className="text-center space-y-4 max-w-3xl mx-auto">
        <div className="inline-flex items-center gap-1.5 rounded-full bg-brand-500/10 border border-brand-500/20 px-3.5 py-1 text-xs font-semibold text-brand-300">
          <Maximize2 className="h-3.5 w-3.5" />
          <span>Horizontal to Vertical 9:16 Intelligence</span>
        </div>
        <h1 className="text-4xl sm:text-6xl font-black text-white tracking-tight">
          Never Settle for Simple{' '}
          <span className="bg-gradient-to-r from-brand-400 via-accent-cyan to-brand-500 bg-clip-text text-transparent">
            Center Crop
          </span>
        </h1>
        <p className="text-sm sm:text-base text-slate-300">
          PulseCut AI reframes widescreen footage in your browser with FFmpeg.wasm into crisp 9:16, 1:1, 4:5, and 16:9 outputs.
        </p>
        <div className="pt-2">
          <Link
            href="/studio"
            className="inline-flex items-center gap-2 rounded-xl bg-brand-500 hover:bg-brand-600 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-brand-500/25 transition-all"
          >
            <Sparkles className="h-4 w-4" />
            <span>Reframe Video in Studio</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {modes.map((m, i) => (
          <div
            key={i}
            className="p-6 rounded-2xl border border-slate-800 bg-slate-900/60 space-y-3 hover:border-brand-500/40 transition-colors"
          >
            <div className="h-10 w-10 rounded-xl bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400">
              <Smartphone className="h-5 w-5" />
            </div>
            <h2 className="text-lg font-bold text-white">{m.title}</h2>
            <p className="text-xs text-slate-400 leading-relaxed">{m.desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
