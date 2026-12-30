'use client';

import { Suspense, useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { apiPost, apiGet } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { track } from '@/lib/analytics';
import { isAndroidApp } from '@/lib/androidApp';
import NotInApp from '@/components/public/NotInApp';
import { parseUpgradeSource, type UpgradeSource } from '@/lib/upgrade';
import type { User } from '@/lib/types';
import {
  IconFeatureBoost,
  IconFeatureReveal,
  IconFeaturePriority,
  IconFeatureSpotlight,
  IconFeatureRadius,
} from '@/components/ui/BynIcons';

type PlanKey = 'monthly' | 'quarterly';
type CurrencyKey = 'INR' | 'USD';

type Config = {
  key_id: string;
  enabled: boolean;
  plans: {
    monthly:   { INR: { amount: number; label: string }; USD: { amount: number; label: string } };
    quarterly: { INR: { amount: number; label: string }; USD: { amount: number; label: string } };
  };
};

type RazorpayResponse = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => { open(): void };
  }
}

function loadRazorpay(): Promise<boolean> {
  return new Promise(resolve => {
    if (typeof window !== 'undefined' && window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload  = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

const FEATURES = [
  { icon: <IconFeatureReveal size={20} className="text-[#157A6E]" />, text: 'See everyone who wants to connect with you', sub: 'connect back and you can chat right away' },
  { icon: <IconFeaturePriority size={20} className="text-[#F4A259]" />, text: '20 priority messages a month', sub: 'reach Circle posters before you connect (3 on free)' },
  { icon: <IconFeatureRadius size={20} className="text-[#157A6E]" />, text: 'Search within 25, 50 or 100 km', sub: 'free searches within 200 km' },
  { icon: <IconFeatureSpotlight size={20} className="text-[#157A6E]" />, text: 'Priority badge on your Discover card', sub: 'only Premium members have it' },
  { icon: <IconFeatureBoost size={20} className="text-[#F4A259]" />, text: '200 connects a day', sub: '30 on free' },
];

// The headline picks up from whatever the person was trying to do.
const HERO: Record<UpgradeSource | 'default', { title: string; body: string }> = {
  likes:          { title: 'See who wants to connect with you', body: 'Connect back and you can start talking right away.' },
  daily_limit:    { title: 'Keep connecting today', body: 'Go from 30 connects a day to 200, and see who already wants to connect with you.' },
  priority_quota: { title: 'Send more priority messages', body: 'Go from 3 a month to 20.' },
  radius:         { title: 'Find people near you', body: 'Search within 25, 50 or 100 km of your profile location.' },
  profile:        { title: 'Get more from BYN', body: 'See who wants to connect with you, and send more priority messages.' },
  default:        { title: 'Get more from BYN', body: 'See who wants to connect with you, and send more priority messages.' },
};

export default function UpgradePage() {
  return <Suspense fallback={null}><UpgradeInner /></Suspense>;
}

function UpgradeInner() {
  const router  = useRouter();
  const { user, setUser } = useAuth();
  const toast   = useToast();
  const from    = parseUpgradeSource(useSearchParams().get('from'));
  const source  = from ?? 'direct';
  const hero    = HERO[from ?? 'default'];

  const [config, setConfig]   = useState<Config | null>(null);
  const [plan, setPlan]       = useState<PlanKey>('quarterly');
  const [currency, setCurrency] = useState<CurrencyKey>('INR');
  const [paying, setPaying]   = useState(false);
  const [interested, setInterested] = useState(false);
  const [notifying, setNotifying]   = useState(false);

  // is_premium is legacy/cosmetic only (backend locked spec, 2026-09-04) —
  // premium alone is now expiry-computed server-side (server.js clean()),
  // so trusting the frozen is_premium flag too would show "Premium" forever
  // for anyone whose is_premium was set true by the old referral-reward
  // code, even after their real entitlement expires.
  const isPremium = !!user?.premium;

  useEffect(() => { if (!isPremium) track('upgrade_view', { source }); }, [isPremium, source]);

  useEffect(() => {
    apiGet<Config>('/api/payments/config').then(setConfig).catch(() => {});
  }, []);

  // Checkout is off, or this is the Android app: the page collects interest instead of taking money.
  const onSale = config?.enabled !== false && !(config && isAndroidApp());
  const busy   = paying || notifying || !config;

  useEffect(() => {
    if (onSale || isPremium) return;
    apiGet<{ interested: boolean }>('/api/premium-interest')
      .then(r => { if (r.interested) setInterested(true); })
      .catch(() => {}); // the button still works, and pressing it twice is harmless
  }, [onSale, isPremium]);

  async function handleNotify() {
    setNotifying(true);
    try {
      await apiPost('/api/premium-interest', { plan, currency });
      track('premium_notify_me', { source, plan, currency });
      setInterested(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save that. Please try again.', 'error');
    } finally {
      setNotifying(false);
    }
  }

  async function handleUpgrade() {
    if (!config?.enabled || isAndroidApp()) return;
    setPaying(true);
    track('checkout_start', { source, plan, currency });
    let payment_token = '';
    try {
      // Step 1: get short-lived payment-scoped token
      const session = await apiPost<{ payment_token: string }>('/api/payments/session', {});
      payment_token = session.payment_token;

      // Step 2: create Razorpay order
      const orderRes = await fetch('/api/payments/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${payment_token}` },
        credentials: 'include',
        body: JSON.stringify({ plan, currency }),
      });
      if (!orderRes.ok) {
        const err = await orderRes.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error || 'Could not create order');
      }
      const order = await orderRes.json() as { order_id: string; amount: number; currency: string; label: string };

      // Step 3: load Razorpay SDK
      const loaded = await loadRazorpay();
      if (!loaded) throw new Error('Couldn’t load the payment page. Check your connection');

      // Step 4: open checkout
      const rzp = new window.Razorpay({
        key:         config.key_id,
        amount:      order.amount,
        currency:    order.currency,
        name:        'Build Your Network',
        description: `BYN Premium: ${order.label}`,
        order_id:    order.order_id,
        prefill:     { name: user?.name ?? '', email: (user as User & { email?: string })?.email ?? '' },
        theme:       { color: '#157A6E' },
        handler: async (response: RazorpayResponse) => {
          try {
            const verRes = await fetch('/api/payments/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${payment_token}` },
              credentials: 'include',
              body: JSON.stringify({ ...response, plan }),
            });
            const verified = await verRes.json() as { ok?: boolean; error?: string };
            if (verified.ok) {
              track('premium_purchase', { source, plan, currency });
              if (user) setUser({ ...user, premium: true, is_premium: true });
              toast('Welcome to BYN Premium', 'success');
              router.replace('/profile');
            } else {
              track('checkout_failed', { source, stage: 'verify' });
              toast(verified.error || 'Payment verification failed', 'error');
              setPaying(false);
            }
          } catch {
            toast('Verification failed. Contact support@buildyournetwork.online', 'error');
            setPaying(false);
          }
        },
        modal: { ondismiss: () => { track('checkout_dismissed', { source, plan, currency }); setPaying(false); } },
      });
      rzp.open();
    } catch (e) {
      track('checkout_failed', { source, stage: 'order' });
      toast(e instanceof Error ? e.message : 'Payment failed', 'error');
      setPaying(false);
    }
  }

  const selectedPrice = config?.plans[plan][currency];
  // Worked out from the live prices so the claim can't drift from them (it said
  // "save 25%" while the real saving was 20% in INR and 32% in USD).
  const monthlyAmt = config?.plans.monthly[currency].amount ?? 0;
  const quarterAmt = config?.plans.quarterly[currency].amount ?? 0;
  const savePct    = monthlyAmt ? Math.round((1 - quarterAmt / (monthlyAmt * 3)) * 100) : 0;
  const perMonth   = `${currency === 'INR' ? '₹' : '$'}${Math.round(quarterAmt / 300)}`;

  return (
    <div style={{ flex: 1, overflowY: 'auto', paddingBottom: 40 }}>
      <div style={{ maxWidth: 480, margin: '0 auto', padding: '0 16px' }}>

        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12,
          padding: '16px 0 12px', borderBottom: '1px solid var(--border)',
          marginBottom: 20, position: 'sticky', top: 0, zIndex: 10,
          background: 'var(--bg)', backdropFilter: 'blur(12px)',
        }}>
          <button
            onClick={() => router.back()}
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px 8px 4px 0', color: 'var(--text-soft)', fontSize: 22, lineHeight: 1, flexShrink: 0 }}
          >
            ←
          </button>
          <h1 style={{ fontSize: 20, fontWeight: 800, color: 'var(--text)', margin: 0, letterSpacing: '-0.3px' }}>
            Go Premium
          </h1>
        </div>

        {isPremium ? (
          /* -- Already premium -- */
          <div style={{ textAlign: 'center', padding: '40px 24px' }}>
            <h2 style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', marginBottom: 8, letterSpacing: '-0.3px' }}>
              You&apos;re Premium
            </h2>
            <p style={{ fontSize: 14, color: 'var(--text-soft)', lineHeight: 1.6, marginBottom: 28 }}>
              All premium features are active on your account.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 32 }}>
              {FEATURES.map(f => (
                <div key={f.text} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderRadius: 12, background: 'white', border: '1px solid var(--border)' }}>
                  <span style={{ fontSize: 20 }}>{f.icon}</span>
                  <div style={{ textAlign: 'left' }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{f.text}</div>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>{f.sub}</div>
                  </div>
                  <span style={{ marginLeft: 'auto', color: 'var(--primary)', fontSize: 16 }}>✓</span>
                </div>
              ))}
            </div>
            <button
              onClick={() => router.back()}
              style={{ padding: '13px 32px', borderRadius: 12, background: 'var(--sur2)', border: '1.5px solid var(--border)', color: 'var(--text)', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
            >
              Back to profile
            </button>
          </div>
        ) : (
          /* -- Upgrade flow -- */
          <>
            {/* Hero */}
            <div style={{ textAlign: 'center', marginBottom: 24 }}>
              <h2 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text)', marginBottom: 8, letterSpacing: '-0.4px' }}>
                {hero.title}
              </h2>
              <p style={{ fontSize: 14, color: 'var(--text-soft)', lineHeight: 1.55 }}>
                {hero.body}
              </p>
            </div>

            {/* Features */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 28 }}>
              {FEATURES.map(f => (
                <div key={f.text} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 12, background: 'white', border: '1px solid var(--border)', boxShadow: '0 1px 4px rgba(15,23,42,0.04)' }}>
                  <span style={{ fontSize: 20, flexShrink: 0 }}>{f.icon}</span>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text)' }}>{f.text}</div>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>{f.sub}</div>
                  </div>
                </div>
              ))}
            </div>

            <NotInApp>
            {/* Currency toggle */}
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}>
              <div style={{ display: 'flex', background: 'var(--sur2)', borderRadius: 10, padding: 3, gap: 2, border: '1px solid var(--border)' }}>
                {(['INR', 'USD'] as CurrencyKey[]).map(c => (
                  <button
                    key={c}
                    onClick={() => setCurrency(c)}
                    style={{
                      padding: '7px 20px', borderRadius: 8, fontSize: 13, fontWeight: 700,
                      border: 'none', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s',
                      background: currency === c ? 'white' : 'transparent',
                      color: currency === c ? 'var(--text)' : 'var(--muted)',
                      boxShadow: currency === c ? '0 1px 4px rgba(15,23,42,0.10)' : 'none',
                    }}
                  >
                    {c === 'INR' ? '₹ INR' : '$ USD'}
                  </button>
                ))}
              </div>
            </div>

            {/* Plan cards */}
            <div style={{ display: 'flex', gap: 10, marginBottom: 24 }}>
              {(['monthly', 'quarterly'] as PlanKey[]).map(p => {
                const price = config?.plans[p][currency];
                const active = plan === p;
                return (
                  <button
                    key={p}
                    onClick={() => setPlan(p)}
                    style={{
                      flex: 1, padding: '16px 12px', borderRadius: 16, cursor: 'pointer',
                      border: active ? '2px solid var(--primary)' : '1.5px solid var(--border)',
                      background: active ? 'linear-gradient(135deg,rgba(21,122,110,0.07),rgba(29,183,166,0.04))' : 'white',
                      fontFamily: 'inherit', textAlign: 'center', position: 'relative',
                      transition: 'all 0.15s',
                    }}
                  >
                    {p === 'quarterly' && savePct > 0 && (
                      <div style={{
                        position: 'absolute', top: -10, left: '50%', transform: 'translateX(-50%)',
                        background: 'linear-gradient(135deg, #F4A259, #EA580C)', color: 'white', fontSize: 10, fontWeight: 800,
                        padding: '3px 10px', borderRadius: 99, letterSpacing: '0.4px', whiteSpace: 'nowrap',
                        boxShadow: '0 2px 8px rgba(244,162,89,0.4)',
                        display: 'flex', alignItems: 'center', gap: 4,
                      }}>
                        <span>SAVE {savePct}%</span>
                        <span style={{ opacity: 0.85, fontSize: 9 }}>· BEST VALUE</span>
                      </div>
                    )}
                    <div style={{ fontSize: 13, fontWeight: 700, color: active ? 'var(--primary)' : 'var(--text-soft)', marginBottom: 6, textTransform: 'capitalize' }}>
                      {p}
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--text)', letterSpacing: '-0.5px' }}>
                      {price?.label ?? '…'}
                    </div>
                    {p === 'quarterly' && quarterAmt > 0 && (
                      <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>about {perMonth} a month</div>
                    )}
                  </button>
                );
              })}
            </div>

            </NotInApp>

            {/* CTA */}
            {!onSale && interested ? (
              <div role="status" style={{ padding: '16px', borderRadius: 14, textAlign: 'center', background: 'rgba(21,122,110,0.07)', border: '1.5px solid var(--primary)' }}>
                <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--text)' }}>You&apos;re on the list</div>
                <div style={{ fontSize: 13, color: 'var(--text-soft)', marginTop: 4, lineHeight: 1.5 }}>We&apos;ll email you when Premium opens.</div>
              </div>
            ) : (
              <button
                onClick={onSale ? handleUpgrade : handleNotify}
                disabled={busy}
                style={{
                  width: '100%', padding: '16px', borderRadius: 14,
                  background: busy ? 'var(--border)' : 'linear-gradient(135deg, var(--primary), var(--primary-2))',
                  color: 'white', border: 'none', fontSize: 16, fontWeight: 800,
                  cursor: busy ? 'not-allowed' : 'pointer',
                  boxShadow: busy ? 'none' : '0 8px 24px rgba(21,122,110,0.3)',
                  fontFamily: 'inherit', transition: 'all 0.15s', letterSpacing: '-0.2px',
                }}
              >
                {!onSale ? (notifying ? 'Saving…' : 'Notify me') : paying ? 'Opening payment…' : `Upgrade for ${selectedPrice?.label ?? '…'}`}
              </button>
            )}

            <p style={{ textAlign: 'center', fontSize: 12, color: 'var(--muted)', marginTop: 12, lineHeight: 1.5 }}>
              {onSale ? 'One payment through Razorpay. It does not renew by itself.' : 'Premium is opening soon. You won’t be charged now.'}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
