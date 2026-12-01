import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Spawned as real child processes (not imported) because both scripts are top-level, side-effecting CLIs
// that call process.exit — and because this proves the actual entry point refuses, not just some exported
// helper. NODE_ENV=production makes the guard fire before either script ever opens a database connection,
// so this never touches the real dev database (see the shared Rules in this session).
const backendRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

function runScript(relativeScript: string) {
  return spawnSync(process.execPath, ["--import", "tsx", relativeScript], {
    cwd: backendRoot,
    env: { ...process.env, NODE_ENV: "production" },
    encoding: "utf8",
  });
}

describe("db:seed and db:demo refuse to run in production", () => {
  test("db:seed", () => {
    const result = runScript("prisma/seed.ts");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /production/i);
  });

  test("db:demo", () => {
    const result = runScript("prisma/demo.ts");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /production/i);
  });

  test("db:demo --skip-reset is also refused (not only the reset path)", () => {
    const skipResetResult = spawnSync(process.execPath, ["--import", "tsx", "prisma/demo.ts", "--skip-reset"], {
      cwd: backendRoot,
      env: { ...process.env, NODE_ENV: "production" },
      encoding: "utf8",
    });
    assert.notEqual(skipResetResult.status, 0);
    assert.match(skipResetResult.stderr, /production/i);
  });
});
