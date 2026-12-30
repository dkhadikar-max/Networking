import CookieSettingsLink from '@/components/ui/CookieSettingsLink';
import FeedbackWidget from '@/components/landing/FeedbackWidget';
import LogoMark from './LogoMark';

const EXPLORE = [
  { href: '/networking-for-founders', label: 'For founders' },
  { href: '/networking-for-entrepreneurs', label: 'For entrepreneurs' },
  { href: '/networking-for-freelancers', label: 'For freelancers' },
  { href: '/networking-for-investors', label: 'For investors' },
  { href: '/networking-for-creators', label: 'For creators' },
];
const COMPARE = [
  { href: '/linkedin-alternative', label: 'BYN vs LinkedIn' },
  { href: '/business-networking-app', label: 'Business networking app' },
  { href: '/startup-community-india', label: 'Startup community India' },
];

const SUPPORT = 'support@buildyournetwork.online';

export default function PublicFooter({ title = 'Say what you’re looking for.', body = 'It’s free to join and runs in your browser.' }: { title?: string; body?: string }) {
  return (
    <footer className="pub-footer">
      <div className="pub-wrap">
        <div className="pub-closing">
          <div>
            <h2 className="pub-h2">{title}</h2>
            <p>{body}</p>
          </div>
          <a href="/signup" className="pub-btn">Join free</a>
        </div>
        <div className="pub-footer-grid">
          <div className="pub-footer-about">
            <div className="pub-brand"><LogoMark size={34} /><span>Build Your Network</span></div>
            <p>Professional networking for people who know what they’re looking for, anywhere in the world.</p>
          </div>
          <nav aria-label="Who it’s for"><h3>Who it’s for</h3>{EXPLORE.map(l => <a key={l.href} href={l.href}>{l.label}</a>)}</nav>
          <nav aria-label="Learn more"><h3>Learn more</h3>{COMPARE.map(l => <a key={l.href} href={l.href}>{l.label}</a>)}</nav>
          <nav aria-label="Company">
            <h3>Company</h3>
            <a href="/about">About</a>
            <a href="/contact">Contact</a>
            <a href="/pricing">Pricing</a>
            <a href="/terms">Terms of Service</a>
            <a href="/privacy">Privacy Policy</a>
            <a href="/refund-policy">Refund Policy</a>
            <a href="/delete-account">Delete your account</a>
            <CookieSettingsLink />
          </nav>
        </div>
        <div className="pub-footer-end">
          <span>&copy; 2026 Build Your Network</span>
          <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>
          <FeedbackWidget />
        </div>
      </div>
    </footer>
  );
}
