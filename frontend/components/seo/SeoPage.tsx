import { PairExample, type Goal } from '@/components/public/Pairing';
import PublicPage, { Crumbs, FaqSection, type Crumb, type Faq } from '@/components/public/PublicPage';

interface Props {
  headline: string;
  subheadline: string;
  body: string;
  topics?: { title: string; items: string[] };
  faqs: Faq[];
  cta?: string;
  breadcrumb: Crumb[];
  // Which example pair the hero shows.
  goal?: Goal;
}

// Checked against server.js and the web app on 2026-12-26: distance filters,
// 30 free connects a day, and chat opening when both sides connect.
const WHY = [
  { title: 'Everyone says why they’re here', body: 'You see what someone is looking for and working on before you connect.' },
  { title: 'You see why we suggest each person', body: 'Each person comes with reasons, such as shared skills or work that fits what you’re looking for.' },
  { title: 'Near you, or anywhere', body: 'Look at people within 200 km, people who work remotely, or everyone worldwide.' },
  { title: 'Free to use', body: 'Send up to 30 connects a day and chat with your connections. It runs in your browser, so there’s nothing to install.' },
];

export default function SeoPage({ headline, subheadline, body, topics, faqs, cta, breadcrumb, goal }: Props) {
  return (
    <PublicPage closingTitle={cta}>
      <section className="pub-hero pub-hero-inner">
        <div className="pub-wrap">
          <Crumbs items={breadcrumb} />
          <div className="pub-hero-grid">
            <div className="pub-hero-copy">
              <h1 className="pub-h1">{headline}</h1>
              <p className="pub-lead">{subheadline}</p>
              <div className="pub-hero-action">
                <a href="/signup" className="pub-btn">Join free</a>
                <span>No card and nothing to install.</span>
              </div>
            </div>
            <PairExample goal={goal} />
          </div>
        </div>
      </section>

      <section className="pub-section">
        <div className="pub-wrap pub-split">
          <h2 className="pub-h2">What Build Your Network does</h2>
          <div>
            <p className="pub-body">{body}</p>
            {topics && (
              <div className="pub-topics">
                <h3>{topics.title}</h3>
                <ul>{topics.items.map(t => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="pub-section pub-tint" id="why">
        <div className="pub-wrap">
          <h2 className="pub-h2">Why people use it</h2>
          <dl className="promises">
            {WHY.map(w => <div key={w.title}><dt>{w.title}</dt><dd>{w.body}</dd></div>)}
          </dl>
        </div>
      </section>

      {faqs.length > 0 && <FaqSection faqs={faqs} />}
    </PublicPage>
  );
}
