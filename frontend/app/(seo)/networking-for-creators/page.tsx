import type { Metadata } from 'next';
import { APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

export const metadata: Metadata = buildMetadata({
  title: 'Networking for Creators — Collaborate, Brand Deals & Community',
  description: 'Connect with creators, brands, and collaborators actively looking to work together. BYN matches you by intent — not follower count. Free to join.',
  canonical: '/networking-for-creators',
  keywords: [
    'networking for creators', 'creator collaboration app', 'brand deals for creators india',
    'content creator network india', 'creator community app', 'find brand partnerships india',
  ],
});

const faqs = [
  { q: "How does BYN help content creators?", a: "You say what you make, what you’re working on and who you’re looking for. BYN uses that, along with your skills, interests and goals, to decide who you see first." },
  { q: "Can I find brand deal opportunities on BYN?", a: "You can look for them. Choose “Find Clients” as a goal and describe the brands you want to work with. BYN is not a brand deal marketplace, so you meet people directly and agree the terms yourselves." },
  { q: "Is BYN useful for small creators?", a: "Yes. BYN does not use follower counts, so a small creator is matched the same way as a large one: by goals, skills, interests and work." },
  { q: "Can I find creative collaborators on BYN?", a: "Yes. Add your skills and what you’re working on. BYN shows you when you share skills or interests with someone, or when their work fits what you’re looking for." },
  { q: "Is BYN free for creators?", a: "Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free. There is an optional paid plan with extras." },
];

export default function NetworkingForCreatorsPage() {
  const slug = 'networking-for-creators';
  const title = 'Networking for Creators';
  const url = `${APP_URL}/${slug}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(title, url, 'Find collaborators and brand partners on BYN.', [{ name: 'Networking for Creators', url }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline="Where creators find collaborators and brand partners"
        subheadline="Say what you make and who you want to work with. Follower count is not part of the match."
        body="Build Your Network helps creators meet brands, editors, writers and other creators. You add your skills, say what you’re working on, and choose your goals. BYN shows you people whose goals and work fit yours, whether you have 500 followers or 500,000."
        goal="Clients"
        faqs={faqs}
        cta="Find someone to make things with."
        breadcrumb={[{ label: 'Networking for Creators', href: url }]}
      />
    </>
  );
}
