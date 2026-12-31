import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy | Build Your Network',
  description: 'How Build Your Network collects, uses, and protects your personal data.',
};

// Set to the date a change goes live (section 10 promises 14 days' notice of material changes).
const LAST_UPDATED = 'December 31, 2026';
const CONTACT_EMAIL = 'privacy@buildyournetwork.online';

export default function PrivacyPage() {
  return (
    <article className="prose prose-sm max-w-none text-[var(--text)]">
      <h1 className="text-3xl font-bold text-[var(--text)] mb-2">Privacy Policy</h1>
      <p className="text-[var(--muted)] text-sm mb-8">Last updated: {LAST_UPDATED}</p>

      <Section title="1. Who we are">
        <p>Build Your Network ({'“'}BYN{'”'}, {'“'}we{'”'}, {'“'}us{'”'}) is an intent-based professional networking platform operated from India. Our registered contact for privacy matters is <a href={`mailto:${CONTACT_EMAIL}`} className="text-[var(--primary)]">{CONTACT_EMAIL}</a>.</p>
      </Section>

      <Section title="2. What data we collect">
        <ul>
          <li><strong>Account data:</strong> name, email address, hashed password, and the date you created your account.</li>
          <li><strong>Profile data:</strong> bio, headline, your role and company, location (city name), skills, interests, photos, LinkedIn/Instagram/website URLs, what you are working on and who you would like to meet.</li>
          <li><strong>Birthday and gender:</strong> your date of birth, to check that you are 18 or older, and your gender if you choose to give it. Other members never see either.</li>
          <li><strong>Why Now data (optional):</strong> what you are doing right now, how you can help, and your company{'’'}s name, website, careers page and a recent update with its source. You choose whether to add these when you join or in <em>Edit Profile</em>. Your company{'’'}s name is on your profile and Discover card only if you add it where we say it is shown, or tick <em>Show my company on my profile</em>. You can turn that off at any time.</li>
          <li><strong>Contact sharing data (optional):</strong> a phone number and a contact email address, only if you add them in <em>Profile → Contact Sharing</em>. Phone numbers are not verified. Your contact email is separate from your login email; we may pre-fill it from your login email for convenience, but nothing is stored until you save it. We also record which details your connections asked for and what you chose to share.</li>
          <li><strong>LinkedIn data:</strong> only if you continue with or connect LinkedIn: your LinkedIn account ID, name, email address and photo address. Other users see only the words &ldquo;LinkedIn connected&rdquo;.</li>
          <li><strong>GitHub data:</strong> only if you continue with or connect GitHub: your GitHub account ID, username and photo address. If you sign in with GitHub, we also use your GitHub name and main email address to find or create your account. We check that the account is at least 30 days old but do not keep its date. Other users see only the words &ldquo;GitHub connected&rdquo;.</li>
          <li><strong>Work email:</strong> only if you connect one: the address, and for up to a day a scrambled copy of the code we sent to it. Other users see only the words &ldquo;Work email confirmed&rdquo;, plus the company part of the address if you choose to show it.</li>
          <li><strong>Location data:</strong> approximate GPS coordinates (rounded to ~1 km) if you enable location-based discovery. We never collect precise real-time location.</li>
          <li><strong>Usage data:</strong> connection requests you send, messages and pictures you exchange (pictures are shown only to the two people in the chat), profiles you view, and your last-active timestamp.</li>
          <li><strong>Acquisition data:</strong> how you heard about us (e.g. LinkedIn, referral), collected once during onboarding.</li>
          <li><strong>Payment data:</strong> plan type, currency, and Razorpay order/payment IDs. We do not store card numbers. Razorpay handles card processing.</li>
          <li><strong>Device data:</strong> push notification tokens (if you enable notifications). Our phone app also sends a random ID for that installation when it checks for updates. It does not say who you are. We do not collect device fingerprints or advertising IDs.</li>
        </ul>
      </Section>

      <Section title="3. Why we process your data">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-[var(--border)]">
              <th className="text-left py-2 pr-4 font-semibold">Purpose</th>
              <th className="text-left py-2 font-semibold">Legal basis (GDPR)</th>
            </tr>
          </thead>
          <tbody className="text-[var(--sub)]">
            {[
              ['Provide the platform and suggest other members to you', 'Contract (Art. 6.1.b)'],
              ['Verify your email address', 'Contract (Art. 6.1.b)'],
              ['Check that you are 18 or older, using your date of birth', 'Legitimate interest (Art. 6.1.f)'],
              ['Understand who uses BYN, using your gender if you give it', 'Consent (Art. 6.1.a)'],
              ['Sign you in with LinkedIn or GitHub, if you choose to use one', 'Consent (Art. 6.1.a)'],
              ['Check that a real person is joining, by asking new members to connect LinkedIn, GitHub or a work email, and show which one is connected', 'Contract + Legitimate interest (Art. 6.1.b, 6.1.f)'],
              ['Share your phone number or contact email with a connection who asks for it, only as your Contact Sharing settings allow', 'Consent (Art. 6.1.a)'],
              ['Send transactional emails (OTP, receipts, deletion warnings)', 'Contract (Art. 6.1.b)'],
              ['Process payments and prevent fraud', 'Contract + Legitimate interest (Art. 6.1.b, 6.1.f)'],
              ['Analyse aggregate platform usage to improve the product', 'Legitimate interest (Art. 6.1.f)'],
              ['Analytics tracking (Google Analytics), only with consent', 'Consent (Art. 6.1.a)'],
              ['Send marketing emails, only with consent', 'Consent (Art. 6.1.a)'],
              ['Comply with legal obligations', 'Legal obligation (Art. 6.1.c)'],
            ].map(([p, b]) => (
              <tr key={p} className="border-b border-[var(--border)]">
                <td className="py-2 pr-4">{p}</td>
                <td className="py-2">{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="4. Cookies and tracking">
        <p>We use a cookie (<code>byn_consent</code>) to store your cookie preference. If you accept analytics cookies, we load Google Analytics (G-5NQDBYG4CJ) which sets its own cookies and collects anonymised usage data: pages viewed, and which product steps are completed (for example requesting a sign-up link, finishing onboarding, connecting, or sending a message). These events never include your name, email address, account ID or message content. You can withdraw consent at any time using the &ldquo;Cookie settings&rdquo; link in the site footer.</p>
        <p>Separately, our network provider Cloudflare measures aggregated page views and page-load performance with Cloudflare Web Analytics. It sets no cookies, uses no local storage and does not build visitor profiles, so it runs without the consent banner.</p>
        <p>We do not use advertising cookies, tracking pixels on our website, or third-party retargeting. Brevo, which sends our emails, counts when emails are opened and links in them are clicked. We have set it to count these anonymously, without linking them to you.</p>
      </Section>

      <Section title="5. Who we share your data with">
        <p>We share data only with the vendors listed below, each under a data processing agreement:</p>
        <ul>
          <li><strong>Supabase</strong> (database hosting, EU/US region): stores all user data.</li>
          <li><strong>Cloudinary</strong> (media storage): stores profile photos and pictures sent in chats.</li>
          <li><strong>Brevo</strong> (transactional email): sends OTP, receipts, and system emails.</li>
          <li><strong>Razorpay</strong> (payments, India): processes premium subscriptions.</li>
          <li><strong>Expo</strong> (push notifications and app updates): delivers notifications and updates to our phone app.</li>
          <li><strong>Google Analytics</strong> (analytics, consent-gated): aggregated usage stats.</li>
          <li><strong>Cloudflare</strong> (network delivery and Cloudflare Web Analytics): cookieless, aggregated page-view and performance statistics.</li>
          <li><strong>Google Sign-In</strong> (optional): if you choose &ldquo;Sign in with Google&rdquo;, Google confirms your identity and shares your name, email address and whether that email is verified. We do not receive your Google password or access your Google account.</li>
          <li><strong>LinkedIn</strong> (optional): if you choose &ldquo;Continue with LinkedIn&rdquo; or &ldquo;Connect with LinkedIn&rdquo;, LinkedIn shares your LinkedIn account ID, name, email address, whether that email is confirmed, and photo. We do not receive your LinkedIn password, read your connections or post for you.</li>
          <li><strong>GitHub</strong> (optional): if you choose &ldquo;Continue with GitHub&rdquo;, GitHub shares your public profile, your email addresses and whether they are confirmed; we use only the main one. If you only connect GitHub from your profile, it shares just your public profile. We do not ask for your code or private repositories.</li>
          <li><strong>Railway</strong> (hosting): runs the application server.</li>
          <li><strong>Slack</strong> (our internal alerts): can tell our team when someone joins or sends feedback, with their name, email address and the feedback.</li>
        </ul>
        <p>We do not sell your personal data to any third party.</p>
        <p><strong>Why Now.</strong> For seven days after you connect with someone, each of you sees a short insight about the other. It can use the goal you chose, what you wrote about yourself, interests you share, and your company{'’'}s name and update. Only the two of you can open it. It is put together when one of you opens the conversation and is not stored on our servers. A copy is kept on the viewer{'’'}s device until it expires or they sign out. We count how often insights are used as daily totals, without recording who used them.</p>
        <p><strong>Contact details shared with other users.</strong> Your phone number and contact email are never shown on your profile. A user you are connected with (an active, unexpired connection) can ask for them in your conversation. What happens next depends on your setting:</p>
        <ul>
          <li><strong>Ask to Share</strong> (the default): nothing is shared until you approve the request. You choose each detail separately and can decline.</li>
          <li><strong>Auto-share</strong> (only if you turn it on): the details you enabled are shared automatically when a connection asks. Anything you did not enable stays private until you approve it.</li>
        </ul>
        <p>Only the person you shared with can see a shared detail, inside that conversation, and only while the connection lasts and neither of you has blocked the other. If you change or remove a detail in your settings, everyone you shared it with sees the change. Removing it withdraws it from everyone you shared it with. Bear in mind that they may already have copied or saved a detail you shared; we cannot take it back from them.</p>
      </Section>

      <Section title="6. Your rights">
        <p>Depending on your location, you have the following rights:</p>
        <ul>
          <li><strong>Access:</strong> email {CONTACT_EMAIL} and we will send you a copy of your data.</li>
          <li><strong>Erasure:</strong> delete your account at <em>Profile → Account → Delete account</em>. This takes effect immediately and cannot be undone. <a href="/delete-account" className="text-[var(--primary)]">See all the ways to delete it</a>. Section 7 lists what is erased and the records we keep.</li>
          <li><strong>Rectification:</strong> update your profile at any time from the Edit Profile screen, and your phone number, contact email and sharing mode from <em>Profile → Contact Sharing</em>.</li>
          <li><strong>Portability:</strong> we provide your data as a structured JSON file.</li>
          <li><strong>Withdraw consent:</strong> toggle analytics cookies off at any time.</li>
          <li><strong>Do Not Sell (CCPA):</strong> we do not sell personal information. California residents may still record an opt-out by emailing {CONTACT_EMAIL}.</li>
          <li><strong>Complaint:</strong> you may lodge a complaint with your local data protection authority.</li>
        </ul>
        <p>To exercise any right, email <a href={`mailto:${CONTACT_EMAIL}`} className="text-[var(--primary)]">{CONTACT_EMAIL}</a>. We respond within 30 days.</p>
      </Section>

      <Section title="7. Data retention">
        <p>We keep your data for as long as your account is active. Accounts inactive for more than 18 months will receive a 30-day deletion warning by email. If you do not log in within that period, your account is deleted in the same way as if you had deleted it yourself, as described below.</p>
        <p>If you report part of a Why Now insight, we keep the report (who made it, who it is about, and what was wrong) for 30 days, then delete it. It is also deleted if either account is deleted.</p>
        <p>Your phone number and contact email are kept until you remove them in Contact Sharing settings or delete your account. Records of contact requests (which details were asked for and shared, never the details themselves) are kept while the conversation exists. They are deleted if either of you blocks the other or deletes their account.</p>
        <p>Your LinkedIn, GitHub and work email data is kept until you disconnect it in <em>Profile → Connected accounts</em> or delete your account. If you had to connect one to join, you keep at least one connected for as long as you are a member.</p>
        <p>When you delete your account, we immediately erase your name, email address, photos, bio, location, skills, work and education history, contact details, connected accounts, the messages you sent and your Circle posts. We keep:</p>
        <ul>
          <li>reports made by you or about you, as evidence for safety decisions. A report about a Circle post can quote part of that post;</li>
          <li>a record that the account existed and was deleted, which can still include your goal and account dates;</li>
          <li>your past connections, and reviews you gave or received, without your name;</li>
          <li>Circles you created, and feedback you sent us;</li>
          <li>notifications other members already received about you, which can still show your name;</li>
          <li>messages other people sent you, which stay in their conversations without your name.</li>
        </ul>
        <p>Payment records may be kept for up to 7 years to comply with financial regulations.</p>
      </Section>

      <Section title="8. Security">
        <p>Passwords are hashed with bcrypt (cost factor 12). Connections use HTTPS/TLS. API endpoints are rate-limited. We conduct security reviews before major releases. Despite these measures, no system is 100% secure. Please use a strong, unique password.</p>
      </Section>

      <Section title="9. Children">
        <p>BYN is not directed at children under 18. We do not knowingly collect data from anyone under 18. If you believe we have collected data from a minor, contact us immediately at {CONTACT_EMAIL}.</p>
      </Section>

      <Section title="10. Changes to this policy">
        <p>We will notify you of material changes by email or in-app notice at least 14 days before they take effect. Continued use after that date constitutes acceptance.</p>
      </Section>

      <Section title="11. Contact">
        <p>Privacy enquiries: <a href={`mailto:${CONTACT_EMAIL}`} className="text-[var(--primary)]">{CONTACT_EMAIL}</a><br />General support: <a href="mailto:support@buildyournetwork.online" className="text-[var(--primary)]">support@buildyournetwork.online</a></p>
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
