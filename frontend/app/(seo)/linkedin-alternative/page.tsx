import type { Metadata } from 'next';
import { APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

export const metadata: Metadata = buildMetadata({
  title: 'LinkedIn Alternative for Professionals in India',
  description: 'A LinkedIn alternative that matches professionals by what they are looking for. Meet people who want to collaborate, hire or invest. Free to join.',
  canonical: '/linkedin-alternative',
  keywords: [
    'linkedin alternative india', 'professional networking app india', 'better than linkedin',
    'linkedin alternative for founders', 'networking app without linkedin', 'professional networking without linkedin',
  ],
});

const faqs = [
  { q: "Why do professionals look for LinkedIn alternatives?", a: "Often because they want to meet new people for a purpose, and a feed of posts doesn’t help with that. BYN asks everyone what they’re looking for, so each connection starts with a reason." },
  { q: "How is BYN different from LinkedIn?", a: "LinkedIn is built around your career history, posts and jobs. BYN is built around goals: finding a co-founder, clients, mentors, investment or people to hire. You see why someone was shown to you before you connect." },
  { q: "Can I find jobs or hire through BYN?", a: "You can meet people for both. Choose “Hiring” or “Find Opportunities” as a goal. BYN is not a job board, so there are no job listings or applications." },
  { q: "Is BYN only for India?", a: "No. BYN started in India and is open worldwide. You can look for people within 200 km, people who work remotely, or everyone." },
  { q: "Is BYN free to use?", a: "Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free. There is an optional paid plan with extras." },
];

export default function LinkedinAlternativePage() {
  const slug = 'linkedin-alternative';
  const title = 'LinkedIn Alternative for Professionals in India';
  const url = `${APP_URL}/${slug}`;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(title, url, 'Intent-based professional networking — not LinkedIn noise.', [{ name: 'LinkedIn Alternative', url }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline="A LinkedIn alternative for finding people to work with"
        subheadline="LinkedIn shows you who people are. Build Your Network shows you what they’re looking for."
        body="LinkedIn is useful for jobs, hiring and keeping up with people you know. Build Your Network does a different job: it helps you meet someone new for a reason. You choose your goals, say what you’re working on, and see people who fit, with the reasons shown. There is no advertising."
        goal="Co-founder"
        faqs={faqs}
        cta="Meet people for a reason."
        breadcrumb={[{ label: 'LinkedIn Alternative', href: url }]}
      />
    </>
  );
}
