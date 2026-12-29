import { Figtree } from 'next/font/google';

// Public pages only. Signed-in screens keep the fonts from the root layout.
const figtree = Figtree({ variable: '--font-figtree', subsets: ['latin'], display: 'swap' });

export const pubClass = `pub ${figtree.variable}`;
