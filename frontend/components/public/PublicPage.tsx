import PublicFooter from './PublicFooter';
import PublicHeader from './PublicHeader';
import { pubClass } from './font';
import './public.css';

export interface Crumb { label: string; href: string }
export interface Faq { q: string; a: string }

// The frame every public page shares. closing* fill the call above the footer.
export default function PublicPage({ children, closingTitle, closingBody }: { children: React.ReactNode; closingTitle?: string; closingBody?: string }) {
  return (
    <div className={pubClass}>
      <a href="#main" className="pub-skip">Skip to main content</a>
      <PublicHeader />
      <main id="main">{children}</main>
      <PublicFooter title={closingTitle} body={closingBody} />
    </div>
  );
}

// The last crumb is the page itself.
export function Crumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="pub-crumbs">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <li><a href="/">Home</a></li>
        {items.map((b, i) => (
          <li key={b.href}>
            {i === items.length - 1 ? <span aria-current="page">{b.label}</span> : <a href={b.href}>{b.label}</a>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function FaqSection({ faqs }: { faqs: Faq[] }) {
  return (
    <section className="pub-section" id="faq">
      <div className="pub-wrap pub-split">
        <div>
          <h2 className="pub-h2">Frequently asked questions</h2>
          <p className="pub-text">Something else? Write to <a href="mailto:support@buildyournetwork.online">support@buildyournetwork.online</a>.</p>
        </div>
        <div className="faq">
          {faqs.map((f, i) => (
            <details key={f.q} open={i === 0}><summary>{f.q}</summary><p>{f.a}</p></details>
          ))}
        </div>
      </div>
    </section>
  );
}
