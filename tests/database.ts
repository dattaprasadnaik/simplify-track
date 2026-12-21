import { DatabaseSync } from "node:sqlite";
import type { Database } from "../src/storage";
// Real SQLite and the same SQL as the phone; a separate writer connection mirrors Expo's exclusive transaction.
export class NodeDatabase implements Database {
  readonly db: DatabaseSync;
  constructor(readonly path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA busy_timeout=5000");
  }
  async execAsync(sql: string) {
    this.db.exec(sql);
  }
  async runAsync(sql: string, ...params: any[]) {
    return this.db.prepare(sql).run(...params);
  }
  async getFirstAsync<T>(sql: string, ...params: any[]) {
    return (this.db.prepare(sql).get(...params) ?? null) as T | null;
  }
  async getAllAsync<T>(sql: string, ...params: any[]) {
    return this.db.prepare(sql).all(...params) as T[];
  }
  async withExclusiveTransactionAsync(body: (tx: Database) => Promise<void>) {
    const tx = new NodeDatabase(this.path);
    tx.db.exec("BEGIN IMMEDIATE");
    try {
      await body(tx);
      tx.db.exec("COMMIT");
    } catch (error) {
      tx.db.exec("ROLLBACK");
      throw error;
    } finally {
      tx.db.close();
    }
  }
  close() {
    this.db.close();
  }
}
