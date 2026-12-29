'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { thingsLeft } from '@/lib/profileTodo';
import {
  IconDiscover,
  IconCircles,
  IconChat,
  IconConnections,
  IconProfile,
} from '@/components/ui/BynIcons';

const TABS = [
  {
    href: '/discover',
    label: 'Discover',
    icon: (active: boolean) => <IconDiscover size={20} active={active} />,
  },
  {
    href: '/circles',
    label: 'Circles',
    icon: (active: boolean) => <IconCircles size={20} active={active} />,
  },
  {
    href: '/chat',
    label: 'Chats',
    icon: (active: boolean) => <IconChat size={20} active={active} />,
  },
  {
    href: '/likes',
    label: 'Connect',
    icon: (active: boolean) => <IconConnections size={20} active={active} />,
  },
  {
    href: '/profile',
    label: 'Profile',
    icon: (active: boolean) => <IconProfile size={20} active={active} />,
  },
];

export default function BottomNav() {
  const path = usePathname();
  const { user } = useAuth();
  const unfinished = !!user && thingsLeft(user) > 0;

  // Hide the tab bar inside an open conversation — matches standard chat UX
  // and frees up space for the message input above the mobile keyboard.
  if (/^\/chat\/[^/]+/.test(path)) return null;

  return (
    <nav className="bottom-nav">
      {TABS.map(tab => {
        // /profile/<id> is somebody else's page, so it isn't the member's own Profile tab.
        const active = tab.href === '/profile' ? path === '/profile' : path.startsWith(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={`nav-item${active ? ' active' : ''}`}
          >
            <span className="nav-icon">
              {tab.icon(active)}
              {tab.href === '/profile' && unfinished && <span className="nav-dot" />}
            </span>
            <span>{tab.label}{tab.href === '/profile' && unfinished && <span className="sr-only">, not finished</span>}</span>
          </Link>
        );
      })}
    </nav>
  );
}
