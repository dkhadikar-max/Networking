// Every route into /upgrade goes through here, so each sale can be traced back
// to the moment that prompted it (?from=).
import { track } from '@/lib/analytics';

export const UPGRADE_SOURCES = ['likes', 'daily_limit', 'priority_quota', 'radius', 'profile'] as const;
export type UpgradeSource = typeof UPGRADE_SOURCES[number];

export function goToUpgrade(router: { push(href: string): void }, source: UpgradeSource): void {
  track('upgrade_click', { source });
  router.push(`/upgrade?from=${source}`);
}

export function parseUpgradeSource(value: string | null): UpgradeSource | null {
  return UPGRADE_SOURCES.find(s => s === value) ?? null;
}
