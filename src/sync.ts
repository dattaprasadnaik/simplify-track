import { Account, Raw } from "./domain";
import { Repository } from "./storage";
import { cleanOrigin } from "./selectors";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter: number = 0,
  ) {
    super(`Server returned ${status}`);
  }
}
export type Page = {
  items: Raw[];
  next_cursor: string | null;
  sync_token: string;
};
export interface Api {
  accounts(): Promise<Account[]>;
  full(cursor: string | null): Promise<Page>;
  changes(token: string, cursor: string | null): Promise<Page>;
}
export function retryAfterMs(value: string | null, now = Date.now()): number {
  if (!value) return 0;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : 0;
}
export class HttpApi implements Api {
  readonly origin: string;
  constructor(
    origin: string,
    readonly fetcher: typeof fetch = fetch,
    readonly delay: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    this.origin = cleanOrigin(origin);
  }
  async get(path: string): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      let failure: unknown;
      try {
        const response = await this.fetcher(this.origin + path, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok)
          throw new HttpError(
            response.status,
            retryAfterMs(response.headers.get("Retry-After")),
          );
        return await response.json();
      } catch (error) {
        failure = error;
      } finally {
        clearTimeout(timeout);
      }
      const retryable =
        !(failure instanceof HttpError) ||
        failure.status === 429 ||
        failure.status >= 500;
      if (!retryable || attempt >= 4) throw failure;
      const backoff =
        Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
      await this.delay(
        Math.max(
          backoff,
          failure instanceof HttpError ? failure.retryAfter : 0,
        ),
      );
    }
  }
  async accounts() {
    const body = await this.get("/v1/accounts");
    if (!Array.isArray(body.items))
      throw new Error("Invalid accounts response");
    return body.items as Account[];
  }
  private async page(path: string): Promise<Page> {
    const body = await this.get(path);
    if (
      !Array.isArray(body.items) ||
      !(body.next_cursor === null || typeof body.next_cursor === "string") ||
      typeof body.sync_token !== "string"
    ) {
      throw new Error("Invalid page response; saved data is unchanged");
    }
    return body;
  }
  full(cursor: string | null) {
    return this.page(
      "/v1/transactions?limit=100" +
        (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
    );
  }
  changes(token: string, cursor: string | null) {
    return this.page(
      "/v1/transactions/changes?limit=100&since=" +
        encodeURIComponent(token) +
        (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
    );
  }
}
export type Progress = { count: number; phase: string; done: boolean };
export class SyncEngine {
  private flight: Promise<void> | null = null;
  constructor(
    readonly repo: Repository,
    readonly api: Api,
  ) {}
  // Every trigger (refresh, foreground, reconnect) joins the same writer.
  sync(progress: (p: Progress) => void = () => {}): Promise<void> {
    if (this.flight) return this.flight;
    this.flight = this.run(progress).finally(() => {
      this.flight = null;
    });
    return this.flight;
  }
  private async run(progress: (p: Progress) => void) {
    const old = await this.repo.state();
    try {
      await this.repo.setAccounts(await this.api.accounts());
    } catch (error) {
      if (!old.accounts.length) throw error;
    }
    await this.repo.beginDelta();
    let recovered = false,
      pages = 0;
    while (true) {
      const state = await this.repo.state();
      if (++pages > 10000)
        throw new Error("Server pagination did not finish; saved data is safe");
      let page: Page;
      try {
        page =
          state.phase === "full"
            ? await this.api.full(state.cursor)
            : await this.api.changes(state.token!, state.cursor);
      } catch (error) {
        if (
          error instanceof HttpError &&
          (error.status === 410 || error.status === 400) &&
          !recovered
        ) {
          recovered = true;
          await this.repo.restartFull();
          continue;
        }
        throw error;
      }
      if (page.next_cursor !== null && page.next_cursor === state.cursor)
        throw new Error("Server repeated its cursor; saved data is safe");
      await this.repo.page(page.items, page.next_cursor, page.sync_token);
      const after = await this.repo.state();
      const done = after.phase === "idle";
      progress({
        count: done
          ? (await this.repo.visible()).length
          : await this.repo.stagedCount(),
        phase: after.phase,
        done,
      });
      if (done) return;
    }
  }
}
