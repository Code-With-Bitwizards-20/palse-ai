import { getNoIndexMetadata } from '@/lib/seo';
export const metadata = getNoIndexMetadata('Login');
export default function Layout({ children }: { children: React.ReactNode }) { return <>{children}</>; }
