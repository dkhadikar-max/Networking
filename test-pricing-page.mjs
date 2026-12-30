// The public pricing page must show what members are charged, and reviewers must be able to find both pages.
// Standalone script (repo convention); exit code 1 if any check failed. No server or database.
import fs from 'node:fs';

const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
let pass = 0, fail = 0;
const check = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${cond ? '' : `  ${detail}`}`); };

const server = read('./server.js');
const page = read('./frontend/app/(legal)/pricing/page.tsx');
const plans = server.match(/^const PLANS = \{[\s\S]*?^\};/m)?.[0] ?? '';

for (const plan of ['monthly', 'quarterly']) {
  const block = plans.match(new RegExp(`^  ${plan}: \\{([\\s\\S]*?)^  \\}`, 'm'))?.[1] ?? '';
  const amount = c => Number(block.match(new RegExp(`${c}: \\{ amount: (\\d+)`))?.[1]) / 100;
  const days = Number(block.match(/days: (\d+)/)?.[1]);
  const shown = page.match(new RegExp(`name: '${plan}', days: (\\d+), inr: (\\d+), usd: (\\d+)`, 'i'))?.slice(1).map(Number) ?? [];
  const charged = [days, amount('INR'), amount('USD')];
  check(`${plan}: page shows the days and prices charged`, charged.every(n => n > 0) && charged.join() === shown.join(), `charged ${charged}, shown ${shown}`);
}

const footer = read('./frontend/components/public/PublicFooter.tsx');
for (const path of ['/pricing', '/refund-policy']) {
  check(`${path} is linked in the footer`, footer.includes(`href="${path}"`));
  check(`${path} is in the sitemap`, server.includes(`BASE + '${path}'`));
}
check('the Terms link to the refund policy', read('./frontend/app/(legal)/terms/page.tsx').includes('href="/refund-policy"'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
