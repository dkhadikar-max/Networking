'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { apiGet, apiPost } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useProfileDrawer } from '@/context/ProfileDrawerContext';
import { useToast } from '@/components/ui/Toast';
import type { User } from '@/lib/types';

// Opens someone's profile over the page, so the feed behind it keeps its place.
export function useOpenMember() {
  const { openProfile, closeProfile } = useProfileDrawer();
  const { user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  return useCallback(async (id: string) => {
    if (id === user?.id) { router.push('/profile'); return; }
    try {
      const member = await apiGet<User>(`/api/profiles/${id}`);
      openProfile(member, member.is_connected ? {} : {
        onConnect: async () => {
          try {
            const r = await apiPost<{ match?: boolean }>('/api/connect', { userId: id });
            toast(r.match ? 'You’re connected' : 'Interest sent. You’ll hear if they connect back', 'success');
            closeProfile();
          } catch (e) {
            toast(e instanceof Error ? e.message : 'Failed to connect', 'error');
          }
        },
      });
    } catch {
      toast('Could not open this profile', 'error');
    }
  }, [user?.id, openProfile, closeProfile, router, toast]);
}
