import PublicPage from '@/components/public/PublicPage';

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <PublicPage>
      <div className="pub-wrap legal">{children}</div>
    </PublicPage>
  );
}
