import type { PrismaClient, Job } from '@writarc/database';

export async function claimNextJob(
  prisma: PrismaClient,
  workerId: string,
  leaseSeconds = 60
): Promise<Job | null> {
  const safeLeaseSecs = Math.max(10, Math.floor(leaseSeconds));
  const rows = await prisma.$queryRaw<Job[]>`
    WITH candidate AS (
      SELECT id FROM jobs
      WHERE attempts < max_attempts
        AND (
          (state = 'READY' AND available_at <= now())
          OR (state = 'LEASED' AND lease_until < now())
        )
      ORDER BY available_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE jobs AS j
    SET state = 'LEASED',
        lease_until = now() + make_interval(secs => ${safeLeaseSecs}::int),
        lease_owner = ${workerId},
        fence = fence + 1,
        attempts = attempts + 1,
        updated_at = now()
    FROM candidate AS c
    WHERE j.id = c.id
    RETURNING
      j.id,
      j.kind,
      j.resource_id AS "resourceId",
      j.dedupe_key AS "dedupeKey",
      j.state,
      j.available_at AS "availableAt",
      j.lease_until AS "leaseUntil",
      j.fence,
      j.lease_owner AS "leaseOwner",
      j.attempts,
      j.max_attempts AS "maxAttempts",
      j.last_error AS "lastError",
      j.created_at AS "createdAt",
      j.updated_at AS "updatedAt";
  `;
  return rows[0] ?? null;
}

export async function completeJob(
  prisma: PrismaClient,
  jobId: string,
  fence: bigint,
  workerId: string
): Promise<boolean> {
  const res = await prisma.job.updateMany({
    where: {
      id: jobId,
      fence,
      leaseOwner: workerId,
      state: 'LEASED',
    },
    data: {
      state: 'DONE',
      leaseUntil: null,
    },
  });
  return res.count === 1;
}

export async function rescheduleJob(
  prisma: PrismaClient,
  jobId: string,
  fence: bigint,
  workerId: string,
  error: string,
  delayMs = 5000
): Promise<void> {
  await prisma.job.updateMany({
    where: {
      id: jobId,
      fence,
      leaseOwner: workerId,
      state: 'LEASED',
    },
    data: {
      state: 'READY',
      leaseUntil: null,
      lastError: error.slice(0, 500),
      availableAt: new Date(Date.now() + delayMs),
    },
  });
}

export async function markJobDead(
  prisma: PrismaClient,
  jobId: string,
  fence: bigint,
  workerId: string,
  error: string
): Promise<void> {
  await prisma.job.updateMany({
    where: {
      id: jobId,
      fence,
      leaseOwner: workerId,
      state: 'LEASED',
    },
    data: {
      state: 'DEAD',
      leaseUntil: null,
      lastError: error.slice(0, 500),
    },
  });
}
