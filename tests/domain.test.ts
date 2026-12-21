import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decimalToMinor,
  indiaDay,
  indiaMonth,
  money,
  monthlyTotals,
  newer,
  normalize,
} from "../src/domain";
import {
  cleanOrigin,
  detailFor,
  indexHistory,
  sectionsFor,
} from "../src/selectors";
export const accounts = [
  { id: "a", last4: "1234", bank: "Bank A", type: "SAVINGS" },
  { id: "b", last4: "5678", bank: "Bank B", type: "CARD" },
];
export const modern = (patch = {}) => ({
  id: "unique",
  account_id: "a",
  occurred_at: "2026-09-30T23:25:00Z",
  direction: "debit",
  amount_minor: 12345,
  currency: "INR",
  merchant: "Cafe",
  category: "FOOD",
  status: "POSTED",
  updated_at: "2026-10-02T00:00:00Z",
  ...patch,
});
const tx = (patch = {}) => normalize(modern(patch), accounts).transaction!;
test("decimal money and Indian formatting stay exact above Number safe range", () => {
  assert.equal(
    decimalToMinor("12345678901234567890.01"),
    "1234567890123456789001",
  );
  assert.equal(money("123456789"), "₹12,34,567.89");
  assert.equal(money("1"), "₹0.01");
  assert.equal(money("999", "USD"), "USD 9.99");
  assert.equal(decimalToMinor("-0.01"), "-1");
  assert.throws(() => decimalToMinor("1.001"));
  assert.throws(() =>
    normalize(modern({ amount_minor: Number.MAX_SAFE_INTEGER + 1 }), accounts),
  );
});
test("mixed legacy and modern shapes preserve Unicode, raw fields and identity", () => {
  const legacy = normalize(
    {
      id: 42,
      account: "1234",
      txn_time: 1790810700,
      amount: "9.99",
      type: "CR",
      merchant_name: "राम किराना स्टोर",
      category: null,
      status: "POSTED",
      extra: { note: "source" },
    },
    accounts,
  );
  assert.equal(legacy.id, "42");
  assert.equal(legacy.transaction?.amountMinor, "999");
  assert.equal(legacy.transaction?.direction, "credit");
  assert.equal(legacy.transaction?.accountId, "a");
  assert.equal(legacy.transaction?.category, "UNCATEGORISED");
  assert.deepEqual(legacy.transaction?.raw.extra, { note: "source" });
  assert.equal(tx().amountMinor, "12345");
});
test("Indian calendar boundaries do not depend on device timezone", () => {
  const epoch = Date.parse("2026-09-30T23:25:00Z");
  for (const zone of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
    const before = process.env.TZ;
    process.env.TZ = zone;
    assert.equal(indiaMonth(epoch), "2026-10");
    assert.equal(indiaDay(epoch), "2026-10-01");
    process.env.TZ = before;
  }
});
test("posted totals exclude pending and both own-transfer shapes, not external transfers", () => {
  const rows = [
    tx({ amount_minor: 100 }),
    tx({ amount_minor: 200, status: "PENDING" }),
    tx({
      amount_minor: 300,
      counterparty: { type: "OWN_ACCOUNT", account_id: "b" },
    }),
    tx({ amount_minor: 400, category: "TRANSFERS_OUT" }),
    tx({ amount_minor: 500, direction: "credit", category: "REFUND" }),
    normalize(
      {
        id: "old",
        account: "1234",
        txn_time: 1790810700,
        amount: "100.00",
        type: "DR",
        linked_account: "5678",
        status: "POSTED",
      },
      accounts,
    ).transaction!,
  ];
  const sum = monthlyTotals(rows)[0];
  assert.equal(sum.spend, "500");
  assert.equal(sum.income, "500");
  assert.equal(sum.pending, 1);
});
test("FX uses settlement, missing FX is visible as incomplete rather than guessed", () => {
  const sum = monthlyTotals([
    tx({ amount_minor: 1000, currency: "USD", fx: { inr_minor: 86661 } }),
    tx({ currency: "EUR" }),
  ])[0];
  assert.equal(sum.spend, "86661");
  assert.equal(sum.unvalued, 1);
});
test("latest version wins independent of arrival order and tombstone wins equal tie", () => {
  const old = normalize(
      modern({ status: "PENDING", updated_at: "2026-10-01T00:00:00Z" }),
      accounts,
    ),
    latest = normalize(modern(), accounts);
  assert.equal(newer(old, latest), latest);
  assert.equal(newer(latest, old), latest);
  const deleted = normalize(
    { id: "unique", deleted: true, updated_at: modern().updated_at },
    accounts,
  );
  assert.equal(newer(latest, deleted).deleted, true);
  assert.equal(newer(deleted, latest).deleted, true);
});
test("merchant search reaches older months, normalizes Unicode and details are by ID", () => {
  const old = tx({
    id: "oct-old",
    merchant: "☕ राम Kirana",
    occurred_at: "2025-10-01T00:00:00Z",
    custom: "keep me",
  });
  const rows = [tx(), old];
  const history = indexHistory(rows);
  assert.equal(
    sectionsFor(history, "  KIRANA ", "all")[0].data[0].id,
    "oct-old",
  );
  assert.equal(sectionsFor(history, "राम", "2026-10").length, 0);
  assert.equal(detailFor(rows, "oct-old")?.raw.custom, "keep me");
  assert.equal(
    sectionsFor(history, "Ｃａｆｅ", "all")[0].data[0].merchant,
    "Cafe",
  );
});
test("search keeps full-month totals and a new snapshot refreshes the search index", () => {
  const first = tx({ id: "one", merchant: "Ｃａｆｅ", amount_minor: 101 });
  const other = tx({ id: "two", merchant: "Kirana", amount_minor: 202 });
  const before = sectionsFor(indexHistory([first, other]), "cAfE", "all")[0];
  assert.equal(before.data.length, 1);
  assert.equal(before.totals.spend, "303");
  const updated = tx({
    id: "one",
    merchant: "Updated Cafe",
    amount_minor: 404,
  });
  const after = sectionsFor(
    indexHistory([updated, other]),
    "updated",
    "all",
  )[0];
  assert.equal(after.data[0].amountMinor, "404");
  assert.equal(after.totals.spend, "606");
});
test("real-phone LAN endpoint is configurable and rejects credentials or invalid schemes", () => {
  assert.equal(
    cleanOrigin(" http://192.168.1.50:4010/ "),
    "http://192.168.1.50:4010",
  );
  for (const url of [
    "file:///tmp/db",
    "http://x:password@localhost",
    "http://localhost/v1",
    "http://localhost?x=1",
  ])
    assert.throws(() => cleanOrigin(url));
});
