import { getNoIndexMetadata } from '@/lib/seo';
export const metadata = getNoIndexMetadata('Sign Up');
export default function Layout({ children }: { children: React.ReactNode }) { return <>{children}</>; }
