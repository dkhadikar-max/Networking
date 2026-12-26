import type { Metadata } from 'next';
import { CITIES, APP_URL } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { faqSchema, webPageSchema } from '@/lib/seo/schema';
import SeoHub from '@/components/seo/SeoHub';

export const metadata: Metadata = buildMetadata({
  title: 'Professional Networking in Indian Cities',
  description: "Discover and connect with founders, freelancers, and professionals in your city. Guides to networking in Indian cities, matched by intent — Bengaluru, Mumbai, Hyderabad, Delhi, Pune, and more.",
  canonical: '/cities',
  keywords: [
    'professional networking India',
    'startup networking cities India',
    'connect with professionals in India',
    'networking app Indian cities',
    'founder network India',
  ],
});

const faqs = [
  { q: "Which cities does Build Your Network cover?", a: "Build Your Network works in every city. This page lists guides for Indian cities including Bengaluru, Mumbai, Hyderabad, Delhi NCR, Pune, Chennai, Kolkata, Ahmedabad, Jaipur, Kochi, Gurgaon, Noida, Chandigarh, Coimbatore, Surat, Visakhapatnam, Indore, Nagpur, Lucknow, Bhopal, Thiruvananthapuram, Mysuru and Kota." },
  { q: "Can I network with professionals in multiple cities?", a: "Yes. Nearby shows people within 200 km of the city on your profile. Switch to Remote for people who work remotely, or Worldwide for everyone." },
  { q: "Is Build Your Network available in Tier 2 cities?", a: "Yes. You can join from any city. BYN is still young, so in smaller cities you may see few people nearby at first. Worldwide shows you everyone." },
  { q: "How does location-based networking work on BYN?", a: "You enter your city, and other members see that city and a distance in kilometres, never your exact position. Everyone can search within 200 km for free. Shorter distances of 25, 50 and 100 km are a Premium filter." },
];

export default function CitiesHubPage() {
  const schema = webPageSchema(
    'Professional Networking in Indian Cities',
    `${APP_URL}/cities`,
    'Discover and connect with founders, freelancers, and professionals in your city on Build Your Network.',
    [{ name: 'Cities', url: `${APP_URL}/cities` }],
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema(faqs)) }} />
      <SeoHub
        headline="Professional Networking Across Indian Cities"
        intro="Meet founders, freelancers, engineers, mentors and investors in Indian cities, matched by what each person is looking for. Start near you, or look worldwide."
        breadcrumb={[{ label: 'Cities', href: '/cities' }]}
        listTitle="Explore by city"
        items={Object.entries(CITIES).map(([slug, d]) => ({ href: `/cities/${slug}`, name: d.name, text: `${d.state}. Known for ${d.ecosystem}.` }))}
        pointsTitle="Why start with your city"
        points={[
          "See people within 200 km of the city on your profile, so meeting in person is realistic.",
          "See who is looking for co-founders, clients, mentors or collaborators.",
          "Chat opens when you both connect.",
          "Free to join, with 30 connects a day.",
          "Switch to Remote or Worldwide when your city is not enough.",
        ]}
        faqs={faqs}
        cta="Find people near you, or anywhere."
      />
    </>
  );
}
