import { test, TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeDatabase } from "./database";
import { Repository } from "../src/storage";
import {
  Api,
  HttpApi,
  HttpError,
  Page,
  SyncEngine,
  retryAfterMs,
} from "../src/sync";
const accounts = [{ id: "a", last4: "1234", bank: "Bank", type: "SAVINGS" }];
const record = (id = "one", patch = {}) => ({
  id,
  account_id: "a",
  occurred_at: "2026-09-30T23:25:00Z",
  direction: "debit",
  amount_minor: 12345,
  currency: "INR",
  merchant: "Any merchant",
  category: "FOOD",
  status: "POSTED",
  updated_at: "2026-10-02T00:00:00Z",
  ...patch,
});
const page = (
  items: any[] = [],
  next_cursor: string | null = null,
  sync_token = "base",
): Page => ({ items, next_cursor, sync_token });
async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "track-test-")),
    path = join(dir, "db.sqlite");
  const handles: NodeDatabase[] = [];
  const open = () => {
    const db = new NodeDatabase(path);
    handles.push(db);
    return new Repository(db, "http://test");
  };
  t.after(() => {
    for (const db of handles) {
      try {
        db.close();
      } catch {}
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const repo = open();
  await repo.initialize();
  await repo.setAccounts(accounts);
  return { repo, open, path };
}
async function seed(repo: Repository, items = [record()]) {
  await repo.page(items, null, "base");
  await repo.page([], null, "after");
}
const api = (patch: Partial<Api> = {}): Api => ({
  accounts: async () => accounts,
  full: async () => page([record()]),
  changes: async () => page([], null, "after"),
  ...patch,
});

test("overlap, out-of-order changes and tombstones yield one latest row per ID", async (t) => {
  const { repo } = await fixture(t);
  await repo.page([record("one"), record("two")], "boundary", "base");
  await repo.page([record("two"), record("three")], null, "base");
  await repo.page(
    [
      record("one", { amount_minor: 8900, updated_at: "2026-10-03T00:00:00Z" }),
      record("one", { amount_minor: 3900, status: "PENDING" }),
      { id: "two", deleted: true, updated_at: "2026-10-04T00:00:00Z" },
      record("two"),
    ],
    null,
    "after",
  );
  const rows = await repo.visible();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.id === "one")?.amountMinor, "8900");
  assert.equal((await repo.state()).token, "after");
  assert.equal((await repo.state()).complete, true);
});
test("malformed pages roll back rows and cursor while preserving offline snapshot", async (t) => {
  const { repo } = await fixture(t);
  await seed(repo);
  await repo.beginDelta();
  await assert.rejects(
    repo.page(
      [record("new"), record("invalid", { amount_minor: "not-money" })],
      "bad",
      "new-token",
    ),
  );
  assert.equal((await repo.state()).cursor, null);
  assert.equal((await repo.state()).token, "after");
  assert.deepEqual(
    (await repo.visible()).map((r) => r.id),
    ["one"],
  );
  assert.equal(await repo.stagedCount(), 1);
});
test("full-sync process restart resumes a committed page instead of losing or duplicating it", async (t) => {
  const { repo, open } = await fixture(t);
  await repo.page([record("one")], "resume-here", "base");
  (repo.db as NodeDatabase).close();
  const reopened = open();
  assert.deepEqual(
    (await reopened.visible()).map((r) => r.id),
    ["one"],
  );
  assert.equal((await reopened.state()).complete, false);
  const seen: Array<string | null> = [];
  await new SyncEngine(
    reopened,
    api({
      full: async (cursor) => {
        seen.push(cursor);
        return page([record("one"), record("two")]);
      },
    }),
  ).sync();
  assert.deepEqual(seen, ["resume-here"]);
  assert.equal((await reopened.visible()).length, 2);
});
test("incremental restart retains original since token and commits only at last page", async (t) => {
  const { repo, open } = await fixture(t);
  await seed(repo);
  await repo.beginDelta();
  await repo.page(
    [record("two")],
    "delta-page-2",
    "ignored-intermediate-token",
  );
  assert.equal((await repo.visible()).length, 1);
  assert.equal((await repo.state()).token, "after");
  (repo.db as NodeDatabase).close();
  const reopened = open();
  await new SyncEngine(
    reopened,
    api({
      changes: async (token, cursor) => {
        assert.equal(token, "after");
        assert.equal(cursor, "delta-page-2");
        return page([record("three")], null, "new-token");
      },
    }),
  ).sync();
  assert.equal((await reopened.visible()).length, 3);
  assert.equal((await reopened.state()).token, "new-token");
});
test("410 rebuild fails safely offscreen, then resumes without losing latest truth", async (t) => {
  const { repo, open } = await fixture(t);
  await seed(repo, [
    record("one", { amount_minor: 9900, updated_at: "2026-10-05T00:00:00Z" }),
  ]);
  let calls = 0;
  await assert.rejects(
    new SyncEngine(
      repo,
      api({
        changes: async () => {
          throw new HttpError(410);
        },
        full: async () => {
          if (++calls === 1) return page([record()], "second");
          throw new Error("Network killed");
        },
      }),
    ).sync(),
  );
  assert.equal((await repo.visible())[0].amountMinor, "9900");
  assert.equal((await repo.state()).cursor, "second");
  (repo.db as NodeDatabase).close();
  const reopened = open();
  await new SyncEngine(
    reopened,
    api({
      full: async (cursor) => {
        assert.equal(cursor, "second");
        return page([record("two")]);
      },
    }),
  ).sync();
  assert.equal((await reopened.visible()).length, 2);
  assert.equal(
    (await reopened.visible()).find((r) => r.id === "one")?.amountMinor,
    "9900",
  );
});
test("two refresh triggers share exactly one writer and cannot commit a stale response", async (t) => {
  const { repo } = await fixture(t);
  let fullCalls = 0,
    release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const engine = new SyncEngine(
    repo,
    api({
      full: async () => {
        fullCalls++;
        await gate;
        return page([record()]);
      },
    }),
  );
  const first = engine.sync(),
    second = engine.sync();
  assert.equal(first, second);
  release();
  await Promise.all([first, second]);
  assert.equal(fullCalls, 1);
  assert.equal((await repo.visible()).length, 1);
});
test("SQLite readers never see the empty middle of a snapshot swap", async (t) => {
  const { repo } = await fixture(t);
  await seed(repo);
  await repo.db
    .withExclusiveTransactionAsync(async (writer) => {
      await writer.runAsync("DELETE FROM records WHERE area='live'");
      assert.equal((await repo.visible()).length, 1);
      await writer.runAsync(
        "INSERT INTO records SELECT dataset,'live',id,version,deleted,payload FROM records WHERE area='stage'",
      );
      // Throw to preserve the seeded snapshot after proving isolation.
      throw new Error("rollback");
    })
    .catch((e) => assert.equal(e.message, "rollback"));
  assert.equal((await repo.visible()).length, 1);
});
test("dataset identity prevents a server switch from mixing or erasing cached history", async (t) => {
  const { repo } = await fixture(t);
  await seed(repo);
  const other = new Repository(repo.db, "http://other");
  await other.setAccounts(accounts);
  await seed(other, [record("different")]);
  assert.equal((await other.visible())[0].id, "different");
  assert.equal((await repo.visible())[0].id, "one");
});
test("an authoritative rebuild drops absent records but does not resurrect tombstones", async (t) => {
  const { repo } = await fixture(t);
  await seed(repo, [record("one"), record("absent")]);
  await repo.beginDelta();
  await repo.page(
    [{ id: "one", deleted: true, updated_at: "2026-10-06T00:00:00Z" }],
    null,
    "new",
  );
  await repo.restartFull();
  await repo.page([record("one"), record("fresh")], null, "base");
  await repo.page([], null, "final");
  assert.deepEqual(
    (await repo.visible()).map((r) => r.id),
    ["fresh"],
  );
});
test("API origins ending in a slash produce canonical startup request paths", async () => {
  const requests: string[] = [];
  const client = new HttpApi(" http://127.0.0.1:4010/ ", (async (url) => {
    requests.push(String(url));
    return new Response(JSON.stringify({ items: [] }));
  }) as typeof fetch);
  await client.accounts();
  assert.equal(client.origin, "http://127.0.0.1:4010");
  assert.deepEqual(requests, ["http://127.0.0.1:4010/v1/accounts"]);
  assert.throws(() => new HttpApi("http://127.0.0.1:4010/history"));
});
test("HTTP retries 500/429/503 and honours Retry-After before resuming", async () => {
  const statuses = [500, 429, 503, 200],
    delays: number[] = [];
  let calls = 0;
  const fetcher = (async () => {
    const status = statuses[calls++];
    return new Response(JSON.stringify({ items: [] }), {
      status,
      headers: status === 429 ? { "Retry-After": "3" } : {},
    });
  }) as typeof fetch;
  const client = new HttpApi("http://test", fetcher, async (ms) => {
    delays.push(ms);
  });
  assert.deepEqual(await client.accounts(), []);
  assert.equal(calls, 4);
  assert.ok(delays[1] >= 3000);
  assert.equal(retryAfterMs("3"), 3000);
  assert.equal(
    retryAfterMs(
      "Wed, 21 Oct 2026 07:28:03 GMT",
      Date.parse("2026-10-21T07:28:00Z"),
    ),
    3000,
  );
});
test("expired token does not retry blindly and network failures have a bounded retry budget", async () => {
  let calls = 0;
  const expired = new HttpApi(
    "http://test",
    (async () => {
      calls++;
      return new Response("{}", { status: 410 });
    }) as typeof fetch,
    async () => {},
  );
  await assert.rejects(
    expired.changes("old", null),
    (e: HttpError) => e.status === 410,
  );
  assert.equal(calls, 1);
  calls = 0;
  const offline = new HttpApi(
    "http://test",
    (async () => {
      calls++;
      throw new TypeError("Network down");
    }) as typeof fetch,
    async () => {},
  );
  await assert.rejects(offline.accounts());
  assert.equal(calls, 5);
});
test("invalid JSON page schema cannot advance sync or clear known rows", async (t) => {
  const { repo } = await fixture(t);
  await seed(repo);
  const client = new HttpApi(
    "http://test",
    (async () =>
      new Response(JSON.stringify({ error: "oops" }))) as typeof fetch,
  );
  await assert.rejects(new SyncEngine(repo, client).sync());
  assert.equal((await repo.visible()).length, 1);
  assert.equal((await repo.state()).token, "after");
});
