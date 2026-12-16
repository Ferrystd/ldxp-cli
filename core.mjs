import { z } from "zod";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const id = z.number().int().positive().safe();
const type = z.enum(["card", "article", "resource", "equity"]);
const filter = {
  goods_type: type.default("card"),
  is_proxy: z.enum(["0", "1"]).default("1"),
  status: z.union([z.literal(999), z.literal(0), z.literal(1)]).default(999),
  name: z.string().default(""),
  category_id: id.optional(),
};
const edit = z
  .object({
    id,
    name: z.string().trim().min(1).optional(),
    description: z.string().optional(),
    category_id: id.optional(),
    status: z.union([z.literal(0), z.literal(1)]).optional(),
    price: z.number().positive().finite().optional(),
    percent: z.number().gt(-100).finite().optional(),
    add: z.number().finite().optional(),
  })
  .strict();
const key = z.string().regex(/^[a-f0-9]{64}$/);
export const specs = {
  list: [
    "分页查询商品",
    { ...filter, current: id.default(1), pageSize: id.max(100).default(50) },
  ],
  info: ["查看商品可编辑字段", { id }],
  categories: ["查询分类树", { goods_type: type.default("card") }],
  sources: [
    "分页搜索货源",
    {
      goods_type: type.default("card"),
      keywords: z.string().min(1),
      current: id.default(1),
      pageSize: id.max(100).default(50),
    },
  ],
  link: ["获取商品链接", { id }],
  backup: ["备份所选范围内的商品详情到本机", { ...filter }],
  audit: [
    "扫描同名商品及缺货，按关键词建议分类，不写入",
    {
      ...filter,
      rules: z
        .array(
          z
            .object({ keyword: z.string().trim().min(1), category_id: id })
            .strict(),
        )
        .default([]),
    },
  ],
  plan: [
    "预览批量修改并备份原详情，percent 表示涨跌百分数，add 表示增减金额",
    { changes: z.array(edit).min(1).max(100) },
  ],
  rollback: ["生成已执行计划的反向预览，仅恢复仍匹配的字段", { plan: key }],
  apply: [
    "实际写入店铺，须先展示预览并取得用户明确同意",
    { plan: key, confirm: z.literal("APPLY") },
  ],
};
const digest = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const norm = (s) =>
  String(s ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "");
const fields = ["name", "description", "category_id", "price", "status"];
const same = (k, a, b) =>
  ["price", "category_id", "status"].includes(k)
    ? a != null &&
      b != null &&
      String(a).trim() !== "" &&
      String(b).trim() !== "" &&
      Number(a) === Number(b)
    : a === b;
function summary(g) {
  return {
    id: g.id,
    goods_type: g.goods_type,
    name: g.name,
    price: g.price,
    status: g.status,
    category_id: g.category_id ?? g.goods_category_id,
    stock: g.extend?.stock_count ?? g.stock_count,
  };
}
export function service(post, dir, account) {
  const file = (k) => join(dir, k + ".json");
  function save(data) {
    mkdirSync(dir, { recursive: true });
    const obj = { account, time: new Date().toISOString(), ...data },
      k = digest(obj);
    writeFileSync(file(k), JSON.stringify(obj, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
    return k;
  }
  async function info(id) {
    const g = await post("Goods/info", { id });
    if (
      !g ||
      typeof g.name !== "string" ||
      (g.id != null && Number(g.id) !== id)
    )
      throw Error("商品详情异常 " + id);
    return { ...g, id: g.id ?? id };
  }
  async function page(url, args) {
    const d = await post(url, args);
    if (!Array.isArray(d?.list)) throw Error("列表格式异常");
    return d;
  }
  async function scan(filter) {
    const rows = [],
      seen = new Set();
    for (let current = 1; current <= 1000; current++) {
      const { list, total } = await page("Goods/list", {
        ...filter,
        current,
        pageSize: 50,
      });
      for (const g of list) {
        const n = id.parse(Number(g.id));
        if (seen.has(n)) throw Error("分页有重复，请重试");
        seen.add(n);
        rows.push(g);
      }
      if (total != null && rows.length === Number(total)) return rows;
      if (!list.length) {
        if (total != null) throw Error("商品数量发生变化，请重试");
        return rows;
      }
    }
    throw Error("超出分页上限");
  }
  function preview(rows) {
    if (!rows.length) throw Error("没有可修改的字段");
    const plan = save({ rows });
    return {
      plan,
      backup: file(plan),
      changes: rows.map(({ before, after }) => ({
        id: before.id,
        title: before.name,
        before: Object.fromEntries(
          Object.keys(after).map((k) => [k, before[k]]),
        ),
        after,
      })),
    };
  }
  return async function run(op, input = {}) {
    if (!Object.hasOwn(specs, op)) throw Error("未知命令");
    const a = z.object(specs[op][1]).strict().parse(input);
    if (op === "categories") return post("GoodsCategory/listAll", a);
    if (op === "link") return post("Goods/getLink", a);
    if (op === "info") {
      const g = await info(a.id);
      return { ...summary(g), description: g.description };
    }
    if (op === "sources" || op === "list") {
      const { list, total } = await page(
        op === "sources" ? "MyParent/searchGoodsList" : "Goods/list",
        op === "sources" ? { ...a, name: "" } : a,
      );
      return { total, current: a.current, list: list.map(summary) };
    }
    if (op === "audit" || op === "backup") {
      const { rules, ...filter } = a,
        items = await scan(filter);
      if (op === "backup") {
        const details = [];
        for (const g of items) details.push(await info(Number(g.id)));
        return { count: details.length, path: file(save({ details, filter })) };
      }
      const groups = new Map(),
        out = [],
        suggestions = [];
      for (const g of items.map(summary)) {
        const name = norm(g.name);
        if (!groups.has(name)) groups.set(name, []);
        groups.get(name).push(g);
        if (filter.goods_type === "card" && [0, "0"].includes(g.stock))
          out.push(g);
        const ids = [
          ...new Set(
            rules
              .filter((r) => name.includes(norm(r.keyword)))
              .map((r) => r.category_id),
          ),
        ];
        if (
          ids.length &&
          !(ids.length === 1 && ids[0] === Number(g.category_id))
        )
          suggestions.push({ id: g.id, name: g.name, categories: ids });
      }
      return {
        count: items.length,
        duplicates: [...groups.values()].filter((v) => v.length > 1),
        out,
        suggestions,
      };
    }
    const rows = [];
    if (op === "plan") {
      const seen = new Set();
      for (const { id, percent, add, ...after } of a.changes) {
        if (seen.has(id)) throw Error("重复商品 " + id);
        seen.add(id);
        const before = await info(id);
        if (
          [percent, add, after.price].filter((v) => v !== undefined).length > 1
        )
          throw Error("每件商品只能选择一种调价方式");
        if (percent !== undefined || add !== undefined)
          after.price =
            Number(before.price) * (1 + (percent ?? 0) / 100) + (add ?? 0);
        if (after.price !== undefined) {
          const cents = Math.round((after.price + Number.EPSILON) * 100);
          if (!Number.isSafeInteger(cents) || cents <= 0)
            throw Error("价格无效");
          after.price = cents / 100;
        }
        for (const k of Object.keys(after)) {
          const v = before[k];
          if (
            ["name", "description"].includes(k)
              ? typeof v !== "string"
              : !same(k, v, v) || !Number.isFinite(Number(v))
          )
            throw Error(id + " 无有效原字段 " + k);
          if (same(k, v, after[k])) delete after[k];
        }
        if (Object.keys(after).length) rows.push({ before, after });
      }
      return preview(rows);
    }
    const doc = JSON.parse(readFileSync(file(a.plan), "utf8"));
    if (digest(doc) !== a.plan || doc.account !== account || !doc.rows)
      throw Error("计划已改变或登录身份不匹配");
    const journal = file(a.plan) + ".run";
    if (op === "rollback") {
      const attempted = new Set(
        readFileSync(journal, "utf8").trim().split("\n"),
      );
      const skipped = [];
      for (const { before, after } of doc.rows) {
        const id = Number(before.id);
        if (!attempted.has(String(id))) continue;
        const now = await info(id),
          restore = {};
        for (const k of Object.keys(after)) {
          if (same(k, now[k], after[k])) restore[k] = before[k];
          else if (!same(k, now[k], before[k])) skipped.push({ id, field: k });
        }
        if (Object.keys(restore).length)
          rows.push({ before: now, after: restore });
      }
      return { ...(rows.length ? preview(rows) : { changes: [] }), skipped };
    }
    writeFileSync(journal, "", { flag: "wx" });
    const results = [];
    for (const { before, after } of doc.rows) {
      const id = Number(before.id);
      try {
        const now = await info(id);
        if (digest(now) !== digest(before)) throw Error("详情已变化，已跳过");
        const { status, ...patch } = after;
        writeFileSync(journal, id + "\n", { flag: "a" });
        if (Object.keys(patch).length)
          await post("Goods/update", { ...now, ...patch });
        if (status !== undefined)
          await post("Goods/statusUpdate", { id, status: Number(status) });
        const check = await info(id);
        if (Object.keys(after).some((k) => !same(k, check[k], after[k])))
          throw Error("回读不一致，请核对");
        results.push({ id, ok: true });
      } catch (e) {
        results.push({ id, ok: false, error: e.message, checkRequired: true });
      }
    }
    return { results };
  };
}
