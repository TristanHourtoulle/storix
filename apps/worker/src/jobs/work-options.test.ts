import type { PgBoss } from 'pg-boss'
import { describe, expect, it, vi } from 'vitest'
import {
  BOOSTER_FULL_SCAN_JOB,
  BOOSTER_FULL_SCAN_RETRY_OPTIONS,
  EMBLEMS_EVALUATE_JOB,
  LEAGUE_GOALS_CLOSE_JOB,
  LEAGUE_GOALS_TICK_JOB,
  MEDIA_PROCESS_JOB,
  MEDIA_PUBLISH_JOB,
  MEDIA_SWEEP_JOB,
  MISSIONS_SETTLE_JOB,
  MOMENTS_TICK_JOB,
  MOMENTS_TICK_RETRY_OPTIONS,
  RARITY_NIGHTLY_JOB,
  RARITY_RECOMPUTE_JOB,
  SERIES_EVENT_PUSH_JOB,
  SERIES_ROLLOVER_JOB,
  SERIES_TICK_JOB,
  STORAGE_DELETE_JOB,
  STORAGE_GC_JOB,
} from '@storix/shared'
import type { BoosterFullService } from '../features/push/booster-full.service'
import type { EmblemsEvaluateService } from '../features/emblems/emblems-evaluate.service'
import type { LeagueGoalsService } from '../features/league-goal/league-goals.service'
import type { CardPublishService } from '../features/media/card-publish.service'
import type { MediaProcessingService } from '../features/media/media-processing.service'
import type { MediaSweepService } from '../features/media/media-sweep.service'
import type { MissionsSettleService } from '../features/missions/missions-settle.service'
import type { MomentsTickService } from '../features/moments/moments-tick.service'
import type { RarityRecomputeService } from '../features/rarity/rarity-recompute.service'
import type { SeriesService } from '../features/series/series.service'
import type { StorageDeleteService } from '../features/storage/storage-delete.service'
import type { StorageGcService } from '../features/storage/storage-gc.service'
import type { WorkerLogger } from '../lib/logger'
import { ensureBoosterFullScanQueue, registerBoosterFullScanJob } from './booster-full-scan.job'
import { registerEmblemsEvaluateJob } from './emblems-evaluate.job'
import { registerLeagueGoalsJobs } from './league-goals.job'
import { registerMediaProcessJob } from './media-process.job'
import { registerMediaPublishJob } from './media-publish.job'
import { registerMediaSweepJob } from './media-sweep.job'
import { registerMissionsSettleJob } from './missions-settle.job'
import { registerMomentsTickJob } from './moments-tick.job'
import { registerRarityNightlyJob } from './rarity-nightly.job'
import { registerRarityRecomputeJob } from './rarity-recompute.job'
import { registerSeriesJobs } from './series.job'
import { registerStorageDeleteJob } from './storage-delete.job'
import { registerStorageGcJob } from './storage-gc.job'
import { BACKGROUND_WORK_OPTIONS, MINUTE_CRON_RETENTION_OPTIONS } from './work-options'

const PG_BOSS_DEFAULT_DELETE_AFTER_SECONDS = 604_800
const PG_BOSS_MIN_POLLING_INTERVAL_SECONDS = 0.5

function createFakeBoss() {
  const fake = {
    createQueue: vi.fn(async () => undefined),
    updateQueue: vi.fn(async () => undefined),
    deleteQueue: vi.fn(async () => undefined),
    getQueue: vi.fn(async () => ({ policy: 'exclusive' })),
    findJobs: vi.fn(async () => []),
    schedule: vi.fn(async () => undefined),
    work: vi.fn(async () => 'worker-id'),
  }
  return { fake, boss: fake as unknown as PgBoss }
}

function workOptionsOf(fake: ReturnType<typeof createFakeBoss>['fake'], queue: string): unknown {
  const call = fake.work.mock.calls.find((args: unknown[]) => args[0] === queue)
  return (call as unknown[] | undefined)?.[1]
}

function updateOptionsOf(fake: ReturnType<typeof createFakeBoss>['fake'], queue: string): unknown {
  const call = fake.updateQueue.mock.calls.find((args: unknown[]) => args[0] === queue)
  return (call as unknown[] | undefined)?.[1]
}

const logger: WorkerLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  fatal: vi.fn(),
}

function stub<T>(): T {
  return {} as T
}

async function registerEveryJob(boss: PgBoss): Promise<void> {
  await registerMediaProcessJob(boss, stub<MediaProcessingService>(), logger, { concurrency: 2 })
  await registerMediaPublishJob(boss, stub<CardPublishService>(), logger)
  await registerRarityRecomputeJob(boss, stub<RarityRecomputeService>(), logger)
  await registerEmblemsEvaluateJob(boss, stub<EmblemsEvaluateService>(), logger)
  await registerMediaSweepJob(boss, stub<MediaSweepService>())
  await registerRarityNightlyJob(boss, stub<RarityRecomputeService>())
  await registerStorageDeleteJob(boss, stub<StorageDeleteService>(), logger)
  await registerStorageGcJob(boss, stub<StorageGcService>())
  await registerMissionsSettleJob(boss, stub<MissionsSettleService>())
  await registerLeagueGoalsJobs(boss, stub<LeagueGoalsService>())
  await registerSeriesJobs(boss, stub<SeriesService>())
  await ensureBoosterFullScanQueue(boss, logger)
  await registerBoosterFullScanJob(boss, stub<BoosterFullService>())
  await registerMomentsTickJob(boss, stub<MomentsTickService>())
}

describe('worker polling', () => {
  it('should poll cron and background queues at the background interval', async () => {
    const { fake, boss } = createFakeBoss()
    await registerEveryJob(boss)

    const backgroundQueues = [
      MEDIA_SWEEP_JOB,
      RARITY_NIGHTLY_JOB,
      STORAGE_DELETE_JOB,
      STORAGE_GC_JOB,
      MISSIONS_SETTLE_JOB,
      LEAGUE_GOALS_TICK_JOB,
      LEAGUE_GOALS_CLOSE_JOB,
      SERIES_TICK_JOB,
      SERIES_ROLLOVER_JOB,
      SERIES_EVENT_PUSH_JOB,
      BOOSTER_FULL_SCAN_JOB,
    ]
    for (const queue of backgroundQueues) {
      expect(workOptionsOf(fake, queue), queue).toMatchObject({
        batchSize: 1,
        pollingIntervalSeconds: BACKGROUND_WORK_OPTIONS.pollingIntervalSeconds,
      })
    }
  })

  it('should keep the default polling on queues a user waits on', async () => {
    const { fake, boss } = createFakeBoss()
    await registerEveryJob(boss)

    for (const queue of [
      MEDIA_PROCESS_JOB,
      MEDIA_PUBLISH_JOB,
      RARITY_RECOMPUTE_JOB,
      EMBLEMS_EVALUATE_JOB,
      MOMENTS_TICK_JOB,
    ]) {
      const options = workOptionsOf(fake, queue)
      expect(options, queue).toBeDefined()
      expect(options, queue).not.toHaveProperty('pollingIntervalSeconds')
    }
  })

  it('should keep the media.process concurrency and metadata', async () => {
    const { fake, boss } = createFakeBoss()
    await registerMediaProcessJob(boss, stub<MediaProcessingService>(), logger, { concurrency: 3 })

    expect(workOptionsOf(fake, MEDIA_PROCESS_JOB)).toEqual({
      batchSize: 1,
      localConcurrency: 3,
      includeMetadata: true,
    })
  })

  it('should keep metadata on storage.delete while polling at the background interval', async () => {
    const { fake, boss } = createFakeBoss()
    await registerStorageDeleteJob(boss, stub<StorageDeleteService>(), logger)

    expect(workOptionsOf(fake, STORAGE_DELETE_JOB)).toEqual({
      ...BACKGROUND_WORK_OPTIONS,
      includeMetadata: true,
    })
  })

  it('should poll within pg-boss bounds and run an every-minute cron within its minute', () => {
    expect(BACKGROUND_WORK_OPTIONS.pollingIntervalSeconds).toBeGreaterThanOrEqual(
      PG_BOSS_MIN_POLLING_INTERVAL_SECONDS,
    )
    expect(BACKGROUND_WORK_OPTIONS.pollingIntervalSeconds).toBeLessThan(60)
  })
})

describe('every-minute cron retention', () => {
  it('should shorten completed-job retention on moments.tick and keep its retry options', async () => {
    const { fake, boss } = createFakeBoss()
    await registerMomentsTickJob(boss, stub<MomentsTickService>())

    expect(updateOptionsOf(fake, MOMENTS_TICK_JOB)).toEqual({
      ...MOMENTS_TICK_RETRY_OPTIONS,
      ...MINUTE_CRON_RETENTION_OPTIONS,
    })
  })

  it('should shorten completed-job retention on the booster-full scan and keep its retry options', async () => {
    const { fake, boss } = createFakeBoss()
    await ensureBoosterFullScanQueue(boss, logger)

    expect(updateOptionsOf(fake, BOOSTER_FULL_SCAN_JOB)).toEqual({
      ...BOOSTER_FULL_SCAN_RETRY_OPTIONS,
      ...MINUTE_CRON_RETENTION_OPTIONS,
    })
  })

  it('should shorten completed-job retention on series.event-push after creating it', async () => {
    const { fake, boss } = createFakeBoss()
    await registerSeriesJobs(boss, stub<SeriesService>())

    expect(updateOptionsOf(fake, SERIES_EVENT_PUSH_JOB)).toEqual(MINUTE_CRON_RETENTION_OPTIONS)
    const createOrder =
      fake.createQueue.mock.invocationCallOrder[
        fake.createQueue.mock.calls.findIndex(
          (args: unknown[]) => args[0] === SERIES_EVENT_PUSH_JOB,
        )
      ]
    const updateOrder =
      fake.updateQueue.mock.invocationCallOrder[
        fake.updateQueue.mock.calls.findIndex(
          (args: unknown[]) => args[0] === SERIES_EVENT_PUSH_JOB,
        )
      ]
    expect(createOrder).toBeLessThan(updateOrder ?? 0)
  })

  it('should not touch retention on queues outside the every-minute crons', async () => {
    const { fake, boss } = createFakeBoss()
    await registerEveryJob(boss)

    const retained = fake.updateQueue.mock.calls
      .filter((args: unknown[]) => args[1] !== undefined && 'deleteAfterSeconds' in Object(args[1]))
      .map((args: unknown[]) => args[0])
    expect(retained.toSorted()).toEqual(
      [BOOSTER_FULL_SCAN_JOB, MOMENTS_TICK_JOB, SERIES_EVENT_PUSH_JOB].toSorted(),
    )
  })

  it('should keep deletion enabled and shorter than the pg-boss default', () => {
    expect(MINUTE_CRON_RETENTION_OPTIONS.deleteAfterSeconds).toBeGreaterThan(0)
    expect(MINUTE_CRON_RETENTION_OPTIONS.deleteAfterSeconds).toBeLessThan(
      PG_BOSS_DEFAULT_DELETE_AFTER_SECONDS,
    )
  })
})
