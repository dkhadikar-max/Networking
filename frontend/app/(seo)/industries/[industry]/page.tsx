import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { INDUSTRIES, APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

interface Props { params: Promise<{ industry: string }> }

export async function generateStaticParams() {
  return Object.keys(INDUSTRIES).map(industry => ({ industry }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { industry } = await params;
  const data = INDUSTRIES[industry];
  if (!data) return {};
  return buildMetadata({
    title: `${data.name} Networking — Connect with ${data.name} Professionals`,
    description: `Build Your Network connects ${data.description} in India. Find co-founders, collaborators, and investors in ${data.name}.`,
    canonical: `/industries/${industry}`,
    keywords: [
      `${data.name} networking India`, `${data.name} founders India`,
      `${data.name} co-founder`, `${data.name} professionals network`,
      `connect with ${data.name} founders`,
    ],
  });
}

export default async function IndustryPage({ params }: Props) {
  const { industry } = await params;
  const data = INDUSTRIES[industry];
  if (!data) notFound();

  const defaultFaqs = [
    { q: `How do I find ${data.name} co-founders on Build Your Network?`, a: `Create a free profile, add ${data.name} and related skills, and choose "Find Co-founder" as a goal. BYN uses your goals, skills and interests to decide who you see first.` },
    { q: `Can I find ${data.name} investors on BYN?`, a: `You can look for them. Choose "Investment Opportunities" as a goal, say what you are raising for, and look for people who say they invest.` },
  ];

  const faqs = data.faqs.length > 0 ? data.faqs : defaultFaqs;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(`${data.name} Networking in India`, `${APP_URL}/industries/${industry}`, `Connect with ${data.description} on BYN.`, [{ name: 'Industries', url: `${APP_URL}/industries` }, { name: data.name, url: `${APP_URL}/industries/${industry}` }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline={`Connect with ${data.name} founders and professionals`}
        subheadline={`Meet ${data.description} who say what they're looking for, in India and beyond.`}
        body={`Whether you are building in ${data.name}, investing in it, or looking for a co-founder with different skills, it helps to talk to people who already know the field. On Build Your Network you add your industry and skills, choose your goals, and see people whose goals and work fit yours.`}
        topics={{ title: `Common areas in ${data.name}`, items: data.tags }}
        faqs={faqs}
        cta={`Meet people working in ${data.name}.`}
        breadcrumb={[{ label: 'Industries', href: `${APP_URL}/industries` }, { label: data.name, href: `${APP_URL}/industries/${industry}` }]}
      />
    </>
  );
}
