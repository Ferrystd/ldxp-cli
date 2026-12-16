import test from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { service, specs } from "./core.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
function fixture() {
  const db = ["A b", "ＡＢ"].map((name, i) => ({
    name,
    id: i + 1,
    description: "old",
    category_id: 2,
    status: 0,
    price: "10.00",
    stock_count: i,
  }));
  const dir = mkdtempSync(join(tmpdir(), "ldxp-"));
  const post = async (path, p) => {
    if (path === "Goods/list") return { total: 2, list: [db[p.current - 1]] };
    const g = db[p.id - 1];
    if (path === "Goods/info") return structuredClone(g);
    if (path === "Goods/statusUpdate" && p.id === 2) throw Error("failed");
    Object.assign(g, p);
  };
  return { db, run: service(post, dir, "test") };
}
test("audit and backup", async () => {
  const { run } = fixture();
  const a = await run("audit", { rules: [{ keyword: "ab", category_id: 3 }] });
  assert.deepEqual(
    [a.count, a.duplicates.length, a.out.length, a.suggestions.length],
    [2, 1, 1, 2],
  );
  assert.equal(
    JSON.parse(readFileSync((await run("backup")).path)).details.length,
    2,
  );
});
test("preview, confirmation, partial failure, recovery", async () => {
  const { run, db } = fixture();
  const { plan } = await run("plan", {
    changes: [
      {
        id: 1,
        name: "new",
        description: "text",
        percent: 15,
        category_id: 3,
        status: 1,
      },
      { id: 2, add: 3, status: 1 },
    ],
  });
  await assert.rejects(run("apply", { plan }));
  assert.equal(db[0].name, "A b");
  const apply = (plan) => run("apply", { plan, confirm: "APPLY" });
  assert.deepEqual(
    (await apply(plan)).results.map((r) => r.ok),
    [true, false],
  );
  assert.equal(db[0].price, 11.5);
  await assert.rejects(apply(plan));
  db[0].name = "manual";
  const undo = await run("rollback", { plan });
  assert.equal(undo.skipped.length, 1);
  await apply(undo.plan);
  assert.equal(db[0].name, "manual");
  assert.equal(db[0].status, 0);
  assert.equal(db[1].price, "10.00");
});
test("invalid edits and conflicts", async () => {
  const { run, db } = fixture();
  for (const patch of [{ price: -1 }, { price: 1, add: 2 }, { unknown: 1 }])
    await assert.rejects(run("plan", { changes: [{ id: 1, ...patch }] }));
  const { plan } = await run("plan", { changes: [{ id: 1, price: 12 }] });
  db[0].price = 13;
  assert.equal(
    (await run("apply", { plan, confirm: "APPLY" })).results[0].ok,
    false,
  );
  assert.equal(db[0].price, 13);
});
test("MCP handshake and validation without network", async () => {
  const client = new Client({ name: "test", version: "1" });
  const args = ["--import", "./mock-fetch.mjs", resolve("ldxp.mjs")];
  const env = { LDXP_TOKEN: "mock" };
  const cli = JSON.parse(
    execFileSync(process.execPath, [...args, "list"], {
      env: { ...process.env, ...env },
    }),
  );
  assert.equal(cli.list[0].id, 123);
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [...args, "mcp"],
      env,
    }),
  );
  try {
    assert.equal(
      (await client.listTools()).tools.length,
      Object.keys(specs).length,
    );
    const output = await client.callTool({ name: "ldxp_list", arguments: {} });
    assert.deepEqual(JSON.parse(output.content[0].text), cli);
    assert.ok(
      (await client.callTool({ name: "ldxp_apply", arguments: {} })).isError,
    );
  } finally {
    await client.close();
  }
});
