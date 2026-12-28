import { notFound } from 'next/navigation';
import PublicPage, { Crumbs } from '@/components/public/PublicPage';
import type { Metadata } from 'next';
import { APP_URL, APP_NAME } from '@/lib/seo/data';
import { buildMetadata } from '@/lib/seo/metadata';
import { jsonLd, webPageSchema, discussionPostSchema } from '@/lib/seo/schema';

// Public Circles teaser page — Phase 2 of the locked exposure policy (see
// migrations/018_circles_public_indexing.sql). Renders ONLY the sanitized
// excerpt the backend returns; the full post, replies, and any counts never
// reach this page at all — there's nothing here to accidentally leak.
//
// 410 (revoked posts) never reaches this component: frontend/proxy.ts
// intercepts /c/:id before rendering and short-circuits those directly,
// since Next's notFound() can only ever produce a 404 (see node_modules/
// next/dist/docs/01-app/03-api-reference/04-functions/not-found.md). The
// fallback to notFound() below on any non-ok response is defensive only.

interface Props { params: Promise<{ id: string }> }

interface PublicPost {
  id: string;
  excerpt: string;
  tags: string[];
  group_name: string;
  author_first_name: string | null;
  created_at: string;
}

const BACKEND_URL = process.env.BACKEND_URL ?? 'https://adequate-dedication-production-69aa.up.railway.app';

async function fetchPublicPost(id: string): Promise<PublicPost | null> {
  const res = await fetch(`${BACKEND_URL}/api/circles/public/${encodeURIComponent(id)}`, {
    next: { revalidate: 300 }, // matches the backend's own Cache-Control: max-age=300
  });
  if (!res.ok) return null;
  return res.json();
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const post = await fetchPublicPost(id);
  if (!post) return {};
  const title = post.excerpt.length > 65 ? post.excerpt.slice(0, 62) + '…' : post.excerpt;
  return buildMetadata({
    title,
    description: `Posted in ${post.group_name} on ${APP_NAME}. ${post.excerpt}`,
    canonical: `/c/${id}`,
    keywords: post.tags,
  });
}

export default async function CirclePostPage({ params }: Props) {
  const { id } = await params;
  const post = await fetchPublicPost(id);
  if (!post) notFound();

  const url = `${APP_URL}/c/${id}`;
  const dateLabel = new Date(post.created_at).toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' });
  const authorLabel = post.author_first_name || 'a member';

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(
        webPageSchema(post.excerpt, url, `A post from ${post.group_name} on ${APP_NAME}.`, [
          { name: 'Circles', url: `${APP_URL}/c` },
          { name: post.group_name, url },
        ])
      ) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(discussionPostSchema({
        excerpt: post.excerpt, url, groupName: post.group_name, tags: post.tags,
        createdAt: post.created_at, authorFirstName: post.author_first_name,
      })) }} />

      <PublicPage>
        <article className="pub-section">
          <div className="pub-wrap">
            <div className="pub-narrow">
              <Crumbs items={[{ label: 'Circles', href: '/c' }, { label: post.group_name, href: `/c/${id}` }]} />
              <h1 className="circle-post">{post.excerpt}</h1>
              <p className="circle-meta">
                Posted by {authorLabel} in <strong>{post.group_name}</strong> on <time dateTime={post.created_at}>{dateLabel}</time>{post.tags.length > 0 && `, about ${post.tags[0]}`}
              </p>
              <h2 className="pub-h2" style={{ marginTop: 56 }}>Continue the conversation</h2>
              <p className="pub-text" style={{ marginBottom: 24 }}>This is a preview. Join free to read the full post and get in touch with the author.</p>
              <a href={`/circles?post=${encodeURIComponent(id)}`} className="pub-btn">Open in {APP_NAME}</a>
            </div>
          </div>
        </article>
      </PublicPage>
    </>
  );
}
