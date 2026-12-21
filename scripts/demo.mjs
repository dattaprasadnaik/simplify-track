import { existsSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { ensureMock } from "./setup-mock.mjs";
if (Number(process.versions.node.split(".")[0]) < 22)
  throw new Error("Use Node 22 LTS or newer");
if (!existsSync("node_modules/expo/bin/cli"))
  execFileSync(process.execPath, [process.env.npm_execpath, "ci"], {
    stdio: "inherit",
  });
const mock = ensureMock(),
  port = process.env.PORT || "4010";
let server;
try {
  const health = await fetch(`http://127.0.0.1:${port}/v1/health`);
  if (!health.ok) throw new Error();
  console.log(`Reusing mock server on port ${port}`);
} catch {
  server = spawn(process.execPath, [resolve(mock, "server.js")], {
    stdio: "inherit",
    env: process.env,
  });
  let healthy = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      healthy = (await fetch(`http://127.0.0.1:${port}/v1/health`)).ok;
    } catch {}
    if (healthy || server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!healthy) {
    server.kill();
    throw new Error("Mock server did not start");
  }
}
console.log(
  "Android APK users: open Connection settings and enter this computer’s LAN IP on port " +
    port,
);
const expo = spawn(
  process.execPath,
  ["node_modules/expo/bin/cli", "start", "--lan"],
  { stdio: "inherit", env: process.env },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    expo.kill(signal);
    server?.kill(signal);
  });
expo.on("exit", (code) => {
  server?.kill();
  process.exit(code ?? 0);
});
