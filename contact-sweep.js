// Per-account isolation for the contact-sharing reconciliation sweep (server.js reconcileContactSharing).
// Kept in its own module so the THROWN-failure path - which supabase-js never produces from a database or
// network fault (it returns { error } instead), only from a code/runtime error - can be tested directly
// (test-contact-sweep-isolation.mjs).
//
// cleanup(id) resolves true on success, false on a reported failure, or throws. Every account is attempted
// regardless of what happened to the ones before it; a false OR a throw counts as failed, a throw is also
// logged, and failed ids are returned so the caller can report them. Nothing here marks a failed account as
// done: its rows are still in the database, so the next sweep run finds it again and retries.
// Runs one account's contact-data cleanup so that NOTHING escapes to the caller: cleanup(id) resolving true
// -> true; false -> false; a THROW -> logged, false. Used by server.js deleteContactSharingData, which the
// account-deletion paths call right after deleted_at is set - a throw there must not turn an already-
// completed deletion into a 500 (or abort a retention cycle). A false result is still recovered: the
// account's deleted_at is durable, so the reconciliation sweep re-finds it.
export async function runCleanupNonFatal(id, cleanup, log = console.error) {
  try {
    return (await cleanup(id)) === true;
  } catch (e) {
    log(`[account deletion] contact cleanup threw for ${id} (the reconciliation sweep will retry): ${e && e.message ? e.message : e}`);
    return false;
  }
}

// ES module, like server.js (package.json "type": "module").
export async function cleanEachIsolated(ids, cleanup, log = console.error) {
  let cleaned = 0;
  const failedIds = [];
  for (const id of ids) {
    try {
      if (await cleanup(id)) cleaned++;
      else failedIds.push(id);
    } catch (e) {
      failedIds.push(id);
      log(`[ContactReconcile] cleanup threw for ${id} (will retry next run): ${e && e.message ? e.message : e}`);
    }
  }
  return { cleaned, failed: failedIds.length, failedIds };
}
