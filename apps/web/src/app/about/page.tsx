import React from 'react';
import Link from 'next/link';
import { Video, ShieldCheck, Cloud, Code2, Sparkles, ArrowRight, Zap } from 'lucide-react';
import type { Metadata } from 'next';
import { APP_CONFIG } from '@/config/app';

export const metadata: Metadata = {
  title: 'About PulseCut AI — Browser-Based Video to Shorts Architecture',
  description:
    'Learn how PulseCut AI splits 15s–90s videos and renders MP4 clips with FFmpeg.wasm in your browser. Zero backend, zero database, zero API keys.',
  alternates: { canonical: `${APP_CONFIG.url}/about` },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'About PulseCut AI — Browser-Based Video to Shorts Architecture',
    description:
      '100% browser-based video clipping with FFmpeg.wasm, local file upload, and IndexedDB timelines.',
    url: `${APP_CONFIG.url}/about`,
    siteName: 'PulseCut AI',
    type: 'website',
    images: [{ url: 'https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png', width: 1200, height: 630, alt: 'PulseCut AI browser video clipping studio' }],
  },
  twitter: {
    card: 'summary_large_image',
    images: ['https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png'],
    title: 'About PulseCut AI — Browser-Based Video to Shorts Architecture',
    description: 'FFmpeg.wasm browser rendering, local video upload, and in-browser clip rendering.',
  },
};

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-16 sm:py-24 space-y-12">
      <div className="space-y-4 text-center sm:text-left">
        <span className="text-xs font-semibold uppercase tracking-wider text-brand-400">
          Engineering Overview
        </span>
        <h1 className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight">
          Browser-Based Video Editing for Short-Form Creators
        </h1>
        <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
          PulseCut AI runs the full clip workflow in your browser — FFmpeg.wasm rendering, local video upload, timestamp timelines stored in IndexedDB, and smart reframing — with zero backend, zero database, and zero API keys.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
          <Cloud className="h-6 w-6 text-brand-400" />
          <h2 className="text-base font-bold text-white">FFmpeg.wasm In The Browser</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            All rendering runs on your device in a Web Worker using FFmpeg.wasm. Clips are encoded from the video file you upload from your PC. No video is sent to an app server and there is no temporary storage to clean up.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
          <ShieldCheck className="h-6 w-6 text-emerald-400" />
          <h2 className="text-base font-bold text-white">Private by Design</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Your video file never leaves your browser. Timestamp timelines stay in your browser&apos;s IndexedDB.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
          <Zap className="h-6 w-6 text-amber-400" />
          <h2 className="text-base font-bold text-white">Live Render Progress</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Watch each clip move through loading, downloading, and encoding in real time, with instant cancel support. The render buttons need a local video file first.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 space-y-3">
          <Code2 className="h-6 w-6 text-brand-400" />
          <h2 className="text-base font-bold text-white">Platform-Optimized Output</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Output Shorts are calibrated with safe zones and aspect ratios (9:16, 1:1, 4:5, 16:9) for YouTube Shorts, TikTok, Instagram Reels, and X.
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/40 p-8 text-center space-y-4">
        <h2 className="text-xl font-bold text-white">Ready to create Shorts in your browser?</h2>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Pick a video file from your PC. No account, no backend, no API keys.
        </p>
        <Link
          href="/studio"
          className="inline-flex items-center gap-2 rounded-xl bg-brand-500 hover:bg-brand-600 px-6 py-3 text-xs font-bold text-white transition-all shadow-lg shadow-brand-500/20"
        >
          <Sparkles className="h-4 w-4" />
          <span>Launch PulseCut AI Studio</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
