import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ROLES, APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';
import { ROLE_GOALS } from '@/lib/seo/roleGoals';

interface Props { params: Promise<{ role: string }> }

export async function generateStaticParams() {
  return Object.keys(ROLES).map(role => ({ role }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { role } = await params;
  const data = ROLES[role];
  if (!data) return {};
  return buildMetadata({
    title: `Networking for ${data.name}s in India | Build Your Network`,
    description: `Professional networking for ${data.name}s in India. Say what you are looking for and meet people who fit, matched by intent. Free to join.`,
    canonical: `/roles/${role}`,
    keywords: [
      `networking for ${data.name}s India`, `${data.name} network India`,
      `${data.name} community India`, `connect with ${data.name}s`,
      `${data.name} co-founder`, `${data.name} opportunities India`,
    ],
  });
}

export default async function RolePage({ params }: Props) {
  const { role } = await params;
  const data = ROLES[role];
  if (!data) notFound();

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(`Networking for ${data.name}s in India`, `${APP_URL}/roles/${role}`, data.description, [{ name: 'Roles', url: `${APP_URL}/roles` }, { name: data.name, url: `${APP_URL}/roles/${role}` }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(data.faqs)) }} />
      <SeoPage
        headline={`Professional networking for ${data.name}s`}
        subheadline={`Say what you're looking for and what you're working on, and meet people who fit.`}
        body={`As ${/^[AEIOU]/.test(data.name) ? 'an' : 'a'} ${data.name}, the connections that matter most are with people who understand your work and need what you bring. On Build Your Network you add your role and skills, choose up to three goals, and see people whose goals and work fit yours, near you or worldwide.`}
        topics={{ title: `What ${data.name}s often look for`, items: data.lookingFor }}
        goal={ROLE_GOALS[role]}
        faqs={data.faqs}
        cta={`Meet the people your work needs.`}
        breadcrumb={[{ label: 'Roles', href: `${APP_URL}/roles` }, { label: data.name, href: `${APP_URL}/roles/${role}` }]}
      />
    </>
  );
}
