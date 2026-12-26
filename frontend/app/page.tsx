/* eslint-disable @next/next/no-img-element */
import { jsonLd } from '@/lib/seo/schema';
import type { Metadata } from 'next';
import AuthRedirect from '@/components/public/AuthRedirect';
import Pairing from '@/components/public/Pairing';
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

// The six goals shown here use the labels from onboarding's IntentSelector.
const GOALS = ['Find Co-founder', 'Find Clients', 'Hiring', 'Mentorship', 'Investment Opportunities', 'Networking'];

const AUDIENCES = [
  { href: '/networking-for-founders', who: 'Founders', what: 'Find a co-founder, an early hire or someone who might invest.' },
  { href: '/networking-for-freelancers', who: 'Freelancers', what: 'Meet people who have said they need the work you do.' },
  { href: '/networking-for-investors', who: 'Investors', what: 'See who is building, and what they need, before the pitch.' },
  { href: '/networking-for-creators', who: 'Creators', what: 'Find brands, editors and other creators to make things with.' },
  { href: '/networking-for-entrepreneurs', who: 'Entrepreneurs', what: 'Talk to people running a business like yours, near you or abroad.' },
];

const PROMISES = [
  { title: 'Your login email stays private', body: 'Other members never see the address you sign in with.' },
  { title: 'Distance, not location', body: 'People see the city you enter and a distance in kilometres. They never get your exact position.' },
  { title: 'You decide who gets your number', body: 'A connection can ask for your phone or email. Nothing is shared unless your settings allow it.' },
  { title: 'No ads, and no selling your data', body: 'We don’t show advertising and we don’t sell personal data to anyone.' },
];

const FAQS = [
  { q: 'What is Build Your Network?', a: 'Build Your Network (BYN) is a free professional networking platform for founders, freelancers, investors, creators and people looking for work or advice. Everyone says what they are looking for, and BYN uses that to decide who you see first. It runs in your browser, so there is nothing to install.' },
  { q: 'How is Build Your Network different from LinkedIn?', a: 'LinkedIn is mostly used for jobs and recruiting. Build Your Network is for finding people to work with: co-founders, clients, mentors, investors and collaborators. Members say what they are looking for, so your first message has something to build on.' },
  { q: 'How do I find a co-founder on Build Your Network?', a: 'Create a free profile, choose “Find Co-founder” as your goal, then add your skills and what you’re building. BYN shows you people whose goals and work fit yours. Search near you, look for people who work remotely, or go worldwide.' },
  { q: 'Can I use it outside my city or country?', a: 'Yes. BYN is open worldwide. You can switch between people near you, people who work remotely and everyone. BYN is still young, so if you see few people nearby, start with Worldwide.' },
  { q: 'Is Build Your Network free?', a: 'Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free, with no card. There is an optional paid plan with extras, such as seeing who already liked you.' },
  { q: 'Is my data safe on Build Your Network?', a: 'Your login email is never shown to other members, and your exact location is only used to work out distance. BYN has no ads and does not sell personal data. If someone behaves badly, write to support@buildyournetwork.online.' },
];

export default function HomePage() {
  return (
    <div className={pubClass}>
      <a href="#main" className="pub-skip">Skip to main content</a>
      <AuthRedirect />
      <PublicHeader />

      <main id="main">
        <section className="pub-hero">
          <div className="pub-wrap pub-hero-grid">
            <div className="pub-hero-copy">
              <h1 className="pub-h1">Meet the <span className="pub-nowrap">co-founder,</span> client or mentor who’s looking for you too.</h1>
              <p className="pub-lead">On Build Your Network, everyone says what they’re looking for. You see who fits and why, wherever they are in the world, and start with something to talk about.</p>
              <div className="pub-hero-action">
                <a href="/signup" className="pub-btn">Join free</a>
                <span>No card and nothing to install.</span>
              </div>
            </div>
            <Pairing />
          </div>
        </section>

        <section className="pub-section" id="how">
          <div className="pub-wrap">
            <h2 className="pub-h2">From “I need someone” to a real conversation</h2>
            <ol className="how">
              <li>
                <div className="how-screen how-goals" aria-hidden="true">
                  <p>What are you looking for right now?</p>
                  <ul>{GOALS.map((g, i) => <li key={g} data-on={i === 0 || undefined}>{g}</li>)}</ul>
                </div>
                <h3>1. Say what you’re looking for</h3>
                <p>Pick up to three goals. They decide who you see first, and who sees you.</p>
              </li>
              <li>
                <div className="how-screen how-card" aria-hidden="true">
                  <div className="how-photo">
                    <img src="/assets/deep-card.webp" alt="" width={780} height={680} loading="lazy" decoding="async" />
                    <div><strong>Deep</strong><span>Founder &amp; CEO, Revisit</span></div>
                  </div>
                  <ul>
                    <li data-kind="seeks">Looking for: Finding a co-founder</li>
                    <li>Shared skills: SaaS, Product</li>
                    <li>Both working remotely</li>
                  </ul>
                </div>
                <h3>2. See who fits, and why</h3>
                <p>Each person comes with the reasons you were shown them. Connect if you’re interested, skip if you’re not.</p>
              </li>
              <li>
                <div className="how-screen how-chat" aria-hidden="true">
                  <p className="how-bubble">You mentioned looking for a technical co-founder, and I’ve been working on booking tools for hotels. Could be a fit, worth a chat?</p>
                  <p className="how-bubble how-mine">Yes! What did you learn from the hotels?</p>
                  <p className="how-bubble">That guests rarely come back on their own. Free for a call on Thursday?</p>
                </div>
                <h3>3. Start with a reason to talk</h3>
                <p>When you both connect, chat opens, with first messages suggested from your two profiles.</p>
              </li>
            </ol>
          </div>
        </section>

        <section className="pub-section pub-tint" id="who">
          <div className="pub-wrap pub-split">
            <div>
              <h2 className="pub-h2">Who you’ll find here</h2>
              <p className="pub-text">People who are building something, or want to help someone who is. Search near you, among people who work remotely, or worldwide.</p>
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
              <h2 className="pub-h2">Need an answer from more than one person? Ask a Circle.</h2>
              <p className="pub-text">Circles are groups around one topic. Post what you need, and people who can help press Collaborate and write to you. Join a public Circle, or start a private one that people enter by invite.</p>
              <a href="/signup" className="pub-link">Join free to see the Circles</a>
            </div>
            <figure className="post">
              <div className="post-card">
                <p className="post-text">I’m launching a scheduling tool for small clinics in March. Looking for a growth marketer who has worked with healthcare customers.</p>
                <dl>
                  <div data-kind="seeks"><dt>Looking for</dt><dd>Growth marketer</dd></div>
                  <div data-kind="does"><dt>Building</dt><dd>Clinic scheduling tool</dd></div>
                </dl>
                <span className="post-action">Collaborate</span>
              </div>
              <figcaption>An example Circle post</figcaption>
            </figure>
          </div>
        </section>

        <section className="pub-section pub-tint" id="trust">
          <div className="pub-wrap">
            <h2 className="pub-h2">You stay in control of what people see</h2>
            <dl className="promises">
              {PROMISES.map(p => <div key={p.title}><dt>{p.title}</dt><dd>{p.body}</dd></div>)}
            </dl>
          </div>
        </section>

        <section className="pub-section" id="faq">
          <div className="pub-wrap pub-split">
            <div>
              <h2 className="pub-h2">Frequently asked questions</h2>
              <p className="pub-text">Something else? Write to <a href="mailto:support@buildyournetwork.online">support@buildyournetwork.online</a>.</p>
            </div>
            <div className="faq">
              {FAQS.map((f, i) => (
                <details key={f.q} open={i === 0}><summary>{f.q}</summary><p>{f.a}</p></details>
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
              'foundingDate': '2024',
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
