import type { Metadata } from 'next';
import { ROLES, APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { faqSchema, webPageSchema } from '@/lib/seo/schema';
import SeoHub from '@/components/seo/SeoHub';

export const metadata: Metadata = buildMetadata({
  title: 'Professional Networking by Role in India',
  description: 'Founders, engineers, designers, investors and freelancers use Build Your Network to meet people based on what they are looking for. Free to join.',
  canonical: '/roles',
  keywords: [
    'professional networking by role India',
    'founder network India',
    'software engineer networking India',
    'designer networking India',
    'investor network India',
    'freelancer network India',
  ],
});

const faqs = [
  { q: "Which professional roles does Build Your Network support?", a: "Any role can join. This page has guides for founders, product managers, software engineers, designers, growth marketers, investors, mentors and freelancers." },
  { q: "How does role-based networking work on BYN?", a: "You add your role, your skills and up to three goals to your profile. BYN uses your goals, skills and interests to decide who you see first." },
  { q: "Can I connect with multiple professional roles at once?", a: "Yes. Discover shows people in all roles by default. You can filter by goal, such as Co-founder or Mentorship, and pick up to three at a time." },
  { q: "Is Build Your Network only for senior professionals?", a: "No. It is for people at every career stage, from first-time founders and new freelancers to experienced operators and investors." },
];

export default function RolesHubPage() {
  const schema = webPageSchema(
    'Professional Networking by Role in India',
    `${APP_URL}/roles`,
    'Connect with founders, engineers, designers, investors, mentors, and freelancers through intent-based matching on Build Your Network.',
    [{ name: 'Roles', url: `${APP_URL}/roles` }],
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoHub
        headline="Professional Networking for Every Role"
        intro="Founders need co-founders. Engineers want to build. Freelancers need clients. Investors want to meet teams early. Find the people who fit what you’re looking for."
        breadcrumb={[{ label: 'Roles', href: '/roles' }]}
        listTitle="Explore by role"
        items={Object.entries(ROLES).map(([slug, d]) => ({ href: `/roles/${slug}`, name: d.name, text: `${d.description}.` }))}
        pointsTitle="Why people in every role use it"
        points={[
          "Members say what they are looking for.",
          "It’s built for finding people to work with, not for posting a CV.",
          "Chat opens when you both connect.",
          "Find people nearby, people who work remotely, or anyone worldwide.",
          "Free to join, with 30 connects a day.",
        ]}
        faqs={faqs}
        cta="Meet the people your work needs."
      />
    </>
  );
}
