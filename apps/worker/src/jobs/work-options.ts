import type { UpdateQueueOptions, WorkOptions } from 'pg-boss'

/**
 * Work options of queues fed by crons or background cleanup, where nobody waits on the result.
 * pg-boss polls every 2 s by default; 15 s cuts the idle load on Postgres while an every-minute
 * cron still runs well within its minute. User-facing queues keep the default.
 */
export const BACKGROUND_WORK_OPTIONS = {
  batchSize: 1,
  pollingIntervalSeconds: 15,
} as const satisfies WorkOptions

/**
 * Retention of completed jobs on every-minute cron queues: one hour instead of pg-boss's 7-day
 * default, so each queue keeps about 60 finished rows instead of about 10,000.
 */
export const MINUTE_CRON_RETENTION_OPTIONS = {
  deleteAfterSeconds: 3600,
} as const satisfies UpdateQueueOptions
