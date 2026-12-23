# 知识全谱构建（v49.143 / D311，设计 docs/design/KG-KNOWLEDGE-ATLAS.md §5.5；义项方案 D318，docs/design/KG-CONCEPT-SENSES.md §4）

开发侧离线运行；产物 `atlas.sqlite` 是随包只读参考数据，不进 git（放 `<repo>/atlas/` 供开发版读取，或设 `NUT_ATLAS_PATH`）。

依赖：`indexed_bzip2`、`orjson`、`opencc`（建议独立 venv）。表结构与 `tests/lib/atlasFixture.cjs` 保持一致。
模型调用走本机网关 `http://127.0.0.1:3425/v1/messages`；模型与并发见 `enrich.py` 顶部的环境变量（`ATLAS_MODEL`、`ATLAS_THREADS`、`ATLAS_LAB_BATCH`、`ATLAS_LAB_MAXTOK`、`ATLAS_ATY_BATCH`、`ATLAS_ATY_MAX_ALIASES`、`ATLAS_DEF_BATCH`、`ATLAS_DEF_KINDS`）。

## 完整运行顺序（schema 2，按义项方案）

下面 `<atlas>` = 全谱库，`<side>` = 旁路库（每个阶段可以用不同的旁路库；同一旁路库重跑会从断点续上）。
`[limit] [Q学科…]` 控制范围：按 `rank` 降序取前 `limit` 个，可只跑某些学科（`field` 的 Q 编号）。

1. 下载维基数据完整转储（约 104 GB，可断点续传）：`python dl.py <dir>/latest-all.json.bz2`
2. 抽取（并行解压 + 过滤，只留中/英/日维基百科有条目的条目与类目条目；每种语言变体至多 8 个别名）：
   `python extract.py <dump> <extract_dir> 16`（或更稳的 `extract2.py`）
3. 构建（确定性，无 AI）：`python build_atlas.py <extract_dir> <atlas> fields_seed.json`
   ——种类判定、学科归类、主题、骨架与情境边、四语名称、名称索引；**别名全部写入 `alias` 表（`type` 为 NULL＝未分类）**，
   `name.t` 标签行为 `L`、别名行为 NULL；`node.def_zh/def_en` 为空；`meta.schema = 2`。输出目录须已存在。
4. AI 补全（都写旁路库，可分批、可续跑）：
   - 名称补译：`python enrich.py labels <atlas> <side> [limit] [Q学科…]`
   - 前置 / 对照关系（三票一致才收）：`python enrich.py prereq <atlas> <side> [limit] [Q学科…]`
   - **别名分类型**：`python enrich.py aliastype <atlas> <side> [limit] [Q学科…]`
     ——只处理有 zh / ja 别名的节点，对其 zh / ja / en 未分类别名判 `syn / trans / narrow / broad / rel / split / noise`，
     `split`（译名分化）附该义项一句说明；推理在前、三票取多数，三票各异 → 保持 NULL（应用按「未分类」保守处理）。
   - **标准定义**：`python enrich.py define <atlas> <side> [limit] [Q学科…]`
     ——为 `ATLAS_DEF_KINDS`（默认 `concept`）节点写属加种差定义：中文 ≤ 60 字、英文 ≤ 30 词，超长或拿不准的不收（下次续跑重写）。
   - 无网络冒烟：`aliastype` / `define` 加 `--dry-run`，用确定性桩代替模型，跑通全流程（桩结果不是真实判断，不要合并进发布库）。
5. 合并：`python enrich.py merge <atlas> <side>`（每个旁路库各合并一次；可重复执行）
   ——补译名称（`name.t='L'`）、关系边（DAG 校验）；别名类型写回 `alias.type/gloss`，繁体别名（zht）继承其简体形式的类型；
   名称权重按 §4.2 调整：`noise` 删除该名称行，`narrow / broad / rel / split` 的 `w = max(0, rank − 3)`，`syn / trans` 的 `w = rank`，并写 `name.t`；
   定义写回 `node.def_zh/def_en`。旧（schema 1）全谱库会被就地升级（加 `alias` 表、`name.t`、`node.def_*`），但没有别名原文——要分类别名须从第 3 步重建。
6. 质量闸门：`python gates.py <atlas> [--top N] [--json report.json]`（只读、确定性）
   ——① 同语言同名不同节点且无消歧短语的比例 ② 别名分类覆盖率与各类型占比 ③ 定义覆盖率 ④ `name.t` 与 `alias.type` 一致性
   ⑤ `sense_cases.json` 抽查（含 meritocracy / 优绩主义 → split）。不达标退出码 1。阈值参数：`--max-collision-rate`、
   `--min-alias-coverage`、`--min-def-coverage`、`--max-inconsistent`、`--min-case-pass`、`--min-cases-found`、`--def-kinds`；
   只补了前 N 个节点时用 `--top N` 限定范围。
7. 核心库（随包）：`python build_core.py <atlas> <core.sqlite> [--top 150000]`（连同核心节点的 `alias` 行）
8. 在线分片：`python export_shards.py <atlas> <outdir>`（名字条目 `[node, w, t]`，节点含 `def_zh/def_en`；格式见 `shard_format.md`）
9. 完整全谱分卷下载：`python split_release.py <atlas> <outdir> [--part-mb 1900]`

继续补充完善全谱时：重跑第 4 步（新的或原来的旁路库，扩大 `limit` 或换学科）→ 第 5 步 → 第 6 步 → 第 7–9 步。
`aliastype` 跳过全谱库里已分好类的别名，`define` 跳过已有定义的节点，所以每次只补缺。

## D369 图片元数据（零 Token）

从本地转储抽取 Commons 文件名、图注、外部标识符及 Wikipedia 首图，写入旁路库。需要并行扫描时使用与 `extract2.py` 相同的 NumPy 依赖。

```text
python extract_images.py scan <dump.json.bz2> <atlas.sqlite> <images.sqlite> --segments 128 --workers 16 --resume
python extract_images.py pages <atlas.sqlite> <images.sqlite> --lang zh --page-props zhwiki-latest-page_props.sql.gz --lang en --page-props enwiki-latest-page_props.sql.gz
python extract_images.py authors <images.sqlite> --limit 100 --batch 50 --sleep 0.5
python extract_images.py stats <images.sqlite> --top 20
python extract_images.py merge <atlas.sqlite> <images.sqlite> --out atlas-next.sqlite
```

`scan --resume` 跳过已提交的段。保持输入文件与 `--segments` 一致，`--workers` 可调整。`--limit-segments` 可限制单次运行的段数。`pages` 逐语言提交，并按 `pp_page` 连接 `wikibase_item` 与 `page_image_free`。
只有可选的 `authors` 会联网，向 `commons.wikimedia.org` 发送公开文件名。`merge` 默认生成独立副本，确认目标后也可显式用 `--in-place`。
核心库按保留节点复制四张图片表。格式 2 在线分片新增可选 `img/` 与 `manifest.imgStarts`，见 `shard_format.md`。小夹具测试使用 `node scripts/run-tests.mjs atlas-images`。

`merge` 只替换旁路库里有数据的图片表。只跑过 `scan` 的旁路库没有 `img_wp`，合并时保留全谱原有的维基首图。

## 人物本名（D424）

`scan` 同时把人物的原始字段写入 `person_raw`。随后离线选名，规则改动后可反复重跑，不需重扫：

```
python build_names.py build <atlas.sqlite> <side.sqlite>
python build_names.py report <atlas.sqlite> <side.sqlite> --top 300 --list
python build_names.py merge <atlas-next.sqlite> <side.sqlite>
```

`build --partial` 可在扫描未完成时预览。人工核对过的名字写在 `person_name_overrides.json`。核心库随节点复制两张本名表，格式 2 分片新增可选 `pname/`。测试：`node scripts/run-tests.mjs atlas-names`。

## 中心化增密（v49.155 / D324，设计 docs/design/KG-ATLAS-DELIVERY-ENRICH.md §4，数据源 docs/design/KG-ATLAS-ENRICH-SOURCES.md）

补维基数据缺的「联想型」关系：只写情境层 `r` 边（带 `pred` 与 `edge.source` = `wp-cat` / `wp-seealso` / `cn` / `user-agg`），**绝不写骨架**。
脚本 `enrich_wp.py`，全部结果先写旁路库 `<work>`（同一旁路库重跑从断点续上），最后用 `enrich.py merge` 合并。批量判定走本机网关（同上，另有 `ATLAS_WP_BATCH`（默认 8 对 / 请求）、`ATLAS_WP_MAXTOK`）。

输入（全部流式读取，不必解压；URL 模板中 `{L}` = `zh` / `en` / `ja`）：

| 输入 | URL | 压缩体积（zh / en / ja） |
| --- | --- | --- |
| `categorylinks` | `https://dumps.wikimedia.org/{L}wiki/latest/{L}wiki-latest-categorylinks.sql.gz` | 0.27 / 2.57 / 0.18 GB |
| `linktarget`（新表结构必需：分类名在这里） | `.../{L}wiki-latest-linktarget.sql.gz` | 0.22 / 1.45 / 0.14 GB |
| `page` | `.../{L}wiki-latest-page.sql.gz` | 0.29 / 2.43 / 0.17 GB |
| `page_props`（建议：`hiddencat` 排除隐藏分类、`wikibase_item` 页 → Q 号） | `.../{L}wiki-latest-page_props.sql.gz` | 0.05 / 0.49 / 0.06 GB |
| 条目 wikitext（multistream） | `.../{L}wiki-latest-pages-articles-multistream.xml.bz2` | 3.64 / 27.02 / 4.90 GB |
| multistream 索引（按流取页时用，须下载到本地） | `.../{L}wiki-latest-pages-articles-multistream-index.txt.bz2` | 0.04 / 0.29 / 0.03 GB |
| ConceptNet 5.7（CC BY-SA 4.0） | `https://s3.amazonaws.com/conceptnet/downloads/2019/edges/conceptnet-assertions-5.7.0.csv.gz` | 0.50 GB |

磁盘估算（C0 实测体积）：分类相关三语 SQL 约 8.3 GB（含 page_props）+ ConceptNet 0.5 GB；wikitext 最坏全量 35.6 GB——
用索引按流取（`--index`，`--xml` 给 URL 时走 HTTP Range）只下含目标页的流，实际少得多（比例未实测）；工作空间（旁路库 + 新版全谱 + 重导分片）估 15–30 GB。
最坏合计约 75 GB；en 的大文件处理完即删。

### 统一解析器与否决（重定向永不按名字映射）

所有「页 id、页标题、链接目标、分类成员、分类主题」→ 全谱节点的转换都只经过 `NodeResolver`；名字映射函数 `Mapper.lookup` 只在解析器内部调用一次，其它代码不得直接调用。解析顺序：

1. `page_props` 给了该页的 Wikidata Q 号 → Q 在全谱里就用它，不在就**否决**（返回空，绝不回落到名字映射）；
2. 否则该页是重定向 → 返回空（**重定向页永不按名字映射**，链接目标同样如此）；
3. 否则按站点链接标题 / 唯一标签映射。

否决直接从持久输入 `pp`（page_props）与 `pagecache`（cats 从 `--page` 原子载入的页 id ↔ 标题 / 是否重定向缓存，ns 0 / 14）推导，不依赖任何可被中断重建的阶段表；`pg` / `veto` 如保留只是缓存（`pg` 带版本号，输入变了自动失效）。因此 **cats 在载入 page_props 之后被中断也不会让 wikitext 按名字误挂否决页**。分类没有 P301 时，分类名回退同样走解析器：与分类同名的条目页被否决，则该分类整条跳过。
ConceptNet 词形同样先查同名页：同名页被 page_props 否决或是重定向时，该词不按名字映射。转储里缺 `<id>` 的页不盲按名字映射，而是按页标题走链接解析（同一条 pp 否决 / 重定向路径）。

步骤（`<atlas>` 全谱库，`<work>` 增密旁路库）：

1. 名称索引：`python enrich_wp.py titles <atlas> <work> [--extract-dir <extract_dir>]`
   ——全谱标签 → 唯一节点（同名多节点的不收）；给 extract.py 的输出目录时再收中 / 英 / 日站点链接标题（页 → 节点最稳）。
2. 分类（每种语言一次）：`python enrich_wp.py cats <atlas> <work> --lang en --categorylinks F --linktarget F --page F [--page-props F] [--p301 F] [--max-members 200]`
   ——先把 `--page` 原子载入 `pagecache`（页 id ↔ 标题 / 是否重定向，ns 0 / 14），再载入 `--page-props`；解析器据此推导否决；
   小分类（全部成员数 ≤ 200）的条目成员 ↔ 分类主题条目；隐藏分类（page_props `hiddencat`）与维护类（标题模式）排除；不给 `--page-props` 时打印警告（隐藏分类只能靠标题模式排除）；
   page_props 给出的 Q 号不在全谱里的页直接丢弃（否决），不再按标题猜；
   分类须对上一个全谱节点：`--p301`（TSV「分类 Q 号<TAB>主题 Q 号」，Wikidata P301，当前抽取没有，需另行准备）优先；P301 主题不在全谱里就跳过该分类；没有 P301 时分类名回退走统一解析器（同名否决页不按名字挂靠）。
   重定向页跳过（不映射到节点、不算分类成员），重定向标题也永不被名字映射；被 page_props 否决的页，其标题另记在 `veto` 缓存里供诊断，「参见」链接到它时同样不按名字挂靠。
   先跑过一次不带 `--page-props` 的 cats、之后补给 `--page-props` 时（首次载入），`meta` 里记录的**否决输入指纹**（`veto_fp:<lang>`：`--page-props` 与 `--page` 两个文件的大小与全文件内容的 sha1，1 MB 分块流式读）随之变化，于是**一次性作废全部派生数据**——不分来源、不看语言列：清空 `wptext`、`snip`、`wpj` 与 wikitext 完成集 `wt_done`，`cand` 只删 `wp-cat` / `wp-seealso` / `cn` 来源（**`user-agg` 候选对保留**：它来自用户确认、不是页面名映射的产物；它的 `wpj` 判定同样删除、随 `judge` 重判），并删掉 `cats:page` / `cats:cl` / `cn:*` / `wikitext*` / `judge*` 的阶段完成标记；只保留原样载入的输入（`titles`、`pp`、`pagecache`、`lt`）。作废后必须重跑 cats → cn → wikitext → judge（命令行打印作废行数与这句提示）。
   **作废是全局的（不分语言）**：否决输入一变，每种语言的 `cats` 都要重跑（`veto_fp:<lang>` 只在该语言的 cats 跑过之后才更新）。
   **旧旁路库不能继续用**：若旁路库里已有 `cats:pp:*` / `cats:pc:*` 阶段完成标记，却没有任何 `veto_fp:*` 记录（即在指纹出现之前建的），新指纹会被误当成首次载入、旧的 `pp` / `pagecache` 会留在新指纹下；此时 cats 直接拒绝运行（退出非 0）并提示换一个新的旁路库。
   **重跑同一个文件指纹不变，不作废**；page_props 或 page 表文件一旦被替换 / 改写，指纹变化会检测到：对应的原样载入阶段标记被清掉、文件重新载入，同时再次整段作废所有派生数据（旧旁路库的 `cand` / `snip` 缺 `lang` 列时自动补列）。
   **若先跑过 cats、之后才补跑 `titles --extract-dir`，须再跑一次 cats**（站点链接标题会改变页 → 节点的名字映射与否决标题，cats 不会自动感知）。
   旧表结构（`cl_to` 直接是分类名）也能读，此时可不给 `--linktarget`。
3. ConceptNet：`python enrich_wp.py cn <atlas> <work> --assertions conceptnet-assertions-5.7.0.csv.gz [--min-weight 2.0] [--rels RelatedTo,UsedFor,SymbolOf,SimilarTo]`
   ——zh / en / ja 两端都唯一命中全谱标签、权重 ≥ 阈值的才收。
   ConceptNet 整段读完才提交一次（`run_cn` 末尾统一 commit）：中途中断（Ctrl-C、网关连续失败）下次从文件开头重读，不续断点。
4. 条目原文与「参见」（每种语言一次，放在 2、3 之后）：`python enrich_wp.py wikitext <atlas> <work> --lang en --xml <multistream.xml.bz2 或其 URL> [--index <本地索引>] [--top 150000]`
   ——存导语（AI 判类型的依据）、正文中提到候选对端的句子；rank 前 N 的条目取「参见」段内链（只取该段，不取正文内链）。
   给 `--index` 时只取含目标页（前 N + 还没有原文的候选端点）的 bz2 流；不给时顺序读完整个文件（可以是本地 .xml / .xml.bz2）。
   页 → 节点一律走统一解析器，**不依赖 cats:page**：cats 跑完且 `pg` 缓存版本一致时只查 `pg` 加速；否则从 `page_props` + `pagecache` + 名字索引现推（否决与重定向仍然生效）。
   **阶段顺序闸门**：若 `page_props` 已载入但 `pagecache`（cats 的 `--page` 阶段）缺失，`wikitext` 拒绝运行并提示先跑完 cats（退出非 0）——没有页表缓存就分不清重定向，宁可停下。
5. AI 判类型：`python enrich_wp.py judge <atlas> <work> [--limit N]`
   ——每对给维基原文，封闭类型（象征 / 用于 / 导致 / 影响 / 实例 / 相关）或 `none`；引文须是所给原文的子串且够长（含汉字 / 假名的 ≥ 4 字，拉丁文字 ≥ 3 个词），否则该票作废；
   三票取多数（类型与方向都要过半），`none` 与不定的不成边；有票丢失（网关失败）且未成多数的不入库、下次续跑重判；每批即提交，中断后续跑不重问已入库的对；
   没有原文的对暂缓（补跑第 4 步后再判）。交叉来源的对优先判，`edge.source` 按 参见 > 分类 > ConceptNet > 用户确认 取一个。
   `user-agg` 候选（只来自用户确认、没有其它来源的对）同样走 AI 引文校验：原文取两端节点的导语（`wptext`，与 `cn` 对同一条路径）；
   两端都没有导语的对照旧跳过（不判定、不合并）。
   无网络冒烟加 `--dry-run`（确定性桩，结果记 `wpj.stub = 1`）：之后的正式 judge 先删掉桩行重判；`enrich.py merge` 遇到桩行直接拒绝（不动全谱库），只有冒烟用的副本才加 `--allow-stub`。
6. 合并：`python enrich.py merge <atlas> <work>`——只合并仍有同 `(a, b, source)` 候选（`cand`）的判定：候选已被作废的旧判定忽略并打印条数（`stale (ignored) N`），绝不据此写边；有效判定涉及的对先删旧的增密边再插入（可重复执行，不重复）；全谱里已有别的边的对不再连。
   **合并目标必须是 `build_atlas.py` 新建的全谱库（或其副本；副本上允许叠加更早旁路库的合并），绝不能是已经合并过旧增密旁路库的全谱库**：merge 只新增 / 重写当前有效的增密边，不会删除后来被否决的候选对当初写下的边，那些边会残留在库里。所以每轮增密都从新构建的全谱库开始合并。
7. 之后照常跑质量闸门、核心库、在线分片、分卷（上面第 6–9 步）。

署名：ConceptNet 5 以 CC BY-SA 4.0 发布，发布含 `cn` 边的全谱时须在「关于 / 致谢」署名（「This work includes data from ConceptNet 5, which was compiled by the Commonsense Computing Initiative.」完整文本见 conceptnet.io 的 Attributing ConceptNet；界面文案是后续任务）；
维基百科转储为 CC BY-SA 4.0 / GFDL，建议同处注明关系部分来源于维基百科。
测试：`node scripts/run-tests.mjs atlas-enrich-wp`（手写小夹具，跑 titles → cats → cn → wikitext → judge --dry-run → merge 两次；含 `user-agg` 候选的判定、无原文跳过、否决作废后保留候选）。

## 匿名汇总确认候选（v49.156 / D325，设计 docs/design/KG-ATLAS-DELIVERY-ENRICH.md §5）

客户端功能**默认关闭**，用户在设置里主动打开（`atlasShareConfirmations`）后才会上报；本仓构建侧不需要它也能照常出全谱。

上报走 `scripts/atlas/report-worker` 的 `POST /confirm`（字段白名单、按 IP 与设备各每天 200 条限流），
只含 `{a, b, type, device, atlasBuiltAt}`，不含任何名称 / 说明 / 卡片 / 材料 / 批注文字。导出与聚合：

```sh
npx wrangler d1 execute atlas-report --remote --json \
  --command "SELECT a, b, type, device, atlas_built_at, created_at FROM confirmations" > confirmations.json
python confirm_candidates.py confirmations.json -o candidates.csv          # 只看候选
python confirm_candidates.py confirmations.json --k 3 --side work.sqlite   # 写进旁路库 cand（source='user-agg'）
```

- **阈值 k = 3**：同一 `(a, b, type)` 至少被 3 个不同设备确认才进候选（`--k` 可调）；同一设备重复确认只算一次。
- 无向类型（`related_to` / `contrasts_with`）把 `(a, b)` 与 `(b, a)` 当作同一对。
- 候选写入旁路库 `cand` 表，`source='user-agg'`；`enrich.py merge` 已把 `user-agg` 加进允许的增密来源，
  判定为非 `none` 后照常写成情境层 `r` 边（带 `pred`、`edge.source='user-agg'`），与 `wp-cat` / `wp-seealso` / `cn` 同规则（已有别的边的对不连）。
- **AI 复核**：`enrich_wp.py` 的 `judge` 支持 `user-agg` 来源，优先级最低（参见 > 分类 > ConceptNet > 用户确认）——
  混合来源的对仍记 `wp-seealso` / `wp-cat` / `cn`，只有仅来自用户确认的对照才记 `user-agg`。
  这些对用**两端节点的导语**（`wptext`，与 `cn` 对同一条取值路径，也含正文里提到对端的句子）走同一套 AI 引文校验，
  判定为非 `none` 才写成情境层 `r` 边。两端都没有原文的对跳过（不判定、不合并）。否决作废时保留 `user-agg` 候选对、
  删掉它们的 `wpj`，随 `judge` 重判。这与设计稿 §5「AI 用维基原文复核 + 维护者抽查」一致；维护者抽查仍是后续任务。

测试：`node scripts/run-tests.mjs atlas-confirm`（Worker 字段校验、聚合阈值与无向合并、merge 接受 `user-agg`）。

## 发布在线分片（Cloudflare Pages）

线上项目 `nutation-atlas`，生产分支 `main`。导出目录里的 `.img-source`、`.pname-source`、`.progress-*.json`、`.name-done` 是断点续跑用的内部文件，前两个含本机路径，**不要上传**。先只把 `node/ edge/ name/ img/ pname/ manifest.json _headers` 复制（或硬链接）到一个新目录，再部署：

```
npx wrangler pages deploy <干净目录> --project-name nutation-atlas --branch main
```
