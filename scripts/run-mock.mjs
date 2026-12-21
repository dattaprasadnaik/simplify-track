import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { ensureMock } from "./setup-mock.mjs";
const child = spawn(process.execPath, [resolve(ensureMock(), "server.js")], {
  stdio: "inherit",
  env: process.env,
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
