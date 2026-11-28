import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

// Replace the DB client so the suite stays a pure unit test — no DATABASE_URL,
// no Neon round-trips. The real Drizzle schema is kept so the predicates
// render true column names.
vi.mock('../../client.js', async () => {
  const actualSchema = await import('../../schema.js');
  return {
    schema: actualSchema,
    db: { delete: vi.fn() },
  };
});

import { db, schema } from '../../client.js';
import {
  cleanupExpiredJobs,
  expiredRowsPredicate,
  MAX_JOB_AGE_DAYS,
  tooOldRowsPredicate,
} from '../cleanup.js';

const deleteMock = db.delete as unknown as Mock;
const dialect = new PgDialect();

describe('cleanup predicates', () => {
  it('MAX_JOB_AGE_DAYS is 180 (the contract the weekly cron + 🧹 button describe)', () => {
    expect(MAX_JOB_AGE_DAYS).toBe(180);
  });

  it('pass 1 targets rows whose published closes_at is in the past', () => {
    const q = dialect.sqlToQuery(expiredRowsPredicate(new Date('2026-01-15T00:00:00.000Z')));
    expect(q.sql).toContain('"closes_at"');
    expect(q.sql).toMatch(/is not null/i);
    expect(q.sql).toMatch(/</);
    // The column-bound lt() runs the value through the column's coder → ISO
    // string (unlike pass 2, whose raw sql`` template binds a Date param).
    expect(q.params).toEqual(['2026-01-15T00:00:00.000Z']);
  });

  it('pass 2 anchors posting age on posted_at, falling back to first_seen_at', () => {
    const cutoff = new Date('2025-07-19T00:00:00.000Z');
    const q = dialect.sqlToQuery(tooOldRowsPredicate(cutoff));
    expect(q.sql).toContain('coalesce');
    expect(q.sql).toContain('"posted_at"');
    expect(q.sql).toContain('"first_seen_at"');
    expect(q.sql).toMatch(/</);
    expect(q.params).toEqual([cutoff]);
  });
});

describe('cleanupExpiredJobs', () => {
  beforeEach(() => {
    deleteMock.mockReset();
  });

  it('runs both passes, sums the buckets, and stamps ranAt', async () => {
    deleteMock
      .mockReturnValueOnce({ where: vi.fn().mockResolvedValue({ rowCount: 2 }) })
      .mockReturnValueOnce({ where: vi.fn().mockResolvedValue({ rowCount: 5 }) });

    const result = await cleanupExpiredJobs(new Date('2026-01-15T10:30:00.000Z'));

    expect(deleteMock).toHaveBeenCalledTimes(2);
    expect(deleteMock).toHaveBeenCalledWith(schema.jobs);
    expect(result).toEqual({
      deletedExpired: 2,
      deletedOld: 5,
      deletedTotal: 7,
      ranAt: '2026-01-15T10:30:00.000Z',
    });
  });

  it('treats a missing rowCount as zero (defensive vs driver differences)', async () => {
    // Real drivers always return a result object; only rowCount can be absent.
    deleteMock
      .mockReturnValueOnce({ where: vi.fn().mockResolvedValue({}) })
      .mockReturnValueOnce({ where: vi.fn().mockResolvedValue({}) });

    const result = await cleanupExpiredJobs(new Date('2026-01-15T00:00:00.000Z'));

    expect(result).toEqual({
      deletedExpired: 0,
      deletedOld: 0,
      deletedTotal: 0,
      ranAt: '2026-01-15T00:00:00.000Z',
    });
  });

  it('derives the pass-2 cutoff as now − MAX_JOB_AGE_DAYS (exact duration, DST-proof)', async () => {
    const whereMock = vi.fn().mockResolvedValue({ rowCount: 0 });
    deleteMock.mockReturnValue({ where: whereMock });

    await cleanupExpiredJobs(new Date('2026-01-15T10:30:00.000Z'));

    // Second .where() call is pass 2 — render its predicate and check the
    // cutoff param landed exactly 180×24h back, regardless of machine TZ.
    const pass2Predicate = whereMock.mock.calls[1]![0] as SQL;
    const q = dialect.sqlToQuery(pass2Predicate);
    expect(q.params).toEqual([new Date('2025-07-19T10:30:00.000Z')]);
  });
});
