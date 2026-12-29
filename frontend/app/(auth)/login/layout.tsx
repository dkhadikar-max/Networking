import { connection } from 'next/server';

// Rendered per request, so the form and its buttons are in the first HTML. The page reads the address bar
// (useSearchParams), and prerendering it would send a spinner instead.
export default async function Layout({ children }: { children: React.ReactNode }) {
  await connection();
  return children;
}
