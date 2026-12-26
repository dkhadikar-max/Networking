import type { Metadata } from 'next';
import { APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

export const metadata: Metadata = buildMetadata({
  title: 'Networking for Startup Founders',
  description: 'Connect with founders, investors, and co-founders actively building startups. Build Your Network matches you by intent — not algorithm. Free to join.',
  canonical: '/networking-for-founders',
  keywords: [
    'networking for founders', 'startup founder network', 'founder community india',
    'find co-founder india', 'startup networking app', 'founder to founder networking',
  ],
});

const faqs = [
  { q: "Is BYN only for startup founders?", a: "No. Engineers, designers, investors, mentors, freelancers and creators can all join. Founders use it to meet possible co-founders, early hires and investors in one place." },
  { q: "How do I find a co-founder on BYN?", a: "Choose “Find Co-founder” as a goal, add your skills, and say what you’re building and who you’re looking for. BYN shows you people whose goals and work fit yours, and tells you why. Search near you, among remote workers, or worldwide." },
  { q: "Can I network with investors on BYN?", a: "Yes. Choose “Investment Opportunities” as a goal, whether you are raising or investing. Then say what you’re raising for, so investors who see your profile know why to connect." },
  { q: "How is BYN different from LinkedIn for founders?", a: "LinkedIn profiles describe a career. BYN profiles say what someone is looking for and working on now, so you know why a conversation makes sense before you start it." },
  { q: "Is BYN free for founders?", a: "Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free. There is an optional paid plan with extras." },
];

export default function NetworkingForFoundersPage() {
  const slug = 'networking-for-founders';
  const title = 'Networking for Startup Founders';
  const url = `${APP_URL}/${slug}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(title, url, 'Connect with founders, investors, and co-founders on BYN.', [{ name: 'Networking for Founders', url }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline="The networking app built for startup founders"
        subheadline="Find a co-founder, a first investor or an early teammate who has said they’re looking for someone like you."
        body="Founders need particular people at particular moments. On Build Your Network you choose your goals, say what you’re building, and see people whose goals and work fit. You can stay near your city, look for people who work remotely, or go worldwide. Chat opens when you both connect."
        goal="Co-founder"
        faqs={faqs}
        cta="Find the person your startup is missing."
        breadcrumb={[{ label: 'Networking for Founders', href: url }]}
      />
    </>
  );
}
