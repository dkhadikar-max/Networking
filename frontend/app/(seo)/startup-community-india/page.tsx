import type { Metadata } from 'next';
import { APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

export const metadata: Metadata = buildMetadata({
  title: 'Startup Community India — Connect with Founders & Builders',
  description: 'Join India\'s startup community on BYN. Meet founders, engineers, investors, and early-stage builders matched by intent. Free to join from any city.',
  canonical: '/startup-community-india',
  keywords: [
    'startup community india', 'startup network india', 'startup founders india',
    'bangalore startup community', 'india startup ecosystem', 'startup networking app india',
  ],
});

const faqs = [
  { q: "Which cities is BYN's startup community active in?", a: "You can join from any city in India. Nearby shows people within 200 km of the city on your profile. BYN is still young, so if you see few people near you, switch to Worldwide." },
  { q: "What kind of startups are on BYN?", a: "Any stage and sector can join, from an idea to a running business. People describe what they’re working on in their profile, so you can see that before you connect." },
  { q: "Is BYN an Indian startup itself?", a: "Yes. Build Your Network was founded in India in 2024 and is open to people worldwide." },
  { q: "How do I find co-founders in India through BYN?", a: "Choose “Find Co-founder” as a goal, add your background and what you’re building, and look at people near you first. Chat opens when you both connect." },
  { q: "Is BYN free for startup community members?", a: "Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free. There is an optional paid plan with extras." },
];

export default function StartupCommunityIndiaPage() {
  const slug = 'startup-community-india';
  const title = 'Startup Community India';
  const url = `${APP_URL}/${slug}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(title, url, 'India\'s startup community — connect with founders and builders.', [{ name: 'Startup Community India', url }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline="A startup community for India’s founders and builders"
        subheadline="Meet founders, engineers, designers and investors across India who say what they’re building and who they need."
        body="Finding the right person in Indian startups still depends too much on who you went to college with. On Build Your Network, people say what they’re building and what they’re looking for, so you can meet a co-founder, an early hire or an investor outside your own circle. Start with your city, or look across the country and beyond."
        goal="Investment"
        faqs={faqs}
        cta="Meet India’s builders."
        breadcrumb={[{ label: 'Startup Community India', href: url }]}
      />
    </>
  );
}
