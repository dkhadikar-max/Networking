// Growth agent — BaseAgent plus live BYN numbers. Every run (direct or queued) gets a fresh snapshot
// and the rule-based diagnosis, so it can never answer from a stale or imagined funnel.
import { BaseAgent } from './base.js';
import { collectGrowthSnapshot, diagnose } from './growth-metrics.js';

export class GrowthAgent extends BaseAgent {
  constructor(supabase) { super('growth', supabase); }

  async run(taskId, userMessage, context = {}) {
    if (!this.client) return super.run(taskId, userMessage, context); // same "not configured" error, no wasted queries
    const snapshot = await collectGrowthSnapshot(this.supabase);
    // Live data goes last so nothing in the caller's context can overwrite it.
    return super.run(taskId, userMessage, { ...context, live_snapshot: snapshot, diagnosis: diagnose(snapshot) });
  }
}
