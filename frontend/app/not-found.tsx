import type { Metadata } from 'next';
import Link from 'next/link';
import LogoMark from '@/components/public/LogoMark';

export const metadata: Metadata = { title: 'Page not found | Build Your Network' };

// Next sends this file with every page, so it stays small: no public.css, header or footer.
const link = 'inline-flex min-h-[48px] items-center justify-center rounded-xl px-7 text-base font-bold';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-white px-6 py-16 text-center">
      <LogoMark size={48} />
      <h1 className="mt-6 text-3xl font-bold tracking-tight text-[var(--text)]">We can’t find that page</h1>
      <p className="mt-3 max-w-sm text-base leading-relaxed text-[var(--text-soft)]">
        The link may be old or mistyped, or the page may have been removed.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href="/" className={`${link} bg-[var(--primary)] text-white`}>Go to the homepage</Link>
        <Link href="/contact" className={`${link} border border-[var(--border)] text-[var(--text)]`}>Contact us</Link>
      </div>
    </main>
  );
}
