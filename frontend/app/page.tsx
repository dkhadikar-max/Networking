import { jsonLd } from '@/lib/seo/schema';
import type { Metadata } from 'next';
import AuthRedirect from '@/components/public/AuthRedirect';
import HomeHero from '@/components/public/HomeHero';
import HowItWorks from '@/components/public/HowItWorks';
import PublicFooter from '@/components/public/PublicFooter';
import PublicHeader from '@/components/public/PublicHeader';
import { pubClass } from '@/components/public/font';
import '@/components/public/public.css';

export const metadata: Metadata = {
  alternates: { canonical: 'https://buildyournetwork.online' },
};

// Every claim on this page was checked against server.js or the web app on
// 2026-12-26. Check again before adding one. Not claimed on purpose: member
// counts, in-app block/report (the web app has no control for either), and
// "within 10 km" (free members search within 200 km).

const AUDIENCES = [
  { href: '/networking-for-founders', who: 'Founders', what: 'Find a co-founder, an early hire or an investor.' },
  { href: '/networking-for-freelancers', who: 'Freelancers', what: 'Meet people who need the work you do.' },
  { href: '/networking-for-investors', who: 'Investors', what: 'See who is building, before the pitch.' },
  { href: '/networking-for-creators', who: 'Creators', what: 'Find people to make things with.' },
  { href: '/networking-for-entrepreneurs', who: 'Entrepreneurs', what: 'Talk to people running a business like yours.' },
];

const PROMISES = [
  'Your login email stays private',
  'People see a distance, never your exact location',
  'Your number is shared only if you allow it',
  'No ads, and your data is never sold',
];

const FAQS = [
  { q: 'What is Build Your Network?', a: 'Build Your Network (BYN) is a free professional networking platform for founders, freelancers, investors, creators and people looking for work or advice. Everyone says what they are looking for, and BYN uses that to decide who you see first. It runs in your browser, so there is nothing to install.' },
  { q: 'How is Build Your Network different from LinkedIn?', a: 'LinkedIn is mostly used for jobs and recruiting. Build Your Network is for finding people to work with: co-founders, clients, mentors, investors and collaborators. Members say what they are looking for, so your first message has something to build on.' },
  { q: 'How do I find a co-founder on Build Your Network?', a: 'Create a free profile, choose “Find Co-founder” as your goal, then add your skills and what you’re building. BYN shows you people whose goals and work fit yours. Search near you, look for people who work remotely, or go worldwide.' },
  { q: 'Can I use it outside my city or country?', a: 'Yes. BYN is open worldwide. You can switch between people near you, people who work remotely and everyone. BYN is still young, so if you see few people nearby, start with Worldwide.' },
  { q: 'Is Build Your Network free?', a: 'Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free, with no card. There is an optional paid plan with extras, such as seeing who already wants to connect with you.' },
  { q: 'Is my data safe on Build Your Network?', a: 'Your login email is never shown to other members, and your exact location is only used to work out distance. BYN has no ads and does not sell personal data. If someone behaves badly, write to support@buildyournetwork.online.' },
];

export default function HomePage() {
  return (
    <div className={pubClass}>
      <a href="#main" className="pub-skip">Skip to main content</a>
      <AuthRedirect />
      <PublicHeader />

      <main id="main">
        <HomeHero />

        <section className="pub-section" id="how">
          <div className="pub-wrap">
            <h2 className="pub-h2">From “I need someone” to talking</h2>
            <HowItWorks />
          </div>
        </section>

        <section className="pub-section pub-tint" id="who">
          <div className="pub-wrap pub-split">
            <div>
              <h2 className="pub-h2">Who you’ll find here</h2>
              <p className="pub-text">Near you, working remotely or worldwide.</p>
            </div>
            <ul className="who">
              {AUDIENCES.map(a => (
                <li key={a.href}><a href={a.href}><strong>{a.who}</strong><span>{a.what}</span></a></li>
              ))}
            </ul>
          </div>
        </section>

        <section className="pub-section" id="circles">
          <div className="pub-wrap pub-split pub-split-center">
            <div>
              <h2 className="pub-h2">Ask a whole Circle</h2>
              <p className="pub-text">Circles are groups around one topic. Post what you need, and people who can help write to you.</p>
              <a href="/signup" className="pub-link">Join free to see the Circles</a>
            </div>
            <figure className="post">
              <div className="post-card">
                <p className="post-text">Launching a scheduling tool for clinics. Looking for a growth marketer who knows healthcare.</p>
                <span className="post-action">Collaborate</span>
              </div>
              <p className="how-bubble how-mine post-reply">I’ve marketed two clinic apps. Happy to help!</p>
              <figcaption>An example Circle post</figcaption>
            </figure>
          </div>
        </section>

        <section className="pub-section pub-tint" id="trust">
          <div className="pub-wrap pub-split">
            <h2 className="pub-h2">You control what people see</h2>
            <ul className="promises">
              {PROMISES.map(p => <li key={p}>{p}</li>)}
            </ul>
          </div>
        </section>

        <section className="pub-section" id="faq">
          <div className="pub-wrap pub-split">
            <div>
              <h2 className="pub-h2">Frequently asked questions</h2>
              <p className="pub-text">Something else? Write to <a href="mailto:support@buildyournetwork.online">support@buildyournetwork.online</a>.</p>
            </div>
            <div className="faq">
              {FAQS.map(f => (
                <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <PublicFooter />

      {/* JSON-LD schema */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd({
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          '@graph': [
            {
              '@type': 'Organization',
              'name': 'Build Your Network',
              'alternateName': 'BYN',
              'url': 'https://buildyournetwork.online',
              'logo': { '@type': 'ImageObject', 'url': 'https://buildyournetwork.online/assets/logo.png', 'width': 512, 'height': 512 },
              'description': 'Build Your Network (BYN) is the free intent-based professional networking platform. Connect with founders, freelancers, mentors, collaborators, and career connections based on declared intent, near you, with no cold email.',
              'foundingDate': '2026',
              'email': 'support@buildyournetwork.online',
              'areaServed': ['IN', 'US', 'GB', 'EU'],
              'contactPoint': { '@type': 'ContactPoint', 'email': 'support@buildyournetwork.online', 'contactType': 'Customer Support', 'availableLanguage': ['English'] },
              'sameAs': ['https://www.producthunt.com/products/build-your-network', 'https://www.crunchbase.com/organization/build-your-network', 'https://www.linkedin.com/company/build-your-network', 'https://wellfound.com/company/build-your-network', 'https://twitter.com/buildyournetwork', 'https://www.indiehackers.com/product/build-your-network'],
            },
            {
              '@type': 'WebSite',
              'name': 'Build Your Network',
              'url': 'https://buildyournetwork.online',
              'potentialAction': { '@type': 'SearchAction', 'target': { '@type': 'EntryPoint', 'urlTemplate': 'https://buildyournetwork.online/discover?q={search_term_string}' }, 'query-input': 'required name=search_term_string' },
            },
            {
              '@type': 'SoftwareApplication',
              'name': 'Build Your Network',
              'alternateName': 'BYN',
              'url': 'https://buildyournetwork.online',
              'applicationCategory': 'BusinessApplication',
              'operatingSystem': 'Android, Web',
              'inLanguage': 'en',
              'description': 'Free intent-based professional networking platform. Find co-founders, freelancers, mentors, collaborators, and career connections based on declared intent, near you, with no cold email.',
              'offers': { '@type': 'Offer', 'price': '0', 'priceCurrency': 'USD', 'availability': 'https://schema.org/InStock' },
            },
          ],
        }) }}
      />

    </div>
  );
}
