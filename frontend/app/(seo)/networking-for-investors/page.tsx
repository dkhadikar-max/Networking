import type { Metadata } from 'next';
import { APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

export const metadata: Metadata = buildMetadata({
  title: 'Networking for Investors — Discover Founders & Deals in India',
  description: 'Find early-stage founders actively seeking investment on BYN. Intent-based matching surfaces the right founders — no cold emails, no pitch decks sent to the void.',
  canonical: '/networking-for-investors',
  keywords: [
    'networking for investors india', 'angel investor network india', 'find startups to invest india',
    'investor founder matching', 'early stage deals india', 'vc network india',
  ],
});

const faqs = [
  { q: "How does BYN help investors find deal flow?", a: "Founders who are raising and people who invest can both choose “Investment Opportunities” as a goal. You read what each person is building and looking for before you decide to connect." },
  { q: "What stage of startups can I find on BYN?", a: "Any stage can join, from an idea to a running business. There is no stage filter, so check what each founder says they’re working on." },
  { q: "Is BYN useful for angel investors?", a: "It can be, if you like meeting founders early. You can look within 200 km of your city or worldwide. BYN is still young, so expect to browse people rather than a long list of deals." },
  { q: "Can investors use BYN to build co-investor networks?", a: "Yes. Other investors can choose the same goal. Say in your profile that you want to meet co-investors, so the right people know to connect." },
  { q: "Is BYN free for investors?", a: "Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free. There is an optional paid plan with extras." },
];

export default function NetworkingForInvestorsPage() {
  const slug = 'networking-for-investors';
  const title = 'Networking for Investors';
  const url = `${APP_URL}/${slug}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(title, url, 'Discover founders actively seeking investment on BYN.', [{ name: 'Networking for Investors', url }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline="Meet founders who are looking for investment"
        subheadline="See what a founder is building and what they need before the first message."
        body="On Build Your Network, founders say what they’re building and what they’re looking for. If you invest, choose “Investment Opportunities” as a goal and add the sectors you follow as interests. You read what each person needs first, then decide whether to connect."
        goal="Investment"
        faqs={faqs}
        cta="Meet founders before the pitch."
        breadcrumb={[{ label: 'Networking for Investors', href: url }]}
      />
    </>
  );
}
