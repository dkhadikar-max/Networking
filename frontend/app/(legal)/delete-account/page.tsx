import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Delete your account | Build Your Network',
  description: 'How to delete your Build Your Network account and data, in the app, on the website or by email.',
};

const CONTACT_EMAIL = 'privacy@buildyournetwork.online';

// Google Play links here from the store listing: it must work without the app and without signing in.
// Keep it in step with section 7 of the privacy policy.
export default function DeleteAccountPage() {
  return (
    <article className="prose prose-sm max-w-none text-[var(--text)]">
      <h1 className="text-3xl font-bold text-[var(--text)] mb-2">Delete your account</h1>
      <p className="text-[var(--muted)] text-sm mb-8">For the Build Your Network app and website. It is one account, so deleting it in either place deletes it everywhere.</p>

      <Section title="On the website">
        <ol className="list-decimal pl-5 space-y-2">
          <li><a href="/login" className="text-[var(--primary)]">Log in</a> and open <em>Profile</em>.</li>
          <li>Under <em>Account</em>, choose <em>Delete account</em>.</li>
          <li>Type DELETE to confirm.</li>
        </ol>
      </Section>

      <Section title="In the app">
        <ol className="list-decimal pl-5 space-y-2">
          <li>Open <em>Profile</em>, then <em>Settings</em>.</li>
          <li>Choose <em>Delete Account</em>.</li>
          <li>Type DELETE to confirm.</li>
        </ol>
      </Section>

      <Section title="If you cannot log in">
        <p>Email <a href={`mailto:${CONTACT_EMAIL}`} className="text-[var(--primary)]">{CONTACT_EMAIL}</a> from the address you signed up with and ask us to delete your account. We respond within 30 days.</p>
      </Section>

      <Section title="What is deleted">
        <p>Your name, email address, photos, bio, location, skills, work and education history, contact details, connected accounts, the messages you sent and your Circle posts. When you delete the account yourself, this happens right away and cannot be undone.</p>
      </Section>

      <Section title="What we keep">
        <p>We keep some records, such as safety reports, your past connections without your name, and payment records for up to 7 years. Section 7 of our <a href="/privacy" className="text-[var(--primary)]">Privacy Policy</a> has the full list.</p>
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
