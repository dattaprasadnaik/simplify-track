import { Transaction, indiaMonth, monthlyTotals, searchKey } from "./domain";
export function indexHistory(rows: Transaction[]) {
  const totals = monthlyTotals(rows);
  return {
    totals,
    totalsByMonth: new Map(totals.map((month) => [month.key, month])),
    entries: rows.map((row) => ({
      row,
      month: indiaMonth(row.occurredAt),
      merchant: searchKey(row.merchant),
    })),
  };
}
export function sectionsFor(
  history: ReturnType<typeof indexHistory>,
  query: string,
  month: string,
) {
  const needle = searchKey(query);
  const groups = new Map<string, Transaction[]>();
  for (const { row, month: key, merchant } of history.entries) {
    if (month !== "all" && month !== key) continue;
    if (needle && !merchant.includes(needle)) continue;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, data]) => ({
      key,
      data,
      totals: history.totalsByMonth.get(key)!,
    }));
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
