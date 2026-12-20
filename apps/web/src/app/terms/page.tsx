import React from 'react';
import type { Metadata } from 'next';
import { APP_CONFIG } from '@/config/app';

export const metadata: Metadata = {
  title: 'Terms of Service | PulseCut AI',
  description: 'Terms of service, content ownership permissions, and authorized media rules for PulseCut AI.',
  alternates: { canonical: `${APP_CONFIG.url}/terms` },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'Terms of Service | PulseCut AI',
    description: 'Authorized content requirements and creator rights on PulseCut AI.',
    url: `${APP_CONFIG.url}/terms`,
    siteName: 'PulseCut AI',
    type: 'website',
    images: [{ url: 'https://palse-ai-by-code-with-bitwizards.vercel.app/brand/og-image.png', width: 1200, height: 630, alt: 'PulseCut AI browser video clipping studio' }],
  },
};

export default function TermsPage() {
  const year = new Date().getFullYear();
  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-16 sm:py-24 space-y-8 text-xs text-gray-300 leading-relaxed">
      <h1 className="text-3xl font-extrabold text-white tracking-tight">Terms of Service</h1>
      <p className="text-gray-400">Last updated: {year}</p>

      <section className="space-y-3">
        <h2 className="text-base font-bold text-white">1. Content Rights &amp; Authorized Sources</h2>
        <p>
          By uploading or submitting a media URL to PulseCut AI, you warrant that you own the rights
          to the video or hold express authorization to edit, reformat, and process it. Unauthorized
          scraping or downloading from third-party streaming platforms is prohibited.
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-bold text-white">2. No Guaranteed Virality</h2>
        <p>
          PulseCut AI provides remote video clipping, reframing, and subtitle tools. Engagement
          scores are technical acoustic/pacing indicators and do not guarantee views or ranking on
          any social platform.
        </p>
      </section>
    </div>
  );
}
