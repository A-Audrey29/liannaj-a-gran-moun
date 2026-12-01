/**
 * Postgres advisory lock ids of the background jobs (one per job).
 *
 * Each job takes `pg_try_advisory_lock(id)` so that only one server instance
 * runs it at a time. Two jobs sharing an id silently skip each other's runs
 * (bug found by the 2026-12-01 audit), so the ids live here, in one place,
 * and `tests/job-locks.test.ts` checks they stay unique.
 */
export const JOB_LOCK_IDS = {
  feedbackReminder: 4_812_357,
  meetingCheckReminder: 4_812_358,
  meetingAutoComplete: 4_812_359,
  inactivity: 4_812_360,
  availabilityReminder: 4_812_361,
} as const;
