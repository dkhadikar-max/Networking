import PublicPage, { Crumbs, FaqSection, type Crumb, type Faq } from '@/components/public/PublicPage';

interface Props {
  headline: string;
  intro: string;
  breadcrumb: Crumb[];
  listTitle: string;
  items: { href: string; name: string; text: string }[];
  pointsTitle: string;
  points: string[];
  faqs: Faq[];
  cta: string;
}

// Directory page for /cities, /industries and /roles.
export default function SeoHub({ headline, intro, breadcrumb, listTitle, items, pointsTitle, points, faqs, cta }: Props) {
  return (
    <PublicPage closingTitle={cta}>
      <section className="pub-hero pub-hero-inner">
        <div className="pub-wrap">
          <Crumbs items={breadcrumb} />
          <h1 className="pub-h1">{headline}</h1>
          <p className="pub-lead">{intro}</p>
          <div className="pub-hero-action">
            <a href="/signup" className="pub-btn">Join free</a>
            <span>No card and nothing to install.</span>
          </div>
        </div>
      </section>

      <section className="pub-section">
        <div className="pub-wrap">
          <h2 className="pub-h2">{listTitle}</h2>
          <ul className="pub-directory">
            {items.map(i => <li key={i.href}><a href={i.href}><h3>{i.name}</h3><p>{i.text}</p></a></li>)}
          </ul>
        </div>
      </section>

      <section className="pub-section pub-tint">
        <div className="pub-wrap pub-split">
          <h2 className="pub-h2">{pointsTitle}</h2>
          <ul className="pub-points">{points.map(p => <li key={p}>{p}</li>)}</ul>
        </div>
      </section>

      <FaqSection faqs={faqs} />
    </PublicPage>
  );
}
