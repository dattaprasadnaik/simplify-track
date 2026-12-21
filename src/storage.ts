import { Account, Entry, Raw, Transaction, newer, normalize } from './domain';

export interface Database {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: any[]): Promise<any>;
  getFirstAsync<T>(sql: string, ...params: any[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: any[]): Promise<T[]>;
  withTransactionAsync(body: () => Promise<void>): Promise<void>;
}
export type State = {
  phase: 'full' | 'delta' | 'idle'; cursor: string | null; token: string | null;
  accounts: Account[]; complete: boolean; lastSynced: string | null; fullPages: number;
};
export const initialState = (): State => ({ phase: 'full', cursor: null, token: null, accounts: [], complete: false, lastSynced: null, fullPages: 0 });

export class Repository {
  constructor(readonly db: Database, readonly dataset: string) {}
  async initialize() {
    await this.db.execAsync(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS records (dataset TEXT NOT NULL, area TEXT NOT NULL, id TEXT NOT NULL,
        version REAL NOT NULL, deleted INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(dataset,area,id));
      CREATE TABLE IF NOT EXISTS sync_state (dataset TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  }
  async state(): Promise<State> {
    const row = await this.db.getFirstAsync<{ payload: string }>('SELECT payload FROM sync_state WHERE dataset=?', this.dataset);
    return row ? JSON.parse(row.payload) : initialState();
  }
  private async putState(s: State) {
    await this.db.runAsync('INSERT OR REPLACE INTO sync_state(dataset,payload) VALUES (?,?)', this.dataset, JSON.stringify(s));
  }
  async setAccounts(accounts: Account[]) {
    await this.db.withTransactionAsync(async () => { const s = await this.state(); s.accounts = accounts; await this.putState(s); });
  }
  async beginDelta() {
    await this.db.withTransactionAsync(async () => {
      const s = await this.state();
      if (s.phase !== 'idle') return;
      await this.db.runAsync('DELETE FROM records WHERE dataset=? AND area=?', this.dataset, 'stage');
      await this.db.runAsync("INSERT INTO records SELECT dataset,'stage',id,version,deleted,payload FROM records WHERE dataset=? AND area='live'", this.dataset);
      s.phase = 'delta'; s.cursor = null; await this.putState(s);
    });
  }
  async restartFull() {
    // Only staging is discarded. The user keeps their last complete snapshot.
    await this.db.withTransactionAsync(async () => {
      const s = await this.state();
      await this.db.runAsync("DELETE FROM records WHERE dataset=? AND area='stage'", this.dataset);
      await this.db.runAsync("INSERT INTO records SELECT dataset,'stage',id,version,deleted,payload FROM records WHERE dataset=? AND area='live' AND deleted=1", this.dataset);
      s.phase = 'full'; s.cursor = null; s.token = null; s.fullPages = 0; await this.putState(s);
    });
  }
  async page(items: Raw[], next: string | null, token: string) {
    await this.db.withTransactionAsync(async () => {
      const s = await this.state();
      // Validate the entire page before advancing its cursor.
      const entries = items.map(raw => normalize(raw, s.accounts));
      for (const entry of entries) {
        const candidates = await this.db.getAllAsync<{ payload: string }>(
          'SELECT payload FROM records WHERE dataset=? AND id=?', this.dataset, entry.id);
        const winner = candidates.reduce((best, row) => newer(best, JSON.parse(row.payload)), entry);
        await this.db.runAsync('INSERT OR REPLACE INTO records VALUES (?,?,?,?,?,?)',
          this.dataset, 'stage', winner.id, winner.version, winner.deleted ? 1 : 0, JSON.stringify(winner));
      }
      s.cursor = next;
      if (s.phase === 'full') {
        s.fullPages++;
        if (next === null) { s.phase = 'delta'; s.token = token; }
      } else if (next === null) {
        // Data, token and completion marker become durable in one commit.
        await this.db.runAsync("DELETE FROM records WHERE dataset=? AND area='live'", this.dataset);
        await this.db.runAsync("INSERT INTO records SELECT dataset,'live',id,version,deleted,payload FROM records WHERE dataset=? AND area='stage'", this.dataset);
        await this.db.runAsync("DELETE FROM records WHERE dataset=? AND area='stage'", this.dataset);
        s.phase = 'idle'; s.complete = true; s.token = token; s.lastSynced = new Date().toISOString();
      }
      await this.putState(s);
    });
  }
  async visible(): Promise<Transaction[]> {
    const s = await this.state();
    const rows = await this.db.getAllAsync<{ payload: string }>(
      'SELECT payload FROM records WHERE dataset=? AND area=? AND deleted=0', this.dataset, s.complete ? 'live' : 'stage');
    return rows.map(r => (JSON.parse(r.payload) as Entry).transaction!).sort((a, b) => b.occurredAt - a.occurredAt || a.id.localeCompare(b.id));
  }
  async stagedCount() {
    const row = await this.db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM records WHERE dataset=? AND area='stage' AND deleted=0", this.dataset);
    return row?.n ?? 0;
  }
}
