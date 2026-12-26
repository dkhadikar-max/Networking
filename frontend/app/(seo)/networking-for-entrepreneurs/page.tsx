import type { Metadata } from 'next';
import { APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

export const metadata: Metadata = buildMetadata({
  title: 'Networking for Entrepreneurs — Find Partners, Mentors & Investors',
  description: 'Connect with entrepreneurs, mentors, and investors who are actively building. BYN matches you by intent — not by follower count. Free to join.',
  canonical: '/networking-for-entrepreneurs',
  keywords: [
    'networking for entrepreneurs', 'entrepreneur network india', 'find business partner india',
    'entrepreneur community app', 'startup mentor network', 'entrepreneur to investor matching',
  ],
});

const faqs = [
  { q: "How does BYN help entrepreneurs specifically?", a: "You choose up to three goals, such as finding a co-founder, investment, clients or mentorship. BYN uses them to decide who you see first, and shows the reasons on each person’s card." },
  { q: "Can I find a business partner through BYN?", a: "Yes. Choose “Find Co-founder” as a goal and describe what you’re building and who you need. You see people whose goals and work fit, and chat opens when you both connect." },
  { q: "How do I connect with mentors on BYN?", a: "Choose “Mentorship” as a goal, then use the Mentorship filter in Discover. People use that goal both to give and to get guidance, so check what each person says they’re looking for." },
  { q: "Is BYN useful for solo entrepreneurs?", a: "Yes. If you work alone, you can use it to meet advisors, collaborators and other people running a business. Circles let you put one question to a group." },
  { q: "How much does BYN cost for entrepreneurs?", a: "Joining, browsing, up to 30 connects a day and chatting with your connections are free. There is an optional paid plan with extras." },
];

export default function NetworkingForEntrepreneursPage() {
  const slug = 'networking-for-entrepreneurs';
  const title = 'Networking for Entrepreneurs';
  const url = `${APP_URL}/${slug}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(title, url, 'Find partners, mentors, and investors on BYN.', [{ name: 'Networking for Entrepreneurs', url }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline="The network built for entrepreneurs, not employees"
        subheadline="Meet partners, mentors and investors who have said what they’re looking for, near you or in another country."
        body="Build Your Network is for people starting and running businesses. You might want a business partner, a mentor who has done it before, or your first investor. Choose up to three goals, say what you’re working on, and see people whose goals and work fit yours."
        goal="Mentorship"
        faqs={faqs}
        cta="Meet people building businesses too."
        breadcrumb={[{ label: 'Networking for Entrepreneurs', href: url }]}
      />
    </>
  );
}
