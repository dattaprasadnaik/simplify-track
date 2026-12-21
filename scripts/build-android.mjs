import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
execFileSync(
  process.execPath,
  [
    "node_modules/expo/bin/cli",
    "prebuild",
    "--platform",
    "android",
    "--no-install",
  ],
  { stdio: "inherit" },
);
const gradle = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
execFileSync(
  gradle,
  [
    "assembleRelease",
    "-PreactNativeArchitectures=arm64-v8a,x86_64",
    "--console=plain",
  ],
  {
    cwd: "android",
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, NODE_ENV: "production" },
  },
);
mkdirSync("artifacts", { recursive: true });
copyFileSync(
  "android/app/build/outputs/apk/release/app-release.apk",
  "artifacts/simplify-track.apk",
);
console.log(
  "Installable preview: artifacts/simplify-track.apk (development signing; not a store release).",
);
