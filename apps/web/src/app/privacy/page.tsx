import React from 'react';
import { ShieldCheck, Cloud, Lock, CheckCircle2, Trash2 } from 'lucide-react';
import type { Metadata } from 'next';
import { APP_CONFIG } from '@/config/app';

export const metadata: Metadata = {
  title: 'Privacy Policy & Data Handling — PulseCut AI Browser Processing',
  description:
    'How PulseCut AI handles your videos: everything runs in your browser with FFmpeg.wasm, timestamps stay in IndexedDB, no app backend or database, and full creator ownership.',
  alternates: { canonical: `${APP_CONFIG.url}/privacy` },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'Privacy Policy & Data Handling — PulseCut AI Browser Processing',
    description: 'Browser-only processing, local IndexedDB timestamps, and no app backend or video storage.',
    url: `${APP_CONFIG.url}/privacy`,
    siteName: 'PulseCut AI',
    type: 'website',
    images: [{ url: 'https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png', width: 1200, height: 630, alt: 'PulseCut AI browser video clipping studio' }],
  },
  twitter: {
    card: 'summary_large_image',
    images: ['https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png'],
    title: 'Privacy Policy — PulseCut AI',
    description: 'How PulseCut AI handles temporary video processing files and user ownership.',
  },
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-16 sm:py-24 space-y-10 text-slate-300 leading-relaxed">
      <div className="space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full bg-brand-500/10 border border-brand-500/20 px-3.5 py-1 text-xs font-semibold text-brand-400">
          <ShieldCheck className="h-4 w-4" />
          Browser Processing Privacy Policy
        </div>
        <h1 className="text-3xl sm:text-5xl font-black text-white tracking-tight">
          Privacy Policy &amp; Data Handling
        </h1>
        <p className="text-sm text-slate-400">Last Reviewed: {new Date().getFullYear()}</p>
      </div>

      <div className="rounded-2xl border border-brand-500/30 bg-brand-950/20 p-6 space-y-3">
        <h2 className="text-lg font-bold text-white flex items-center gap-2">
          <Cloud className="h-5 w-5 text-brand-400" />
          How Your Video Is Processed
        </h2>
        <p className="text-sm text-brand-200/90">
          PulseCut AI processes your video in your browser with FFmpeg.wasm. Your file is not uploaded to an app server. Timestamp markers are stored only in your browser&apos;s IndexedDB.
        </p>
      </div>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Lock className="h-5 w-5 text-brand-400" />
          1. Browser Processing
        </h2>
        <p className="text-sm">
          PulseCut AI is 100% client-side. There is no app backend, no database, and no API key. All rendering — clipping, reframing, caption burn-in, and encoding — runs in your browser with FFmpeg.wasm:
        </p>
        <ul className="space-y-2 text-sm text-slate-300 pl-4 border-l-2 border-slate-800">
          <li>• Local video files stay on your device and are never uploaded.</li>
          <li>• Timestamp markers are saved in your browser&apos;s IndexedDB only.</li>
          <li>• Video downloads go from your browser directly to your device.</li>
          <li>• We do not receive, sell, or share your video data.</li>
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Trash2 className="h-5 w-5 text-brand-400" />
          2. Data Retention &amp; Deletion
        </h2>
        <p className="text-sm">
          We do not store your media at all:
        </p>
        <ul className="space-y-2 text-sm text-slate-300 pl-4 border-l-2 border-slate-800">
          <li>• No video files are uploaded to or stored by an app server.</li>
          <li>• Rendered clips exist only in browser memory until you close or reload the page.</li>
          <li>• You can delete timestamp markers in the Studio or clear them with your browser&apos;s site data.</li>
          <li>• No user accounts exist, and we do not store personal profiles.</li>
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <CheckCircle2 className="h-5 w-5 text-brand-400" />
          3. No Data Selling or Sharing
        </h2>
        <p className="text-sm">
          We do not sell, rent, or share your video content or any derived data with advertisers, data brokers, or other third parties. Your video content is used only in your own browser to render the clips you requested.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-white">4. User Copyright &amp; Ownership</h2>
        <p className="text-sm">
          You retain 100% exclusive copyright and commercial ownership of all source videos and output Shorts created using this tool. We do not claim any licensing rights over your creations.
        </p>
      </section>
    </div>
  );
}
