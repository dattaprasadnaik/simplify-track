import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import * as SQLite from "expo-sqlite";
import * as Network from "expo-network";
import { Transaction } from "./domain";
import { Repository, State, initialState } from "./storage";
import { HttpApi, SyncEngine } from "./sync";
import { cleanOrigin } from "./selectors";
const defaultOrigin =
  process.env.EXPO_PUBLIC_API_URL ||
  (Platform.OS === "android"
    ? "http://10.0.2.2:4010"
    : "http://localhost:4010");
const database = SQLite.openDatabaseAsync("track-v1.db");
type Session = { repo: Repository; engine: SyncEngine };
export function useTrack() {
  const [rows, setRows] = useState<Transaction[]>([]),
    [state, setState] = useState<State>(initialState);
  const [origin, setOrigin] = useState(defaultOrigin),
    [ready, setReady] = useState(false);
  const [syncing, setSyncing] = useState(false),
    [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null),
    [online, setOnline] = useState(true);
  const current = useRef<Session | null>(null),
    mounted = useRef(true);
  const hydrate = useCallback(async (session: Session) => {
    const [nextRows, nextState] = await Promise.all([
      session.repo.visible(),
      session.repo.state(),
    ]);
    if (current.current === session && mounted.current) {
      setRows(nextRows);
      setState(nextState);
    }
  }, []);
  const sync = useCallback(async () => {
    const session = current.current;
    if (!session) return;
    setSyncing(true);
    setError(null);
    let lastHydrated = 0;
    try {
      await session.engine.sync((p) => {
        if (current.current !== session || !mounted.current) return;
        setProgress(p.count);
        if (p.done || p.count - lastHydrated >= 500) {
          lastHydrated = p.count;
          void hydrate(session);
        }
      });
    } catch (e) {
      if (current.current === session && mounted.current)
        setError(e instanceof Error ? e.message : "Could not reach the server");
    } finally {
      if (current.current === session && mounted.current) {
        await hydrate(session);
        setSyncing(false);
      }
    }
  }, [hydrate]);
  const activate = useCallback(
    async (address: string) => {
      address = cleanOrigin(address);
      const db = await database,
        repo = new Repository(db, address);
      await repo.initialize();
      const session = {
        repo,
        engine: new SyncEngine(repo, new HttpApi(address)),
      };
      current.current = session;
      if (!mounted.current) return;
      setOrigin(address);
      setRows([]);
      setState(initialState());
      setError(null);
      setProgress(0);
      await hydrate(session);
      setReady(true);
    },
    [hydrate],
  );
  useEffect(() => {
    mounted.current = true;
    (async () => {
      const db = await database;
      await new Repository(db, defaultOrigin).initialize();
      const saved = await db.getFirstAsync<{ value: string }>(
        "SELECT value FROM settings WHERE key='origin'",
      );
      await activate(saved?.value ?? defaultOrigin);
      void sync();
    })().catch((e) => {
      setError(String(e));
      setReady(true);
    });
    const app = AppState.addEventListener("change", (value) => {
      if (value === "active") void sync();
    });
    const network = Network.addNetworkStateListener((value) => {
      const connected =
        value.isConnected !== false && value.isInternetReachable !== false;
      if (mounted.current) setOnline(connected);
      if (connected) void sync();
    });
    void Network.getNetworkStateAsync()
      .then((value) => {
        if (mounted.current)
          setOnline(
            value.isConnected !== false && value.isInternetReachable !== false,
          );
      })
      .catch(() => {});
    return () => {
      mounted.current = false;
      app.remove();
      network.remove();
    };
  }, [activate, sync]);
  const changeOrigin = useCallback(
    async (value: string) => {
      if (syncing)
        throw new Error(
          "Wait for this sync to finish before switching servers.",
        );
      const address = cleanOrigin(value),
        db = await database;
      await db.runAsync(
        "INSERT OR REPLACE INTO settings VALUES ('origin',?)",
        address,
      );
      await activate(address);
      void sync();
    },
    [activate, sync, syncing],
  );
  return {
    rows,
    state,
    ready,
    syncing,
    progress,
    error,
    online,
    origin,
    sync,
    changeOrigin,
  };
}
