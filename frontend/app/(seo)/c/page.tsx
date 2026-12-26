import Link from 'next/link';
import PublicPage, { Crumbs } from '@/components/public/PublicPage';
import type { Metadata } from 'next';
import { APP_URL, APP_NAME } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { webPageSchema, circleItemListSchema } from '@/lib/seo/schema';

// Public Circles discovery index — Phase 3. Lists ONLY posts that passed
// the Phase 1 indexed_at gate (via the backend's own live re-verification,
// not a blind trust of that column — see server.js GET /api/circles/
// public-index). This is the crawl path INTO every /c/[id] page: without
// an index like this, individual post pages are only reachable via the
// sitemap, which crawlers treat as a weaker discovery signal than real
// internal links.

interface PublicCirclePost {
  id: string;
  excerpt: string;
  tags: string[];
  group_name: string;
  author_first_name: string | null;
  created_at: string;
}

const BACKEND_URL = process.env.BACKEND_URL ?? 'https://adequate-dedication-production-69aa.up.railway.app';
export const revalidate = 300; // matches the backend's own Cache-Control: max-age=300

async function fetchIndex(): Promise<PublicCirclePost[]> {
  try {
    const res = await fetch(`${BACKEND_URL}/api/circles/public-index?limit=200`, {
      next: { revalidate: 300 },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.posts) ? data.posts : [];
  } catch {
    return [];
  }
}

export async function generateMetadata(): Promise<Metadata> {
  return buildMetadata({
    title: 'Public Circles — Real Conversations from Builders',
    description: `Browse public posts from ${APP_NAME}'s Circles — builders sharing what they're working on, hiring for, and looking to collaborate on. Join to reply and connect.`,
    canonical: '/c',
    keywords: ['circles', 'builder community', 'startup community', 'founder conversations'],
  });
}

export default async function CirclesIndexPage() {
  const posts = await fetchIndex();

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(
        webPageSchema('Public Circles', `${APP_URL}/c`, `Public posts from ${APP_NAME}'s Circles.`, [{ name: 'Circles', url: `${APP_URL}/c` }])
      ) }} />
      {posts.length > 0 && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(
          circleItemListSchema(posts.map(p => ({ url: `${APP_URL}/c/${p.id}`, excerpt: p.excerpt })))
        ) }} />
      )}

      <PublicPage>
        <section className="pub-section">
          <div className="pub-wrap">
            <div className="pub-narrow">
              <Crumbs items={[{ label: 'Circles', href: '/c' }]} />
              <h1 className="pub-h1">Public Circles</h1>
              <p className="pub-text">Circles are groups around one topic. These are posts from {APP_NAME} members about what they&apos;re building, hiring for and need help with. Join free to reply.</p>
              <div className="circle-list">
                {posts.length === 0 ? (
                  <p className="circle-empty">No public posts right now. Join free to see the Circles inside {APP_NAME}.</p>
                ) : posts.map(post => (
                  <Link key={post.id} href={`/c/${post.id}`}>
                    <strong>{post.excerpt}</strong>
                    <p className="circle-meta">
                      {post.author_first_name ? `${post.author_first_name} in ` : 'In '}{post.group_name}{post.tags.length > 0 && `, about ${post.tags[0]}`}
                    </p>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </section>
      </PublicPage>
    </>
  );
}
