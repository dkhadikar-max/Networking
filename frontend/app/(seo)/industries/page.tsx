import type { Metadata } from 'next';
import { INDUSTRIES, APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { faqSchema, webPageSchema } from '@/lib/seo/schema';
import SeoHub from '@/components/seo/SeoHub';

export const metadata: Metadata = buildMetadata({
  title: 'Industry-Specific Professional Networking in India',
  description: 'Connect with founders, engineers, and investors in your industry — SaaS, Fintech, AI/ML, E-commerce, HealthTech, EdTech, AgriTech, and Web3. Intent-based matching on Build Your Network, free to join.',
  canonical: '/industries',
  keywords: [
    'industry networking India',
    'SaaS founder network India',
    'fintech networking India',
    'AI startup networking India',
    'startup industry connections India',
    'professional networking by industry',
  ],
});

const faqs = [
  { q: "Which industries does Build Your Network cover?", a: "People from any industry can join. This page has guides for SaaS, Fintech, AI/ML, E-commerce, HealthTech, EdTech, AgriTech and Web3/Crypto." },
  { q: "How do I find professionals in my industry on BYN?", a: "Add your industry to the interests and skills on your profile, and say what you’re working on. BYN shows you when you share skills or interests with someone, or when their work fits what you’re looking for." },
  { q: "Can investors find startups by industry on Build Your Network?", a: "Investors can add their sectors as interests, choose “Investment Opportunities” as a goal, and read what each person is building. There is no industry filter yet, so shared interests decide who ranks higher." },
  { q: "Is Build Your Network only for tech startups?", a: "No. It is open to anyone with a professional goal, including traditional businesses looking for technical co-founders, advisors or investors." },
];

export default function IndustriesHubPage() {
  const schema = webPageSchema(
    'Industry-Specific Professional Networking in India',
    `${APP_URL}/industries`,
    'Connect with founders, engineers, and investors across SaaS, Fintech, AI/ML, HealthTech, EdTech, AgriTech, E-commerce, and Web3 on Build Your Network.',
    [{ name: 'Industries', url: `${APP_URL}/industries` }],
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoHub
        headline="Industry-Specific Professional Networking in India"
        intro="People in your industry already understand your problems. Find founders, engineers and investors in your field who have said what they’re looking for."
        breadcrumb={[{ label: 'Industries', href: '/industries' }]}
        listTitle="Explore by industry"
        items={Object.entries(INDUSTRIES).map(([slug, d]) => ({ href: `/industries/${slug}`, name: d.name, text: `${d.description}.` }))}
        pointsTitle="Why your industry is a good place to start"
        points={[
          "People in your industry already understand your problems.",
          "A SaaS product manager usually needs a SaaS engineer, not a general developer.",
          "Peers in your sector can give more specific feedback.",
          "Connections in your sector can lead to co-investors, advisors and early customers.",
          "Free to join, with 30 connects a day.",
        ]}
        faqs={faqs}
        cta="Find people in your industry."
      />
    </>
  );
}
