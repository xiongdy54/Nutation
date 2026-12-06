# 全谱纠错上报 Worker（可选）

客户端默认通道是预填的 GitHub issue 页，不需要服务器。想要无需 GitHub 账号的收集箱时，部署本 Worker，
并在应用设置里把 `atlasReportUrl` 填成 Worker 地址。

## 接收的字段（白名单，多余字段整条拒绝）

`{ atlasId: "Q123", kind: name|gloss|parent|relation|duplicate|other, note (≤500 字), atlasBuiltAt, client }`

不含卡片、材料或知识点名称。

## 部署

```sh
cd scripts/atlas/report-worker
cp wrangler.toml.example wrangler.toml
npx wrangler d1 create atlas-report          # 把返回的 database_id 填进 wrangler.toml
npx wrangler d1 execute atlas-report --remote --file=schema.sql
npx wrangler deploy
```

## 限流

每个 IP 每天最多 20 条（`rate` 表按 `(ip, day)` 计数，超出返回 429）。可定期清理旧日期行：
`DELETE FROM rate WHERE day < date('now','-3 day');`

## 匿名汇总确认（`POST /confirm`，D325，可选；客户端默认关闭）

同一 Worker 的第二个路由，收集「用户在知识图谱里确认过的关系」（实线），**不含名称、说明、卡片、材料、批注文字**。
客户端默认关闭，必须由用户在设置里主动打开（`atlasShareConfirmations`）；关闭时零请求。
端点 = 设置里的 `atlasReportUrl` 去尾斜杠后加 `/confirm`；该设置为空则不上报，也不回退到 GitHub issue。

接收字段（白名单，多余字段整条拒绝）：

`{ a: "Q123", b: "Q456", type: <关系类型>, device: <UUID>, atlasBuiltAt: <数字或 null> }`

- `a` / `b`：Wikidata Q 编号（`/^Q[1-9][0-9]{0,11}$/`），且必须不同；
- `type`：应用的知识关系类型（`prerequisite`、`part_of`、`related_to`、`contrasts_with`、`example_of`、
  `application_of`、`generalization_of`、`specialization_of`、`analogous_to`）；
- `device`：客户端生成的随机设备 id（UUID-like，≤ 40 字符）；不含账号。
- 同一 `(a, b, type, device)` 只留一行（`UNIQUE` + `INSERT OR IGNORE`），重复上报直接丢弃。

限流：**每个 IP 每天 200 条、每个设备每天 200 条**（沿用 `rate` 表的 `(key, day)` 计数模式，`/confirm` 用
`c:ip:` / `c:dev:` 前缀，与纠错上报的每 IP 20 条互不影响）。超限返回 429。

表结构见 `schema.sql` 的 `confirmations`；沿用前面的部署命令即可（`--file=schema.sql` 可重复执行）。

### 导出与聚合（≥ 3 个不同设备 → 候选）

```sh
# 1. 导出（wrangler --json 输出 [{"results": [...], "success": true, ...}]）
npx wrangler d1 execute atlas-report --remote --json \
  --command "SELECT a, b, type, device, atlas_built_at, created_at FROM confirmations" > confirmations.json

# 2. 聚合：同一 (a, b, type) 被 ≥ k 个不同设备确认才进候选（k 默认 3）
python scripts/atlas/confirm_candidates.py confirmations.json -o candidates.csv
python scripts/atlas/confirm_candidates.py confirmations.json --k 3 --side work.sqlite
```

聚合脚本也接受 CSV 导出。无向类型（`related_to` / `contrasts_with`）把 `(a, b)` 与 `(b, a)` 视为同一对；
同一设备重复确认只计一次。`--side` 把候选写进 `enrich_wp.py` 的旁路库 `cand` 表（`source='user-agg'`），
再经 `enrich.py merge` 以情境层 `r` 边进下一版全谱（见 `scripts/atlas/README.md`）。

## 查看

```sh
npx wrangler d1 execute atlas-report --remote --command "SELECT * FROM reports ORDER BY id DESC LIMIT 50"
npx wrangler d1 execute atlas-report --remote --command "SELECT count(*) FROM confirmations"
```
