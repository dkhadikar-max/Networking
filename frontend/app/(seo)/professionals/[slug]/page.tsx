import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ROLES, APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';
import { ROLE_GOALS } from '@/lib/seo/roleGoals';

// /professionals/[slug] maps to the same role data as /roles/[role]
// Provides an alternate URL pattern that matches common search intent:
// "networking for product managers" → /professionals/product-manager

interface Props { params: Promise<{ slug: string }> }

export async function generateStaticParams() {
  return Object.keys(ROLES).map(slug => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const data = ROLES[slug];
  if (!data) return {};
  return buildMetadata({
    title: `${data.name} Professionals Network in India`,
    description: `Connect with ${data.name} professionals in India on Build Your Network. ${data.description}. Intent-based matching. Free to join.`,
    canonical: `/roles/${slug}`,
    keywords: [
      `${data.name} professional network India`,
      `connect with ${data.name}s India`,
      `${data.name} networking platform`,
      `find ${data.name} India`,
      `best network for ${data.name}s`,
    ],
  });
}

export default async function ProfessionalPage({ params }: Props) {
  const { slug } = await params;
  const data = ROLES[slug];
  if (!data) notFound();

  const faqs = [
    ...data.faqs,
    { q: `Is Build Your Network free for ${data.name}s?`, a: `Yes. You can join, browse, send up to 30 connects a day and chat with your connections for free. There is an optional paid plan with extras.` },
  ];

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(`${data.name} Professional Network India`, `${APP_URL}/professionals/${slug}`, data.description, [{ name: 'Professionals', url: `${APP_URL}/professionals` }, { name: data.name, url: `${APP_URL}/professionals/${slug}` }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline={`Where ${data.name}s build their network in India`}
        subheadline={`Say what you're looking for and what you're working on, and meet people who fit.`}
        body={`India has many talented ${data.name}s. The hard part is finding the ones who want to work on the same thing as you. On Build Your Network people choose their goals and say what they're working on, so you know why a conversation makes sense before you start it.`}
        topics={{ title: `What ${data.name}s often look for`, items: data.lookingFor }}
        goal={ROLE_GOALS[slug]}
        faqs={faqs}
        cta={`Meet the people your work needs.`}
        breadcrumb={[{ label: 'Roles', href: `${APP_URL}/roles` }, { label: data.name, href: `${APP_URL}/professionals/${slug}` }]}
      />
    </>
  );
}
