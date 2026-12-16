/**
 * Read-only lock invariants (src/api/read-only.ts): writes are refused by
 * default before any request or token mint, reads still go through, the lock
 * can be turned off explicitly, a bad value stops the server, and the tool
 * error names the cause. `fetch` is mocked. Run by `npm test`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { isReadOnly } from "../src/api/read-only.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN_PATH = join(tmpdir(), `procore-mcp-verify-read-only-${process.pid}.json`);
process.env.PROCORE_ENV = "sandbox";
process.env.PROCORE_CLIENT_ID = "test-id";
process.env.PROCORE_CLIENT_SECRET = "test-secret";
process.env.PROCORE_TOKEN_PATH = TOKEN_PATH;
process.env.PROCORE_GRANT_TYPE = "client_credentials";
delete process.env.PROCORE_COMPANY_ID;
delete process.env.PROCORE_READ_ONLY;

const TOKEN_URL = "https://login-sandbox.procore.com/oauth/token";
const PATH = "/rest/v1.0/projects";
let apiMethods: string[] = [];
let mints = 0;
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (String(url) === TOKEN_URL) {
    mints++;
    return json({ access_token: "tok", token_type: "Bearer", expires_in: 5400 });
  }
  apiMethods.push(init?.method ?? "GET");
  return json({ ok: true });
}) as typeof fetch;
const json = (obj: unknown) =>
  new Response(JSON.stringify(obj), { status: 200, headers: { "content-type": "application/json" } });

async function main(): Promise<void> {
  // ---- parsing ----
  for (const [raw, want] of [[undefined, true], ["", true], [" true ", true], ["TRUE", true], ["false", false], ["False", false]] as const) {
    if (raw === undefined) delete process.env.PROCORE_READ_ONLY;
    else process.env.PROCORE_READ_ONLY = raw;
    assert.equal(isReadOnly(), want, `value ${JSON.stringify(raw)}`);
  }
  for (const bad of ["yes", "no", "0", "1", "off", "flase"]) {
    process.env.PROCORE_READ_ONLY = bad;
    assert.throws(() => isReadOnly(), /PROCORE_READ_ONLY must be "true" or "false"/, `"${bad}" must be rejected`);
  }
  delete process.env.PROCORE_READ_ONLY;

  const { procoreApiCall } = await import("../src/api/client.js");

  // ---- default: writes refused before any token or request, reads allowed ----
  for (const m of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
    apiMethods = [];
    mints = 0;
    await assert.rejects(
      procoreApiCall({ method: m, path: PATH, body: { name: "x" } }),
      (err: Error) => err.name === "ReadOnlyBlocked" && /nothing was sent to Procore/.test(err.message),
      `${m} must be blocked`
    );
    assert.deepEqual(apiMethods, [], `${m}: no request sent`);
    assert.equal(mints, 0, `${m}: no token minted`);
  }
  apiMethods = [];
  const ok = await procoreApiCall({ method: "GET", path: PATH });
  assert.equal(ok.status, 200);
  assert.deepEqual(apiMethods, ["GET"], "GET still reaches Procore");

  // ---- explicit opt-out allows writes ----
  process.env.PROCORE_READ_ONLY = "false";
  apiMethods = [];
  assert.equal((await procoreApiCall({ method: "POST", path: PATH, body: {} })).status, 200);
  assert.deepEqual(apiMethods, ["POST"]);
  delete process.env.PROCORE_READ_ONLY;

  // ---- the tool result names the lock and says not to retry ----
  const { handleCallApi } = await import("../src/tools/handlers/call-api.js");
  const result = await handleCallApi({ method: "DELETE", path: PATH });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /read_only/);
  assert.match(result.content[0].text, /Read-only mode: DELETE requests are blocked/);

  // ---- a bad value stops the server at startup ----
  const child = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, PROCORE_READ_ONLY: "maybe", PROCORE_GRANT_TYPE: "authorization_code" },
  });
  assert.equal(child.status, 1, `startup must exit 1, stderr: ${child.stderr}`);
  assert.match(child.stderr, /^ERROR: PROCORE_READ_ONLY must be "true" or "false".*"maybe"/m);
  assert.equal(child.stdout, "", "nothing on stdout (the MCP protocol channel)");

  console.log("verify-read-only: writes blocked by default, reads allowed, opt-out works");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => rmSync(TOKEN_PATH, { force: true }));
