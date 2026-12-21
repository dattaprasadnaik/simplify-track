import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { once } from "node:events";
import { NodeDatabase } from "./database";
import { Repository } from "../src/storage";
import { HttpApi, SyncEngine } from "../src/sync";
import { decimalToMinor, monthlyTotals } from "../src/domain";
// Plain Node ESM setup also works before npm ci.
import { ensureMock } from "../scripts/setup-mock.mjs";
test(
  "real chaotic mock: all pages + changes equal every independent checkpoint",
  { timeout: 180000 },
  async (t) => {
    const mock = ensureMock(),
      fixtures = process.env.FIXTURES
        ? resolve(process.env.FIXTURES)
        : join(mock, "fixtures");
    const checkpoint = JSON.parse(
      readFileSync(join(fixtures, "checkpoint.json"), "utf8"),
    );
    const listener = createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = (listener.address() as { port: number }).port;
    await new Promise<void>((r) => listener.close(() => r()));
    const child = spawn(process.execPath, [join(mock, "server.js")], {
      env: {
        ...process.env,
        SM_CALM: "0",
        PORT: String(port),
        FIXTURES: fixtures,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    child.stdout.on("data", (b) => {
      log += b.toString();
    });
    child.stderr.on("data", (b) => {
      log += b.toString();
    });
    t.after(() => child.kill());
    const dir = mkdtempSync(join(tmpdir(), "track-integration-")),
      db = new NodeDatabase(join(dir, "db.sqlite"));
    t.after(() => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    });
    for (let attempt = 0; ; attempt++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/v1/health`)).ok) break;
      } catch {}
      if (attempt > 60) throw new Error("Mock did not start: " + log);
      await new Promise((r) => setTimeout(r, 50));
    }
    const repo = new Repository(db, `http://127.0.0.1:${port}`);
    await repo.initialize();
    const engine = new SyncEngine(repo, new HttpApi(repo.dataset));
    await engine.sync();
    const rows = await repo.visible(),
      totals = monthlyTotals(rows);
    assert.equal(rows.length, checkpoint.transaction_count);
    assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
    assert.equal(totals.length, Object.keys(checkpoint.months).length);
    for (const [key, expected] of Object.entries(checkpoint.months) as Array<
      [string, { spend: string; income: string }]
    >) {
      const actual = totals.find((m) => m.key === key);
      assert.ok(actual, key);
      assert.equal(
        actual.spend,
        decimalToMinor(expected.spend),
        key + " spend",
      );
      assert.equal(
        actual.income,
        decimalToMinor(expected.income),
        key + " income",
      );
      assert.equal(actual.unvalued, 0);
    }
    assert.ok(log.includes("500 GET"));
    assert.ok(log.includes("429 GET"));
    assert.ok(log.includes("503 GET"));
    const before = JSON.stringify(rows);
    await engine.sync();
    assert.equal(JSON.stringify(await repo.visible()), before);
    const saved = await repo.state();
    assert.equal(saved.complete, true);
    assert.equal(saved.phase, "idle");
    t.diagnostic(
      `${rows.length} unique transactions; ${totals.length} monthly spend/income checkpoints; 500/429/503 recovered; second sync idempotent.`,
    );
  },
);
