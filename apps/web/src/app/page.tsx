import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { CalculatorSection } from '@/components/CalculatorSection';
import { PLATFORM_PRESETS } from '@shorts/platform-presets';
import {
  Sparkles,
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
  Eye,
  Lock,
  Zap,
} from 'lucide-react';

export const metadata: Metadata = {
  title: 'PulseCut AI — Browser-Based Video to Shorts Studio',
  description:
    '100% browser-based video clipping studio. Upload a local video from your PC and turn it into platform-ready Shorts with FFmpeg.wasm, zero backend, and zero API keys.',
  alternates: {
    canonical: 'https://palse-ai-by-code-with-bitwizards.vercel.app',
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'PulseCut AI — Browser-Based Video to Shorts Studio',
    description:
      '100% browser-based video clipping studio. Upload a local video from your PC and turn it into platform-ready Shorts with FFmpeg.wasm, zero backend, and zero API keys.',
    url: 'https://palse-ai-by-code-with-bitwizards.vercel.app',
    siteName: 'PulseCut AI',
    type: 'website',
    images: [{ url: 'https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png', width: 1200, height: 630, alt: 'PulseCut AI browser video clipping studio' }],
  },
  twitter: {
    card: 'summary_large_image',
    images: ['https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png'],
    title: 'PulseCut AI — Browser-Based Video to Shorts Studio',
    description:
      '100% browser-based video clipping studio. Upload a local video from your PC and turn it into platform-ready Shorts with FFmpeg.wasm, zero backend, and zero API keys.',
  },
};

export default function HomePage() {
  return (
    <div className="space-y-24 pb-20">
      {/* 1. HERO SECTION */}
      <section className="relative pt-16 sm:pt-24 lg:pt-32 overflow-hidden">
        {/* Ambient atmospheric gradients */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[650px] h-[350px] bg-brand-500/20 blur-[130px] -z-10 rounded-full pointer-events-none" />
        <div className="absolute top-1/3 left-1/4 w-[380px] h-[250px] bg-accent-cyan/15 blur-[110px] -z-10 rounded-full pointer-events-none" />

        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 text-center space-y-8">
          {/* Badges */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/30 bg-brand-500/10 px-4 py-1 text-xs font-semibold text-brand-300 backdrop-blur-md">
              <Zap className="h-4 w-4 text-brand-400" />
              <span>⚡ 100% Browser Processing</span>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 px-4 py-1 text-xs font-semibold text-blue-300 backdrop-blur-md">
              <Lock className="h-3.5 w-3.5 text-blue-400" />
              <span>No account required</span>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-4 py-1 text-xs font-semibold text-emerald-300 backdrop-blur-md">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>🔒 Your video never leaves your device</span>
            </div>
          </div>

          {/* Main Title & Subtitle */}
          <h1 className="text-4xl font-black tracking-tight text-white sm:text-6xl lg:text-7xl max-w-4xl mx-auto leading-[1.12]">
            Turn Long Videos Into{' '}
            <span className="bg-gradient-to-r from-brand-400 via-indigo-300 to-accent-cyan bg-clip-text text-transparent">
              Powerful Shorts — In Your Browser.
            </span>
          </h1>

          <p className="mx-auto max-w-2xl text-base sm:text-lg text-slate-200 leading-relaxed font-normal">
            Upload a local video from your PC. Generate 15s, 30s, 60s, and 90s clips in 9:16, 1:1, 4:5, or 16:9. All rendering runs in your browser with FFmpeg.wasm: zero backend, zero database, zero API keys.
          </p>

          {/* Primary Action Buttons */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4 pt-2">
            <Link
              href="/studio"
              className="w-full sm:w-auto flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-brand-500 to-brand-600 px-8 py-4 text-sm font-bold text-white shadow-xl shadow-brand-500/30 hover:from-brand-600 hover:to-brand-700 transition-all active:scale-95"
            >
              <Sparkles className="h-4 w-4" />
              <span>Create Shorts</span>
              <ArrowRight className="h-4 w-4" />
            </Link>

            <a
              href="#how-it-works"
              className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-7 py-4 text-sm font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition-all backdrop-blur-sm"
            >
              <Eye className="h-4 w-4 text-slate-300" />
              <span>See How It Works</span>
            </a>
          </div>

          {/* Trust Indicators */}
          <div className="pt-4 flex items-center justify-center gap-6 text-xs text-slate-300">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              FFmpeg.wasm In Your Browser
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              No Video Upload To A Server
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              Instant Free Access
            </span>
          </div>
        </div>
      </section>

      {/* 2. DURATION CALCULATOR DEMO SECTION — lazy loaded client component */}
      <CalculatorSection />

      {/* 3. HOW IT WORKS SECTION — below-fold, use content-visibility for paint skip */}
      <section id="how-it-works" className="cv-auto mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="text-center space-y-3">
          <span className="text-xs font-bold uppercase tracking-wider text-brand-400">Browser Pipeline</span>
          <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight">
            How Browser Video Clipping Works
          </h2>
          <p className="text-slate-300 max-w-2xl mx-auto text-sm sm:text-base">
            Your video stays on your device. FFmpeg.wasm renders each clip in the browser, and your finished Shorts are ready to download.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 space-y-3">
            <div className="h-10 w-10 rounded-xl bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400 font-bold">
              1
            </div>
            <h3 className="text-lg font-bold text-white">Pick A Video Source</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Choose a video file from your PC. The file stays in your browser and never leaves your device.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 space-y-3">
            <div className="h-10 w-10 rounded-xl bg-accent-cyan/10 border border-accent-cyan/20 flex items-center justify-center text-accent-cyan font-bold">
              2
            </div>
            <h3 className="text-lg font-bold text-white">Multi-Aspect Reframing</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Reframe horizontal video into 9:16, 1:1, 4:5, or 16:9 with focal pan control, Gaming HUD framing, or Fit+Blur backgrounds.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 space-y-3">
            <div className="h-10 w-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 font-bold">
              3
            </div>
            <h3 className="text-lg font-bold text-white">Draggable &amp; Styled Captions</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Drag caption boxes inside the mobile phone preview, customize fonts and backgrounds, and burn them into the MP4 in your browser.
            </p>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-6 space-y-3">
            <div className="h-10 w-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 font-bold">
              4
            </div>
            <h3 className="text-lg font-bold text-white">Download Ready MP4s</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              FFmpeg.wasm encodes MP4 clips right in this browser tab. Nothing is uploaded or stored, so there is nothing to clean up TTL.
            </p>
          </div>
        </div>
      </section>

      {/* 4. PLATFORMS SUPPORTED — below-fold */}
      <section className="cv-auto mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="text-center space-y-2">
          <h2 className="text-2xl sm:text-3xl font-bold text-white">Target Every Major Platform</h2>
          <p className="text-slate-300 text-sm">
            Calibrated safe zones and metadata character limits for 2026 platform specifications.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {Object.values(PLATFORM_PRESETS).map((p) => (
            <div
              key={p.id}
              className="p-4 rounded-xl border border-slate-800/80 bg-slate-900/60 text-center hover:border-brand-500/40 transition-all"
            >
              <div className="text-sm font-bold text-white truncate">{p.name.split(' ')[0]}</div>
              <div className="text-[11px] text-brand-300 font-mono mt-1">9:16 • 60 FPS</div>
              <div className="text-[11px] text-slate-300 mt-1">Safe-Zone Cert.</div>
            </div>
          ))}
        </div>
      </section>

      {/* 5. PRIVACY CALLOUT BANNER — below-fold */}
      <section className="cv-auto mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="rounded-3xl border border-brand-500/20 bg-gradient-to-r from-brand-950/40 to-slate-900/80 p-8 sm:p-12 text-center space-y-4">
          <div className="h-12 w-12 rounded-2xl bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400 mx-auto">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-white">
            Your Data Stays On Your Device
          </h2>
          <p className="text-slate-200 max-w-2xl mx-auto text-sm sm:text-base leading-relaxed">
            Your videos are processed in your browser with FFmpeg.wasm. There is no app backend, no database, and no API key.
            Timestamp markers are saved only in your browser&apos;s IndexedDB. We do not receive or sell your video data.
          </p>
          <div className="pt-2">
            <Link
              href="/privacy"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-400 hover:text-brand-300"
            >
              Read our full Privacy Policy <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
