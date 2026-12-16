# 链动小铺 CLI 和 MCP

基于 [miku1130/ldxp-merchant-toolkit](https://github.com/miku1130/ldxp-merchant-toolkit/tree/5e119992d0a8a16784b27a44b6d5ef62ba14b00b) 的接口和调价逻辑改写。上游 MIT 许可见 LICENSE。只连接 www.ldxp.cn。接口属于网页后台，可能变更或需要浏览器会话。

## 安装

Windows，Node.js 20.11+。在 PowerShell 中执行以下命令。

```powershell
git clone https://github.com/Ferrystd/ldxp-cli.git
cd ldxp-cli
npm.cmd ci
npm.cmd test
npm.cmd link
```

## 首次使用

1. 登录自己的 [商家后台](https://www.ldxp.cn/merchant/goods/list?is_proxy=1)。在浏览器开发者工具的“应用 → 本地存储 → https://www.ldxp.cn”中找到 auth-token，复制其值。
2. 在本机 PowerShell 运行 `ldxp login`，在隐藏提示中粘贴，按回车。不要发到聊天或写进命令行。凭据使用 Windows 当前用户的 DPAPI 加密，保存在 ~/.ldxp/login.xml。环境变量 LDXP_TOKEN 优先。运行 `ldxp logout` 删除本机凭据，环境变量另行清除。
3. 运行 `ldxp list` 验证。登录命令本身不检查有效期。若出现验证页或权限错误，请暂停写入并检查网页登录情况。

## 查询和整理

默认仅查代理卡密商品，全部上下架状态。goods_type 可选 card、article、resource、equity，is_proxy 为字符串 "1" 或 "0"。list 单页最多 100 条，audit 和 backup 自动翻页。PowerShell 推荐用 UTF-8 JSON 文件传入复杂参数。

```powershell
ldxp help
ldxp categories
ldxp list
ldxp audit
ldxp backup
'{"id":123}' | ldxp info -
'{"keywords":"test"}' | ldxp sources -
'{"id":123}' | ldxp link -
'{"goods_type":"resource","is_proxy":"0","rules":[{"keyword":"教程","category_id":8}]}' | Set-Content -Encoding utf8 rules.json
ldxp audit '@rules.json'
```

查重忽略大小写、空白和全半角差异，只提示疑似重复。缺货仅统计明确库存为零的卡密。分类建议按关键词匹配，可由 AI 通过 MCP 查看商品和分类再生成具体计划。不会自动删除、对接货源或变更分类。

## 预览、执行和回滚

新建 UTF-8 文件 edits.json，替换示例 ID 和内容。每批最多 100 件。price 固定金额、percent 涨跌百分数、add 增减金额三选一，结果必须为正。status 为 1 上架、0 下架。

```json
{"changes":[{"id":123,"name":"新名称","description":"新描述","category_id":8,"percent":5},{"id":456,"status":0}]}
```

```powershell
ldxp plan '@edits.json'
# 核对前后值，将下方 PLAN 替换为返回的 64 位编号
'{"plan":"PLAN","confirm":"APPLY"}' | ldxp apply -
# 如需恢复，生成反向计划
'{"plan":"PLAN"}' | ldxp rollback -
# 核对后用反向计划的新编号执行 apply
```

首次用单件商品测试。只有 apply 写入店铺。名称和描述要求详情存在对应字符串字段，后台是否允许修改、上游同步是否覆盖仍需实测。执行前重新读取详情，发现变化则跳过。逐件写入并回读，不保证整批原子性。部分失败退出码为 2，请检查 results。每份计划只能执行一次，绑定当前令牌，换令牌后须根据备份重新制定计划。回滚按尝试记录和当前值比对，仅恢复仍符合预期的修改字段，不能保证恢复接口产生的其他副作用。独立 backup 用于人工核对，不支持一键整店恢复。~/.ldxp/backups 下是明文详情和执行记录，可能包含敏感业务信息，请勿上传或分享。

## 配置 MCP

在项目目录运行以下命令注册到 Codex，其他客户端可按相同参数配置 stdio。

```powershell
codex mcp add ldxp -- (Get-Command node.exe).Source (Resolve-Path ./ldxp.mjs).Path mcp
codex mcp get ldxp
```

新会话可调用 ldxp_list 等工具，名称与 CLI 命令对应。请先看计划再批准 ldxp_apply。测试使用模拟请求，不访问真实店铺。
