import assert from "node:assert/strict";
globalThis.fetch = async (url, opts) => {
  assert.equal(url, "https://www.ldxp.cn/merchantApi/Goods/list");
  assert.equal(opts.headers["Merchant-Token"], "mock");
  assert.deepEqual(JSON.parse(opts.body), {
    goods_type: "card",
    is_proxy: "1",
    status: 999,
    name: "",
    current: 1,
    pageSize: 50,
  });
  return Response.json({
    code: 1,
    data: { total: 1, list: [{ id: 123, name: "商品" }] },
  });
};
