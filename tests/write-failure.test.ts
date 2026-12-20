import { assertEquals, assertExists, assertTrue } from './asserts.ts';
import { TEST } from './mod.ts';
import { DataRegistry } from '../cfds/base/data-registry.ts';
import { ManagedItem } from '../db/managed-item.ts';

// Minimal schema for generating commits.
const kWriteFailSchema = {
  ns: 'write-fail',
  version: 1,
  fields: {
    value: { type: 'string', default: () => '' },
  },
} as const;

const kRegistry = new DataRegistry();
kRegistry.registerSchema(kWriteFailSchema);

export default function setup(): void {
  TEST(
    'WriteFailure',
    'emits WriteFailure with correct payload after 3 consecutive I/O failures',
    async (ctx) => {
      const db = await ctx.createDB('write-fail-3x', { registry: kRegistry });
      const repoPath = '/data/items';
      const failureEvents: unknown[] = [];
      db.attach('WriteFailure', (detail) => {
        failureEvents.push(detail);
      });

      try {
        await db.readyPromise();
        // Create and commit an item to open the repo file.
        const item = db.create('/data/items/item-1', kWriteFailSchema, {
          value: 'hello',
        });
        await item.commit();
        await db.flush(repoPath);
        assertEquals(failureEvents.length, 0, 'no failure after first flush');

        // Force the next MAX_WRITE_FAILURES (3) append calls to throw, which
        // is the threshold that triggers the WriteFailure event.
        db._testForceAppendFailures = 3;

        // Generate a pending commit and flush — _flushFileWithRetry loops 3
        // times, consuming all 3 forced failures, then emits WriteFailure.
        item.set('value', 'world');
        await db.flush(repoPath);

        assertEquals(
          failureEvents.length,
          1,
          'WriteFailure fired exactly once',
        );
        const detail = failureEvents[0] as {
          droppedCommits: number;
          repoPath: string;
          commitIds: string[];
          error: unknown;
        };
        assertTrue(
          detail.droppedCommits >= 1,
          'at least one commit was dropped',
        );
        assertExists(detail.commitIds);
        assertTrue(detail.commitIds.length >= 1, 'commitIds is non-empty');
        assertEquals(detail.repoPath, repoPath);
        assertExists(detail.error);
      } finally {
        await db.flushAll();
        await db.close();
      }
    },
  );

  TEST(
    'WriteFailure',
    'partial failures below threshold do not fire WriteFailure',
    async (ctx) => {
      const db = await ctx.createDB('write-fail-partial', {
        registry: kRegistry,
      });
      const repoPath = '/data/items';
      const failureEvents: unknown[] = [];
      db.attach('WriteFailure', (detail) => {
        failureEvents.push(detail);
      });

      try {
        await db.readyPromise();
        const item = db.create('/data/items/item-p', kWriteFailSchema, {
          value: 'initial',
        });
        await item.commit();
        await db.flush(repoPath);

        // Force only 2 failures (below the 3-strike threshold).
        db._testForceAppendFailures = 2;
        item.set('value', 'updated');
        await db.flush(repoPath);

        assertEquals(
          failureEvents.length,
          0,
          'WriteFailure must not fire for partial failures',
        );
      } finally {
        await db.flushAll();
        await db.close();
      }
    },
  );

  TEST(
    'WriteFailure',
    'database remains usable after WriteFailure event',
    async (ctx) => {
      const db = await ctx.createDB('write-fail-recovery', {
        registry: kRegistry,
      });
      const repoPath = '/data/items';
      const failureEvents: unknown[] = [];
      db.attach('WriteFailure', (detail) => {
        failureEvents.push(detail);
      });

      try {
        await db.readyPromise();
        // Create initial item and flush successfully.
        const item1 = db.create('/data/items/item-r1', kWriteFailSchema, {
          value: 'first',
        });
        await item1.commit();
        await db.flush(repoPath);

        // Trigger WriteFailure with 3 consecutive failures.
        db._testForceAppendFailures = 3;
        item1.set('value', 'doomed');
        await db.flush(repoPath);
        assertEquals(failureEvents.length, 1, 'WriteFailure should have fired');

        // After the failure, create a new item and verify it persists.
        const item2 = db.create('/data/items/item-r2', kWriteFailSchema, {
          value: 'survivor',
        });
        await item2.commit();
        await db.flush(repoPath);

        assertEquals(
          item2.get('value'),
          'survivor',
          'new item should be readable',
        );
      } finally {
        await db.flushAll();
        await db.close();
      }
    },
  );

  TEST(
    'WriteFailure',
    'ManagedItem readyPromise rejects and ready stays false when initial open fails',
    async (ctx) => {
      const db = await ctx.createDB('managed-item-open-fail', {
        registry: kRegistry,
      });
      const origOpen = db.open.bind(db);
      const openError = new Error('forced repo open failure');
      try {
        await db.readyPromise();
        db.open = () => Promise.reject(openError);
        const item = new ManagedItem(db, '/data/unopened-repo/item-fail');
        let caught: unknown;
        try {
          await Promise.race([
            item.readyPromise(),
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error('readyPromise hung indefinitely')),
                500,
              )
            ),
          ]);
        } catch (err) {
          caught = err;
        }
        assertEquals(
          caught,
          openError,
          'readyPromise must reject with the open error',
        );
        assertEquals(
          item.ready,
          false,
          'ready must stay false after failed load',
        );
      } finally {
        db.open = origOpen;
        await db.flushAll();
        await db.close();
      }
    },
  );

  TEST(
    'WriteFailure',
    'ManagedItem emits CommitFailed, preserves dirty on failure, and clears after retry',
    async (ctx) => {
      const db = await ctx.createDB('managed-item-commit-fail', {
        registry: kRegistry,
      });
      const origAcquire = db.acquireRepo.bind(db);
      const commitError = new Error('forced acquireRepo failure');
      const commitFailures: unknown[] = [];
      try {
        await db.readyPromise();
        const item = db.create('/data/items/item-cf', kWriteFailSchema, {
          value: 'initial',
        });
        await item.commit();
        assertEquals(item.isDirty, false, 'clean after initial commit');

        item.attach('CommitFailed', (err) => {
          commitFailures.push(err);
        });

        // Edit and fail the commit.
        item.set('value', 'pending-edit');
        assertTrue(item.isDirty, 'dirty after set');

        db.acquireRepo = () => Promise.reject(commitError);
        let caught: unknown;
        try {
          await item.commit();
        } catch (err) {
          caught = err;
        }
        assertEquals(caught, commitError, 'commit() must reject with error');
        assertEquals(
          commitFailures.length,
          1,
          'CommitFailed event must fire once',
        );
        assertEquals(commitFailures[0], commitError);
        assertTrue(item.isDirty, 'dirty must survive failed commit');

        // Restore and retry: dirty clears only after successful retry.
        db.acquireRepo = origAcquire;
        await item.commit();
        assertEquals(
          item.isDirty,
          false,
          'dirty clears after successful retry',
        );
        assertEquals(item.get('value'), 'pending-edit');
      } finally {
        db.acquireRepo = origAcquire;
        await db.flushAll();
        await db.close();
      }
    },
  );

  TEST(
    'WriteFailure',
    'ManagedItem delete and undelete transitions follow boundary invariants',
    async (ctx) => {
      const db = await ctx.createDB('managed-item-delete-bounds', {
        registry: kRegistry,
      });
      try {
        await db.readyPromise();
        const item = db.create('/data/items/item-del', kWriteFailSchema, {
          value: 'alive',
        });
        await item.commit();

        let changeCount = 0;
        item.attach('change', () => {
          ++changeCount;
        });
        const initialAge = item.age;
        assertEquals(item.isDeleted, false, 'new item starts undeleted');
        assertEquals(item.isDirty, false, 'new item starts clean after commit');

        // No-op: false -> false
        item.isDeleted = false;
        assertEquals(item.age, initialAge, 'false->false must not bump age');
        assertEquals(changeCount, 0, 'false->false must not emit change');
        assertEquals(item.isDirty, false, 'false->false must not mark dirty');

        // Delete: false -> true
        item.isDeleted = true;
        assertTrue(item.isDeleted, 'item should be deleted');
        assertEquals(item.age, initialAge + 1, 'false->true must bump age');
        assertEquals(changeCount, 1, 'false->true must emit change');
        assertTrue(item.isDirty, 'false->true must mark dirty');

        // No-op: true -> true
        item.isDeleted = true;
        assertEquals(item.age, initialAge + 1, 'true->true must not bump age');
        assertEquals(changeCount, 1, 'true->true must not emit change');

        await item.commit();
        assertEquals(item.isDirty, false, 'clean after committing delete');
        assertTrue(item.isDeleted, 'remains deleted after commit');

        // Undelete: true -> false
        item.isDeleted = false;
        assertEquals(item.isDeleted, false, 'item should be undeleted');
        assertEquals(item.age, initialAge + 2, 'true->false must bump age');
        assertEquals(changeCount, 2, 'true->false must emit change');
        assertTrue(item.isDirty, 'true->false must mark dirty');

        await item.commit();
        assertEquals(item.isDirty, false, 'clean after committing undelete');
        assertEquals(item.isDeleted, false, 'remains undeleted after commit');
      } finally {
        await db.flushAll();
        await db.close();
      }
    },
  );
}
