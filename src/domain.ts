export type Raw = Record<string, any>;
export type Account = {
  id: string;
  last4: string;
  bank: string;
  nickname?: string;
  type: string;
};
export type Transaction = {
  id: string;
  accountId: string;
  merchant: string;
  category: string;
  status: string;
  occurredAt: number;
  updatedAt: number;
  direction: "debit" | "credit";
  amountMinor: string;
  currency: string;
  inrMinor: string | null;
  ownTransfer: boolean;
  raw: Raw;
};
export type Entry = {
  id: string;
  version: number;
  deleted: boolean;
  transaction?: Transaction;
  raw: Raw;
};

export function integer(value: unknown): string {
  if (typeof value === "number" && !Number.isSafeInteger(value))
    throw new Error("Unsafe money value");
  if (!/^-?\d+$/.test(String(value)))
    throw new Error("Invalid minor-unit amount");
  return BigInt(String(value)).toString();
}

// Legacy amounts are decimal strings, never parseFloat(amount) * 100.
export function decimalToMinor(value: unknown): string {
  if (typeof value !== "string" || !/^-?\d+(\.\d{1,2})?$/.test(value))
    throw new Error("Invalid decimal amount");
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return (negative ? -minor : minor).toString();
}

export function normalize(raw: Raw, accounts: Account[]): Entry {
  if (raw.id === undefined || raw.id === null || String(raw.id) === "")
    throw new Error("Missing transaction ID");
  const id = String(raw.id);
  if (raw.deleted) {
    const version = Date.parse(raw.updated_at);
    if (!Number.isFinite(version))
      throw new Error("Deletion has no valid version");
    return { id, version, deleted: true, raw };
  }
  const legacy = raw.occurred_at === undefined;
  const occurredAt = legacy
    ? Number(raw.txn_time) * 1000
    : Date.parse(raw.occurred_at);
  const updatedAt = raw.updated_at ? Date.parse(raw.updated_at) : occurredAt;
  if (!Number.isFinite(occurredAt) || !Number.isFinite(updatedAt))
    throw new Error("Invalid transaction date");
  const direction =
    raw.direction ?? ({ DR: "debit", CR: "credit" } as Raw)[raw.type];
  if (direction !== "debit" && direction !== "credit")
    throw new Error("Unknown money direction");
  const accountId =
    raw.account_id ??
    accounts.find((a) => a.last4 === String(raw.account))?.id ??
    String(raw.account ?? "unknown");
  const amountMinor = legacy
    ? decimalToMinor(raw.amount)
    : integer(raw.amount_minor);
  const currency = raw.currency ?? (legacy ? "INR" : "");
  const inrMinor =
    currency === "INR"
      ? amountMinor
      : raw.fx?.inr_minor != null
        ? integer(raw.fx.inr_minor)
        : null;
  const transaction: Transaction = {
    id,
    accountId,
    occurredAt,
    updatedAt,
    direction,
    amountMinor,
    currency,
    inrMinor,
    merchant:
      String(raw.merchant ?? raw.merchant_name ?? "").trim() ||
      "Unknown merchant",
    category: String(raw.category ?? "UNCATEGORISED"),
    status: String(raw.status ?? "UNKNOWN"),
    // A TRANSFER category alone is not enough: external transfers still count.
    ownTransfer:
      raw.counterparty?.type === "OWN_ACCOUNT" ||
      accounts.some(
        (a) =>
          a.last4 === String(raw.linked_account) || a.id === raw.linked_account,
      ),
    raw,
  };
  return { id, version: updatedAt, deleted: false, transaction, raw };
}

export function newer(incoming: Entry, existing?: Entry): Entry {
  if (!existing || incoming.version > existing.version) return incoming;
  if (incoming.version < existing.version) return existing;
  // Deletion wins equal-version ties; a replay cannot resurrect it.
  if (incoming.deleted !== existing.deleted)
    return incoming.deleted ? incoming : existing;
  return existing;
}

const IST_OFFSET = 330 * 60 * 1000;
export function indiaDay(epoch: number): string {
  return new Date(epoch + IST_OFFSET).toISOString().slice(0, 10);
}
export function indiaMonth(epoch: number): string {
  return indiaDay(epoch).slice(0, 7);
}
// Reuse ICU formatters: constructing them per row makes native keystrokes expensive.
const monthFormatter = new Intl.DateTimeFormat("en-IN", {
  month: "long",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
const dateOptions = {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
} as const;
const dayFormatter = new Intl.DateTimeFormat("en-IN", dateOptions);
const timeFormatter = new Intl.DateTimeFormat("en-IN", {
  ...dateOptions,
  hour: "2-digit",
  minute: "2-digit",
});
export function monthLabel(month: string): string {
  return monthFormatter.format(new Date(month + "-15T12:00:00Z"));
}
export function dateLabel(epoch: number, time = false): string {
  return (time ? timeFormatter : dayFormatter).format(epoch);
}

// Group digits as 12,34,567 and retain every paise, including values above 2^53.
export function money(minor: string | bigint, currency = "INR"): string {
  const n = BigInt(minor);
  const abs = (n < 0n ? -n : n).toString().padStart(3, "0");
  const whole = abs.slice(0, -2),
    tail = whole.slice(-3),
    head = whole.slice(0, -3);
  const grouped = head
    ? head.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + tail
    : tail;
  return `${n < 0n ? "−" : ""}${currency === "INR" ? "₹" : currency + " "}${grouped}.${abs.slice(-2)}`;
}
export type Month = {
  key: string;
  spend: string;
  income: string;
  count: number;
  unvalued: number;
  pending: number;
};
export function monthlyTotals(transactions: Transaction[]): Month[] {
  const months = new Map<
    string,
    {
      spend: bigint;
      income: bigint;
      count: number;
      unvalued: number;
      pending: number;
    }
  >();
  for (const t of transactions) {
    const key = indiaMonth(t.occurredAt);
    let m = months.get(key);
    if (!m) {
      m = { spend: 0n, income: 0n, count: 0, unvalued: 0, pending: 0 };
      months.set(key, m);
    }
    m.count++;
    if (t.status !== "POSTED") {
      m.pending++;
      continue;
    }
    if (t.ownTransfer) continue;
    if (t.inrMinor === null) {
      m.unvalued++;
      continue;
    }
    // Refund credits are money received, not a fabricated adjustment to an earlier month.
    if (t.direction === "debit") m.spend += BigInt(t.inrMinor);
    else m.income += BigInt(t.inrMinor);
  }
  return [...months]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, v]) => ({
      ...v,
      key,
      spend: v.spend.toString(),
      income: v.income.toString(),
    }));
}
export function searchKey(value: string): string {
  return value.normalize("NFKC").toLowerCase().trim();
}
