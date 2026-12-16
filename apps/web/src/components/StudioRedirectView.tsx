'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export function StudioRedirectView({ message = 'Opening PulseCut AI Studio...' }: { message?: string }) {
  const router = useRouter();

  useEffect(() => {
    router.replace('/studio');
  }, [router]);

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-lg font-bold text-white">{message}</h1>
      <p className="text-slate-400 text-xs">
        Taking you to PulseCut AI Studio. If you are not redirected,{' '}
        <a href="/studio" className="text-cyan-400 underline">
          click here
        </a>
        .
      </p>
    </div>
  );
}
