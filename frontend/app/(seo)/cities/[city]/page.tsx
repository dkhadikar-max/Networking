import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { CITIES, APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, faqSchema } from '@/lib/seo/schema';
import SeoPage from '@/components/seo/SeoPage';

interface Props { params: Promise<{ city: string }> }

export async function generateStaticParams() {
  return Object.keys(CITIES).map(city => ({ city }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { city } = await params;
  const data = CITIES[city];
  if (!data) return {};
  return buildMetadata({
    title: `Professional Networking in ${data.name}`,
    description: `Connect with founders, engineers, and professionals in ${data.name} on Build Your Network. Find co-founders, mentors, and collaborators in ${data.state}'s ${data.ecosystem} ecosystem.`,
    canonical: `/cities/${city}`,
    keywords: [
      `networking in ${data.name}`, `startup networking ${data.name}`,
      `find co-founder ${data.name}`, `professional network ${data.state}`,
      `startup community ${data.name}`,
    ],
  });
}

export default async function CityPage({ params }: Props) {
  const { city } = await params;
  const data = CITIES[city];
  if (!data) notFound();

  const faqs = [
    { q: `How do I network with professionals in ${data.name}?`, a: `Create a free profile, enter ${data.name} as your city and choose what you're looking for. Nearby then shows you people within 200 km, and BYN uses your goals, skills and interests to decide who you see first.` },
    { q: `How do I find a co-founder in ${data.name}?`, a: `Choose "Find Co-founder" as a goal, add your skills, and say what you're building and who you need. Start with people near ${data.name}, then try Remote or Worldwide if you want more choice.` },
    { q: `What startup hubs are in ${data.name}?`, a: `Well-known places for startups and research in and around ${data.name} include ${data.hubs}.` },
    { q: `Is Build Your Network available in ${data.name}?`, a: `Yes. You can join from ${data.name} or anywhere else, and it runs in your browser. BYN is still young, so if you see few people nearby at first, switch to Worldwide.` },
  ];

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(webPageSchema(`Professional Networking in ${data.name}`, `${APP_URL}/cities/${city}`, `Meet professionals in ${data.name} on BYN.`, [{ name: data.name, url: `${APP_URL}/cities/${city}` }])) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoPage
        headline={`Meet professionals in ${data.name}`}
        subheadline={`Find co-founders, mentors, clients and collaborators around ${data.name}, matched by what each person is looking for.`}
        body={`${data.excerpt} On Build Your Network, people say what they're looking for and what they're working on, so you can start with those close enough to meet and look further when you need to.`}
        topics={{ title: `What ${data.name} is known for`, items: data.ecosystem.split(/, (?:and )?/).map(t => t[0].toUpperCase() + t.slice(1)) }}
        faqs={faqs}
        cta={`Meet someone in ${data.name}.`}
        breadcrumb={[{ label: 'Cities', href: `${APP_URL}/cities` }, { label: data.name, href: `${APP_URL}/cities/${city}` }]}
      />
    </>
  );
}
