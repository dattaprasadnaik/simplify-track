import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
export const MOCK_COMMIT = "55038452386859f55143f32a4e4c9c09f3dc64ba";
export function ensureMock() {
  const dir = resolve(process.env.MOCK_API_DIR || ".mock-api");
  if (!existsSync(resolve(dir, "server.js"))) {
    if (process.env.MOCK_API_DIR)
      throw new Error("MOCK_API_DIR must contain server.js");
    execFileSync(
      "git",
      [
        "clone",
        "--quiet",
        "https://github.com/simplify-money/track-api-mock.git",
        dir,
      ],
      { stdio: "inherit" },
    );
    execFileSync(
      "git",
      ["-C", dir, "checkout", "--quiet", "--detach", MOCK_COMMIT],
      { stdio: "inherit" },
    );
  }
  return dir;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  console.log(ensureMock());
