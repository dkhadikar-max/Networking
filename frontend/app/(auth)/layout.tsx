import type { Metadata } from 'next';
import Link from 'next/link';
import LogoMark from '@/components/public/LogoMark';
import { PairExample } from '@/components/public/Pairing';
import { pubClass } from '@/components/public/font';
import '@/components/public/public.css';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${pubClass} auth`}>
      <aside className="auth-side">
        <Link href="/" className="pub-brand"><LogoMark size={36} /><span>Build Your Network</span></Link>
        <div className="auth-pitch">
          <p className="pub-h2">Say what you’re looking for. Meet someone who’s looking for you.</p>
          <PairExample />
        </div>
      </aside>
      <main className="auth-main"><div className="auth-box">{children}</div></main>
    </div>
  );
}
