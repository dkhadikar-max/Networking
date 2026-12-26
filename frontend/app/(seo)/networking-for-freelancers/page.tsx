import type { Metadata } from 'next';
import { APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

export const metadata: Metadata = buildMetadata({
  title: 'Networking for Freelancers — Find Clients & Collaborators in India',
  description: 'Connect with startups, founders, and professionals actively hiring freelancers. BYN matches by intent — not by platform fee. Free to join.',
  canonical: '/networking-for-freelancers',
  keywords: [
    'networking for freelancers india', 'find freelance clients india', 'freelancer community india',
    'freelance network app', 'connect with startups as freelancer', 'freelance collaboration india',
  ],
});

const faqs = [
  { q: "How does BYN help freelancers find clients?", a: "Choose “Find Clients” as a goal, add your skills and describe the client you want. BYN shows you people whose goals and work fit, and says when someone’s work lines up with what you’re looking for." },
  { q: "Is BYN only for tech freelancers?", a: "No. Designers, writers, marketers, photographers and consultants can use it in the same way as developers. Add your skills so people can see what you do." },
  { q: "How is BYN different from Upwork or Freelancer.com?", a: "Those are marketplaces, where you bid for jobs and pay fees. BYN is a network: you meet people and agree the work yourselves. BYN does not handle contracts or payments, and takes no commission." },
  { q: "Can I find long-term clients through BYN?", a: "You can look for them. Say in your profile that you want ongoing work, so people looking for longer help know before they write." },
  { q: "Is BYN free for freelancers?", a: "Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free. There is an optional paid plan with extras." },
];

export default function NetworkingForFreelancersPage() {
  const slug = 'networking-for-freelancers';
  const title = 'Networking for Freelancers';
  const url = `${APP_URL}/${slug}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(title, url, 'Find clients and collaborators without platform fees.', [{ name: 'Networking for Freelancers', url }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline="Find freelance clients without platform fees or bidding wars"
        subheadline="Meet founders and teams who have said what they need, and talk to them directly."
        body="Freelance marketplaces ask you to bid, then take a share of what you earn. Build Your Network is a professional network instead. You say what you do and what kind of client you want, and see people whose goals and work fit. You agree the work and the price between you, and BYN takes no commission."
        goal="Clients"
        faqs={faqs}
        cta="Meet your next client."
        breadcrumb={[{ label: 'Networking for Freelancers', href: url }]}
      />
    </>
  );
}
