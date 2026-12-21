import { Transaction, indiaMonth, monthlyTotals, searchKey } from "./domain";
export function sectionsFor(rows: Transaction[], query: string, month: string) {
  const needle = searchKey(query),
    totals = new Map(monthlyTotals(rows).map((m) => [m.key, m]));
  const groups = new Map<string, Transaction[]>();
  for (const row of rows) {
    const key = indiaMonth(row.occurredAt);
    if (month !== "all" && month !== key) continue;
    if (needle && !searchKey(row.merchant).includes(needle)) continue;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, data]) => ({ key, data, totals: totals.get(key)! }));
}
export function detailFor(rows: Transaction[], id: string | null) {
  return rows.find((t) => t.id === id);
}
export function cleanOrigin(value: string): string {
  const url = new URL(value.trim());
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error(
      "Use an http:// or https:// server address with no path, query or login.",
    );
  }
  return url.origin;
}
