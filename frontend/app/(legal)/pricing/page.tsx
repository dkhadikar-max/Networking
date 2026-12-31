import type { Metadata } from 'next';
import NotInApp from '@/components/public/NotInApp';

export const metadata: Metadata = {
  title: 'Pricing | Build Your Network',
  description: 'Build Your Network is free to join. See what Premium adds and what it costs, in rupees and US dollars.',
};

const SUPPORT_EMAIL = 'support@buildyournetwork.online';

// Must match PLANS in server.js, which is what members are charged. test-pricing-page.mjs checks it.
const PLANS = [
  { name: 'Monthly', days: 30, inr: 249, usd: 19 },
  { name: 'Quarterly', days: 90, inr: 599, usd: 39 },
  { name: 'Yearly', days: 365, inr: 1999, usd: 129 },
];

const COMPARE = [
  { what: 'Connects a day', free: '30', premium: '200' },
  { what: 'Priority messages a month', free: '3', premium: '20' },
  { what: 'See everyone who wants to connect with you', free: 'No', premium: 'Yes' },
  { what: 'Search distance', free: 'Within 200 km', premium: 'Within 25, 50 or 100 km too' },
  { what: 'Priority badge on your Discover card', free: 'No', premium: 'Yes' },
];

const cell = 'py-3 pr-4 text-left align-top';

export default function PricingPage() {
  return (
    <article className="prose prose-sm max-w-none text-[var(--text)]">
      <h1 className="text-3xl font-bold text-[var(--text)] mb-2">Pricing</h1>
      <p className="text-[var(--muted)] text-sm mb-8">Build Your Network is free to join and use. Premium is an optional upgrade.</p>

      <NotInApp instead={<p>Premium can’t be bought in the app.</p>}>
      <Section title="Premium prices">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-[var(--line)]">
              <th scope="col" className={cell}>Plan</th>
              <th scope="col" className={cell}>Lasts</th>
              <th scope="col" className={cell}>In India</th>
              <th scope="col" className={cell}>In US dollars</th>
            </tr>
          </thead>
          <tbody>
            {PLANS.map(p => (
              <tr key={p.name} className="border-b border-[var(--line)]">
                <th scope="row" className={cell}>{p.name}</th>
                <td className={cell}>{p.days} days</td>
                <td className={cell}><strong>₹{p.inr.toLocaleString('en-IN')}</strong></td>
                <td className={cell}><strong>${p.usd}</strong></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>You pay once for the period you choose. It does not renew by itself, so you are never charged again unless you buy another period.</p>
      </Section>

      </NotInApp>

      <Section title="What you get">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-[var(--line)]">
              <th scope="col" className={cell}>Feature</th>
              <th scope="col" className={cell}>Free</th>
              <th scope="col" className={cell}>Premium</th>
            </tr>
          </thead>
          <tbody>
            {COMPARE.map(r => (
              <tr key={r.what} className="border-b border-[var(--line)]">
                <th scope="row" className={`${cell} font-normal`}>{r.what}</th>
                <td className={cell}>{r.free}</td>
                <td className={cell}>{r.premium}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <NotInApp>
      <Section title="How to buy">
        <p>Sign in and open the <a href="/upgrade" className="text-[var(--primary)]">upgrade page</a>. If checkout is not open yet, you can ask us to tell you when it is. Payments are handled by Razorpay, and we never see or store your card number.</p>
        <p>Premium is a digital service. It turns on in your account once the payment is confirmed, and nothing is shipped.</p>
      </Section>

      </NotInApp>

      <Section title="Refunds and help">
        <p>Read our <a href="/refund-policy" className="text-[var(--primary)]">Refund and Cancellation Policy</a>, or email <a href={`mailto:${SUPPORT_EMAIL}`} className="text-[var(--primary)]">{SUPPORT_EMAIL}</a>.</p>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="text-lg font-bold text-[var(--text)] mb-3 mt-8">{title}</h2>
      <div className="text-[var(--sub)] space-y-3 leading-relaxed text-sm">{children}</div>
    </section>
  );
}
