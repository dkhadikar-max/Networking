import type { Metadata } from 'next';
import { APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

export const metadata: Metadata = buildMetadata({
  title: 'Business Networking App India — Connect with Intent',
  description: 'The professional networking app that matches you by what you\'re actively looking for — not by algorithm. Meet founders, investors, and partners. Free to join.',
  canonical: '/business-networking-app',
  keywords: [
    'business networking app india', 'professional networking app', 'business networking india',
    'networking app for professionals', 'best networking app india', 'professional connection app',
  ],
});

const faqs = [
  { q: "What makes BYN different from other business networking apps?", a: "Members choose up to three goals and say what they’re working on. BYN uses that to decide who you see first, and shows you the reasons on each person’s card." },
  { q: "Who uses BYN for business networking?", a: "It is made for founders, investors, freelancers, consultants, creators and people working in startups, and it is open to anyone with a professional goal." },
  { q: "How does BYN prevent spam and low-quality connections?", a: "Chat opens when you both connect. Connects are limited each day, and messages sent before a match are limited too, so nobody can write to everyone at once." },
  { q: "Can I network with people outside my city on BYN?", a: "Yes. You can switch between people within 200 km, people who work remotely, and everyone worldwide." },
  { q: "Is BYN free to use for business networking?", a: "Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free. There is an optional paid plan with extras." },
];

export default function BusinessNetworkingAppPage() {
  const slug = 'business-networking-app';
  const title = 'Business Networking App India';
  const url = `${APP_URL}/${slug}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(title, url, 'Professional networking app matched by intent, not algorithm.', [{ name: 'Business Networking App', url }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline="The business networking app that matches by intent"
        subheadline="Know what someone is looking for before you connect, whether that’s a partner, a client, a hire or an investor."
        body="Most business networking apps let you connect with anyone and leave you to work out why. On Build Your Network, people say what they’re looking for and what they’re working on. If you are starting a company, growing a business or looking for your next project, you see people whose goals and work fit yours."
        goal="Hiring"
        faqs={faqs}
        cta="Network with a reason."
        breadcrumb={[{ label: 'Business Networking App', href: url }]}
      />
    </>
  );
}
