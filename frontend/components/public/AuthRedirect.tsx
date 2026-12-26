'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';

/** Sends signed-in members from the homepage to Discover. Add ?noredirect to stay. */
export default function AuthRedirect() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (window.location.search.includes('noredirect')) return;
    if (!loading && user?.email_verified && user.onboarding_stage === 'complete') {
      // Don't auto-redirect offline dev mock user so the landing page can be developed & tested
      if (process.env.NODE_ENV !== 'development' || !user.id?.startsWith('user-founder')) {
        router.replace('/discover');
      }
    }
  }, [user, loading, router]);

  return null;
}
