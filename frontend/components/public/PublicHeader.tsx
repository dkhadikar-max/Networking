'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import LogoMark from './LogoMark';

const LINKS = [
  { href: '/#how', label: 'How it works' },
  { href: '/#who', label: 'Who it’s for' },
  { href: '/#circles', label: 'Circles' },
  { href: '/#faq', label: 'Questions' },
];

export default function PublicHeader() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const close = () => setOpen(false);

  return (
    <header className="pub-header">
      <div className="pub-wrap pub-header-row">
        <Link href="/" className="pub-brand" onClick={close}>
          <LogoMark size={34} />
          <span>Build Your Network</span>
        </Link>
        <nav id="pub-nav" className="pub-nav" data-open={open} aria-label="Main">
          {LINKS.map(l => <Link key={l.href} href={l.href} onClick={close}>{l.label}</Link>)}
          <a href="/login" onClick={close}>Log in</a>
        </nav>
        <a href="/signup" className="pub-btn pub-btn-small">Join free</a>
        <button
          type="button"
          className="pub-menu"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="pub-nav"
          onClick={() => setOpen(o => !o)}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 8h16M4 16h16" />}
          </svg>
        </button>
      </div>
    </header>
  );
}
