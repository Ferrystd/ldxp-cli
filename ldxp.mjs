#!/usr/bin/env node
import { service, specs } from "./core.mjs";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync, mkdirSync, existsSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { z } from "zod";
const home = join(homedir(), ".ldxp"),
  auth = join(home, "login.xml");
function ps(script, stdio = "pipe") {
  return execFileSync(
    "powershell.exe",
    ["-NoProfile", "-Command", "$ErrorActionPreference='Stop';" + script],
    {
      env: { ...process.env, LDXP_AUTH: auth },
      stdio,
      encoding: "utf8",
      windowsHide: true,
    },
  );
}
function getService() {
  let token = process.env.LDXP_TOKEN;
  if (!token && existsSync(auth))
    token = ps(
      '$s=Import-Clixml -LiteralPath $env:LDXP_AUTH;[Console]::Write([Net.NetworkCredential]::new("",$s).Password)',
    );
  if (!token) throw Error("请先运行 ldxp login 或设置 LDXP_TOKEN");
  token = token.trim();
  if (token.startsWith("{")) {
    const o = JSON.parse(token);
    token = o.value || o.token;
  }
  if (typeof token !== "string" || !token || /[\r\n]/.test(token))
    throw Error("登录凭据格式错误");
  async function post(path, body) {
    const r = await fetch("https://www.ldxp.cn/merchantApi/" + path, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/plain, */*",
        "Merchant-Token": token,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw Error(path + " HTTP " + r.status);
    const result = await r.json().catch(() => {
      throw Error("响应不是 JSON，请检查网页登录或验证要求");
    });
    if (result?.code !== 1)
      throw Error(
        path +
          " 请求失败，业务码 " +
          Number(result?.code) +
          "，请检查登录和权限",
      );
    return result.data;
  }
  return service(
    post,
    join(home, "backups"),
    createHash("sha256").update(token).digest("hex"),
  );
}
const [cmd, ...args] = process.argv.slice(2);
async function main() {
  if (cmd === "mcp") {
    const { McpServer } =
      await import("@modelcontextprotocol/sdk/server/mcp.js");
    const { StdioServerTransport } =
      await import("@modelcontextprotocol/sdk/server/stdio.js");
    const server = new McpServer({ name: "ldxp", version: "1.0.0" });
    for (const [op, [description, shape]] of Object.entries(specs)) {
      server.registerTool(
        "ldxp_" + op,
        {
          description,
          inputSchema: z.object(shape).strict(),
          annotations: {
            readOnlyHint: !["apply", "plan", "backup", "rollback"].includes(op),
            destructiveHint: op === "apply",
          },
        },
        async (input) => {
          try {
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify(await getService()(op, input)),
                },
              ],
            };
          } catch (e) {
            return {
              isError: true,
              content: [{ type: "text", text: e.message }],
            };
          }
        },
      );
    }
    return server.connect(new StdioServerTransport());
  }
  if (cmd === "login") {
    mkdirSync(home, { recursive: true });
    ps(
      '$s=Read-Host "Merchant token (hidden)" -AsSecureString;if(!$s.Length){throw "Empty token"};$s | Export-Clixml -LiteralPath $env:LDXP_AUTH',
      "inherit",
    );
    console.log("已加密保存，运行 ldxp list 验证。");
    return;
  }
  if (cmd === "logout") {
    if (existsSync(auth)) unlinkSync(auth);
    return;
  }
  if (!cmd || ["help", "--help", "-h"].includes(cmd)) {
    console.log(
      "ldxp login | logout | mcp | <命令> [JSON | @文件 | - 标准输入]",
    );
    for (const [name, [desc, shape]] of Object.entries(specs))
      console.log(name, desc, Object.keys(shape).join(" "));
    return;
  }
  if (!Object.hasOwn(specs, cmd) || args.length > 1)
    throw Error("请运行 ldxp help 查看用法");
  const s = args[0] ?? "{}";
  const input = JSON.parse(
    (s === "-" || s.startsWith("@")
      ? readFileSync(s === "-" ? 0 : s.slice(1), "utf8")
      : s
    ).replace(/^\uFEFF/, ""),
  );
  const result = await getService()(cmd, input);
  console.log(JSON.stringify(result, null, 2));
  if (cmd === "apply" && result.results.some((r) => !r.ok))
    process.exitCode = 2;
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
