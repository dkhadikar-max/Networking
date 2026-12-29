'use client';

import { Suspense, useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { apiPost } from '@/lib/api';
import { safeNext, withNext } from '@/lib/authRedirect';
import { track } from '@/lib/analytics';
import GoogleSignInButton from '@/components/auth/GoogleSignInButton';
import ContinueWithButton from '@/components/auth/ContinueWithButton';
import { NAMES, signInTripMessage } from '@/lib/connect';

const MAGIC_LINK_COOLDOWN_S = 60;

function magicLinkErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code;
  switch (code) {
    case 'COOLDOWN':           return 'Please wait before requesting another link';
    case 'TOO_MANY_ATTEMPTS':  return 'Too many attempts';
    case 'IP_BLOCKED':         return err instanceof Error ? err.message : 'Too many attempts';
    case 'EMAIL_SERVICE_DOWN': return 'We can’t send email right now. Please use one of the buttons above.';
    default:                   return err instanceof Error ? err.message : 'Failed to send link';
  }
}

function SignupInner() {
  const searchParams = useSearchParams();
  const next = searchParams.get('next');
  // Referral attribution — /r/:code (server.js) redirects to /app?ref=:code,
  // which next.config.ts's redirects() then forwards on to here as
  // /signup?ref=:code (Next.js passes incoming query values through a
  // redirect automatically — confirmed against the installed version's own
  // docs, not assumed). This is the ONLY entry point a referral link ever
  // uses, so capturing it here at signup-page load is sufficient — nothing
  // downstream needs it to survive further navigation. Server-side
  // (server.js) re-validates and sanitizes this regardless; no need to
  // duplicate that here.
  const refCode = searchParams.get('ref');
  // Arrived from "Sign in with Google" on /login with no account yet.
  const fromGoogle = searchParams.get('google') === '1';
  // Back from LinkedIn or GitHub: 'no_account' = tried to sign in without an account yet; anything else is a
  // problem to show.
  const triedWith = (['linkedin', 'github'] as const).find(p => searchParams.get(p) === 'no_account');

  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  // Honeypot — real users never see or fill this (see the off-screen input
  // below); a scripted signup that fills every field blind typically will.
  // Server rejects silently (server.js, /api/auth/magic-link/request) if
  // non-empty.
  const [companyWebsite, setCompanyWebsite] = useState('');

  // Canonical registration flow (locked spec): Basic Details (name + email)
  // -> Magic Link Verification -> Onboarding -> Active. Magic link is the
  // ONLY registration path now — password-based signup (/api/signup) was
  // retired server-side; there is no fallback form on this page anymore.
  // Email comes second: it depends on a message arriving.
  const [emailOpen, setEmailOpen] = useState(false);
  const [magicName, setMagicName] = useState('');
  const [magicEmail, setMagicEmail] = useState('');
  const [magicSubmitting, setMagicSubmitting] = useState(false);
  const [magicSent, setMagicSent] = useState(false);
  const [magicError, setMagicError] = useState(triedWith ? '' : signInTripMessage(searchParams));
  const [magicCooldown, setMagicCooldown] = useState(0);
  const magicCooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (magicCooldownRef.current) clearInterval(magicCooldownRef.current); }, []);

  function startMagicCooldown() {
    setMagicCooldown(MAGIC_LINK_COOLDOWN_S);
    if (magicCooldownRef.current) clearInterval(magicCooldownRef.current);
    magicCooldownRef.current = setInterval(() => {
      setMagicCooldown(s => {
        if (s <= 1) { if (magicCooldownRef.current) clearInterval(magicCooldownRef.current); return 0; }
        return s - 1;
      });
    }, 1000);
  }

  async function requestMagicLink() {
    if (magicCooldown > 0 || magicSubmitting) return;
    setMagicError(''); setMagicSubmitting(true);
    try {
      await apiPost('/api/auth/magic-link/request', {
        name: magicName, email: magicEmail, age_confirmed: true, company_website: companyWebsite,
        // Embedded in the emailed link itself (server.js validates
        // server-side too — this crosses an email round-trip, so client
        // validation alone isn't enough) so the CTA that brought this
        // visitor to signup survives all the way through.
        next: next ? safeNext(next) : undefined,
        // Referral attribution — see refCode above.
        ref_code: refCode || undefined,
      });
      setMagicSent(true);
      startMagicCooldown();
      track('sign_up_link_requested', { referred: Boolean(refCode) });
    } catch (err) {
      setMagicError(magicLinkErrorMessage(err));
      const code = (err as { code?: string })?.code;
      track('sign_up_link_failed', { code: code || 'unknown' });
      if (code === 'COOLDOWN') startMagicCooldown();
    } finally { setMagicSubmitting(false); }
  }

  function handleMagicLinkSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!magicName.trim()) { setMagicError('Please enter your name.'); return; }
    if (!consentGiven) { onConsentMissing(); return; }
    requestMagicLink();
  }

  const consentGiven = ageConfirmed && termsAccepted;
  function onConsentMissing() {
    setMagicError(!ageConfirmed ? 'Please confirm you are 18 or older.' : 'Please accept the Terms and Privacy Policy.');
    const box = document.getElementById(ageConfirmed ? 'signup-terms' : 'signup-age');
    box?.focus({ preventScroll: true });
    box?.scrollIntoView({ block: 'center' }); // clear of the cookie notice at the bottom
  }

  if (magicSent) {
    return (
      <>
        <h1 className="auth-title">Check your email</h1>
        <p className="auth-intro">
          We sent a sign-in link to <strong>{magicEmail}</strong>. It expires in 15 minutes and works once.
        </p>
        {magicError && <p className="auth-error" role="alert">{magicError}</p>}
        <button type="button" onClick={requestMagicLink} disabled={magicCooldown > 0 || magicSubmitting} className="auth-submit auth-quiet">
          {magicSubmitting ? 'Sending…' : magicCooldown > 0 ? `Resend in ${magicCooldown}s` : 'Resend link'}
        </button>
        <p className="auth-switch">
          Didn&apos;t get the email?{' '}
          <Link href={withNext(`/verify-magic?fallback=1&email=${encodeURIComponent(magicEmail)}`, next)}>Use verification code instead</Link>
        </p>
      </>
    );
  }

  return (
    <>
      <h1 className="auth-title">Create your account</h1>
      <p className="auth-intro">Free to join, with no card.</p>

      {(fromGoogle || triedWith) && (
        <p className="auth-notice">
          {triedWith
            ? `No account yet for that ${NAMES[triedWith]} account. Tick both boxes below, then continue with ${NAMES[triedWith]} to create one.`
            : 'No account yet for that Google address. Tick both boxes below, then continue with Google to create one.'}
        </p>
      )}

      {/* First, because they work without us sending an email. Each hides itself while switched off. */}
      <div className="auth-social">
        <GoogleSignInButton mode="signup" consentGiven={consentGiven} onConsentMissing={onConsentMissing} refCode={refCode} next={next} onError={setMagicError} text="continue_with" />
        <ContinueWithButton provider="linkedin" mode="signup" consentGiven={consentGiven} onConsentMissing={onConsentMissing} refCode={refCode} next={next} onError={setMagicError} />
        <ContinueWithButton provider="github" mode="signup" consentGiven={consentGiven} onConsentMissing={onConsentMissing} refCode={refCode} next={next} onError={setMagicError} />
      </div>
      {!emailOpen && (
        <button type="button" className="auth-submit auth-quiet" onClick={() => setEmailOpen(true)}>Use email instead</button>
      )}
      {emailOpen && <form onSubmit={handleMagicLinkSubmit} noValidate>
        {/* Honeypot — positioned off-screen rather than display:none (some
            scrapers skip display:none fields), not tab-reachable, no label
            a screen reader would announce as a real field.
            `name` is deliberately NOT "company_website" (or "company",
            "organization", "website", "url", etc.) — that was the actual
            bug: Chrome/password-manager autofill matches an input's `name`
            (and autocomplete token) against known field categories
            regardless of CSS visibility, so a real user with a saved
            "Company"/organization profile got this hidden field silently
            filled in and their genuine signup rejected as "Invalid signup
            request". The value posted to the API is still keyed
            `company_website` (see requestMagicLink above) — only the DOM
            attribute autofill actually reads has changed. */}
        <input
          type="text"
          name="bx_hp_9f2"
          value={companyWebsite}
          onChange={e => setCompanyWebsite(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }}
        />
        <div className="auth-field">
          <label htmlFor="signup-name">Full name</label>
          <input type="text" id="signup-name" value={magicName} onChange={e => setMagicName(e.target.value)} autoComplete="name" required />
        </div>
        <div className="auth-field">
          <label htmlFor="signup-email">Email</label>
          <input type="email" id="signup-email" value={magicEmail} onChange={e => setMagicEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required />
        </div>

        <button type="submit" disabled={magicSubmitting || magicCooldown > 0} className="auth-submit">
          {magicSubmitting ? 'Sending…' : 'Email me a link'}
        </button>
      </form>}

      {/* Below every way to join, and they apply to all of them. Pressing one too early brings the person here. */}
      <div className="auth-consent">
        <label htmlFor="signup-age" className="auth-check">
          <input type="checkbox" id="signup-age" checked={ageConfirmed} onChange={e => { setAgeConfirmed(e.target.checked); setMagicError(''); }} />
          <span>I confirm I am at least 18 years old</span>
        </label>
        <label htmlFor="signup-terms" className="auth-check">
          <input type="checkbox" id="signup-terms" checked={termsAccepted} onChange={e => { setTermsAccepted(e.target.checked); setMagicError(''); }} />
          <span>
            I agree to the{' '}
            <a href="/terms" target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>Terms of Service</a>
            {' '}and{' '}
            <a href="/privacy" target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>Privacy Policy</a>
          </span>
        </label>
      </div>
      {magicError && <p className="auth-error" role="alert">{magicError}</p>}

      <p className="auth-switch">Already have an account? <Link href={withNext('/login', next)}>Log in</Link></p>
    </>
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="auth-loading" role="status" aria-label="Loading"><span /></div>}>
      <SignupInner />
    </Suspense>
  );
}
