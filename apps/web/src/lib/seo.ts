import type { Metadata } from 'next';

export function getNoIndexMetadata(title: string): Metadata {
  return {
    title: `${title} | PulseCut AI`,
    robots: {
      index: false,
      follow: true,
    },
  };
}
