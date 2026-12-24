// Unit test for contact-sweep.js cleanEachIsolated() - the per-account isolation inside the contact-sharing
// reconciliation sweep (server.js reconcileContactSharing).
//
// It exists to cover the THROWN-failure path deterministically. supabase-js turns database and network faults
// into a returned { error } (that path is covered end-to-end in test-contact-sharing.mjs with fault injection),
// so a throw can only come from a code/runtime error - which cannot be injected from outside the process.
//
// Invariants: every account is attempted whatever happened to earlier ones; a throw is logged and counted as
// failed, never as cleaned; the failed account is returned (still owed) and is cleaned on a later run once the
// cause is gone. No database, no network, no .env. Standalone script (repo convention); exit code = failures.

import { cleanEachIsolated, runCleanupNonFatal } from './contact-sweep.js';

let pass = 0, fail = 0;
function check(label, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}  ${String(detail ?? '').slice(0, 300)}`); }
}

// A fake "database": the contact rows still owed per deleted account. cleanup() removes them - unless told to
// throw (a runtime error) or to report failure (the returned-error path) for that account.
function makeWorld(owedIds) {
  const owed = new Set(owedIds);
  const attempts = [];
  const throwFor = new Set(), reportFailFor = new Set();
  const cleanup = async id => {
    attempts.push(id);
    if (throwFor.has(id)) throw new TypeError(`Cannot read properties of undefined (simulated runtime error for ${id})`);
    if (reportFailFor.has(id)) return false;
    owed.delete(id);
    return true;
  };
  return { owed, attempts, throwFor, reportFailFor, cleanup };
}

console.log('\n--- one account THROWS: the sweep reports it and continues to the rest ---');
{
  const w = makeWorld(['a', 'b', 'c', 'd']);
  w.throwFor.add('b');
  const logs = [];
  const r = await cleanEachIsolated(['a', 'b', 'c', 'd'], w.cleanup, m => logs.push(m));
  check('every account was attempted, in order, including those AFTER the throwing one', JSON.stringify(w.attempts) === '["a","b","c","d"]', JSON.stringify(w.attempts));
  check('the three others were cleaned', r.cleaned === 3 && !w.owed.has('a') && !w.owed.has('c') && !w.owed.has('d'), JSON.stringify(r));
  check('the throwing account counts as failed, not cleaned', r.failed === 1 && JSON.stringify(r.failedIds) === '["b"]', JSON.stringify(r));
  check('the throw is reported: one log line naming the account and the error', logs.length === 1 && logs[0].includes('cleanup threw for b') && logs[0].includes('simulated runtime error'), JSON.stringify(logs));
  check('...and the call itself did not throw or reject (the sweep run survives)', true);
  check('the failed account is still owed (its rows were not removed)', w.owed.has('b'));

  console.log('\n--- next run: the still-owed account is retried and cleaned once the cause is gone ---');
  w.throwFor.delete('b');
  const logs2 = [];
  const owedNow = [...w.owed]; // what the next sweep run re-finds from the database (deleted_at + rows left)
  check('the next run re-finds exactly the failed account', JSON.stringify(owedNow) === '["b"]', JSON.stringify(owedNow));
  const r2 = await cleanEachIsolated(owedNow, w.cleanup, m => logs2.push(m));
  check('...and cleans it', r2.cleaned === 1 && r2.failed === 0 && !w.owed.has('b') && logs2.length === 0, JSON.stringify(r2));
}

console.log('\n--- a throw AND a reported failure in the same run: both isolated, both retried ---');
{
  const w = makeWorld(['p', 'q', 'r', 's', 't']);
  w.throwFor.add('p');        // first in line throws
  w.reportFailFor.add('r');   // a returned failure in the middle
  const logs = [];
  const r = await cleanEachIsolated(['p', 'q', 'r', 's', 't'], w.cleanup, m => logs.push(m));
  check('all five attempted', w.attempts.length === 5, JSON.stringify(w.attempts));
  check('q, s and t cleaned; p (threw) and r (reported) failed', r.cleaned === 3 && JSON.stringify(r.failedIds) === '["p","r"]', JSON.stringify(r));
  check('only the throw is logged here (a reported failure is logged by the cleanup itself in server.js)', logs.length === 1 && logs[0].includes('cleanup threw for p'), JSON.stringify(logs));
  w.throwFor.clear(); w.reportFailFor.clear();
  const r2 = await cleanEachIsolated([...w.owed], w.cleanup, () => {});
  check('the next run cleans both', r2.cleaned === 2 && w.owed.size === 0, JSON.stringify(r2));
}

console.log('\n--- edge cases ---');
{
  const r = await cleanEachIsolated([], async () => { throw new Error('never called'); });
  check('no owed accounts: nothing attempted, nothing failed', r.cleaned === 0 && r.failed === 0);
  const logs = [];
  const r2 = await cleanEachIsolated(['x'], async () => { throw 'a non-Error value'; }, m => logs.push(m));
  check('a thrown non-Error value is still caught and reported', r2.failed === 1 && logs[0].includes('a non-Error value'), JSON.stringify(logs));
  const r3 = await cleanEachIsolated(['y'], () => { throw new Error('synchronous throw'); }, () => {});
  check('a synchronous throw (non-async cleanup) is caught too', r3.failed === 1 && r3.cleaned === 0, JSON.stringify(r3));
}

console.log('\n--- runCleanupNonFatal: the account-deletion path\'s cleanup never throws to its caller ---');
{
  const logs = [];
  check('success -> true, nothing logged', (await runCleanupNonFatal('u1', async () => true, m => logs.push(m))) === true && logs.length === 0);
  check('reported failure -> false (the cleanup logs its own database errors)', (await runCleanupNonFatal('u2', async () => false, m => logs.push(m))) === false && logs.length === 0);
  let rejected = false, result;
  try { result = await runCleanupNonFatal('u3', async () => { throw new TypeError('simulated unexpected exception'); }, m => logs.push(m)); }
  catch { rejected = true; }
  check('an unexpected THROW does not reject the call (an already-completed deletion stays completed)', !rejected);
  check('...it returns false (not cleaned - still owed to the sweep)', result === false);
  check('...and is logged naming the account, the error and the sweep retry', logs.length === 1 && logs[0].includes('contact cleanup threw for u3') && logs[0].includes('simulated unexpected exception') && logs[0].includes('reconciliation sweep will retry'), JSON.stringify(logs));
  check('a synchronous throw is caught too', (await runCleanupNonFatal('u4', () => { throw new Error('sync'); }, () => {})) === false);
  check('a non-true truthy result is NOT treated as success (strict true)', (await runCleanupNonFatal('u5', async () => 'yes', () => {})) === false);

  // the deletion path's shape: mark deleted, then clean up - the caller must reach its success response
  const owed = new Set(['acct']);
  let deleted = false, responded = null;
  const deleteAccount = async (cleanupImpl) => {
    deleted = true;                                   // the anonymizing UPDATE (deleted_at set) succeeded
    await runCleanupNonFatal('acct', cleanupImpl, () => {});
    responded = 'ok';                                 // res.json({ ok: true })
  };
  let escaped = false;
  try { await deleteAccount(async () => { throw new Error('boom'); }); } catch { escaped = true; }
  check('deletion-path shape: a throwing cleanup still lets the deletion answer ok', !escaped && deleted && responded === 'ok');
  check('...the account remains owed, so the next sweep run re-finds and retries it', owed.has('acct'));
  const r = await cleanEachIsolated([...owed], async id => { owed.delete(id); return true; }, () => {});
  check('...and that retry cleans it', r.cleaned === 1 && owed.size === 0);
}

console.log(`\n=== RESULTS: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
