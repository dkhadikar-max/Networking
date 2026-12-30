import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Refund and Cancellation Policy | Build Your Network',
  description: 'When Build Your Network refunds a Premium payment, how to ask, and how cancellation works.',
};

const LAST_UPDATED = 'December 30, 2026';
const SUPPORT_EMAIL = 'support@buildyournetwork.online';

export default function RefundPolicyPage() {
  return (
    <article className="prose prose-sm max-w-none text-[var(--text)]">
      <h1 className="text-3xl font-bold text-[var(--text)] mb-2">Refund and Cancellation Policy</h1>
      <p className="text-[var(--muted)] text-sm mb-8">Last updated: {LAST_UPDATED}</p>

      <Section title="What this covers">
        <p>This policy covers payments for Premium on Build Your Network. Premium is a digital service that lasts for a fixed period. Prices are on our <a href="/pricing" className="text-[var(--primary)]">pricing page</a>.</p>
      </Section>

      <Section title="Cancellation">
        <p>There is nothing to cancel. You pay once, and Premium ends by itself when the period is over. It does not renew, and we do not charge you again unless you buy another period.</p>
        <p>If you stop using Premium early, it stays on until the end of the period you paid for.</p>
      </Section>

      <Section title="When we refund you">
        <p>We refund the full amount if:</p>
        <ul>
          <li>you were charged more than once for the same purchase (we refund the extra payment), or</li>
          <li>you were charged but Premium never turned on in your account, and we could not fix it.</li>
        </ul>
        <p>We also refund you whenever the law requires it.</p>
      </Section>

      <Section title="When we do not refund">
        <p>Otherwise, we do not refund a period that has already started, including the days you did not use.</p>
      </Section>

      <Section title="How to ask for a refund">
        <p>Email <a href={`mailto:${SUPPORT_EMAIL}`} className="text-[var(--primary)]">{SUPPORT_EMAIL}</a> from the address on your account. Include the date, the amount and the Razorpay payment ID from your receipt. Never send us your card number, UPI PIN or any code.</p>
        <p>We usually reply within a few business days.</p>
      </Section>

      <Section title="How the money comes back">
        <p>We send approved refunds through Razorpay to the card, bank account or UPI ID you paid with. Your bank decides how fast it arrives, which is usually 5 to 7 working days after we approve it.</p>
        <p>When a payment is fully refunded, the Premium days it added are removed from your account.</p>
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
