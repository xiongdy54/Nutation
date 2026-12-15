<div align="center">

<img src="assets/icon.png" width="88" alt="Nutation 图标" />

# Nutation

**先理解，后记住。一个把阅读、制卡和间隔重复复习放在一起的本地优先学习软件。**

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux%20%28x64%20%2F%20ARM64%29-0078D6)](#快速开始)
[![Electron](https://img.shields.io/badge/Electron-45-47848F)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6)](https://www.typescriptlang.org/)
![Local-first](https://img.shields.io/badge/本地优先-核心离线可用-2EA043)

[English](./README.md) | 简体中文 | [日本語](./README.ja.md)

</div>

<div align="center">
<img src="assets/readme/reader-excerpts-zh.png" alt="阅读界面：左侧阅读正文，右侧显示随文结构" width="100%" />
<p><sub>阅读界面：左侧看正文，右侧按需要打开随文结构或摘录。</sub></p>
</div>

---

## 设计理念

Nutation 的核心使用流程其实很简单：**在阅读过程中制卡，做好的闪卡通过间隔重复算法来复习。**

除此之外的功能，基本都是围绕 **“辅助理解”** 设计的。因为制卡必须建立在理解的基础上——还没看懂就去硬背，过程既痛苦，效率也很低。所以软件里加入了**随文结构、结构全景、渐进阅读、AI 解释**这些工具，帮你在做卡之前先把内容看明白；后续增加新功能也会继续围绕这个方向，并针对不同科目的内容特点做专门优化（比如近期正在持续完善的外语学习相关功能）。

```mermaid
flowchart LR
    A["阅读材料<br/>EPUB / PDF / Word / TXT / MD"]
    B["辅助理解（按需使用）<br/>随文结构 · 结构全景 · 渐进阅读 · AI 解释"]
    C["阅读中制卡<br/>问答 · 填空 · 图片遮挡 · 单词等"]
    D["间隔重复复习<br/>FSRS 6.0 调度"]
    A --> B
    A --> C
    B --> C
    C --> D
    D -. 复习时跳回原文 .-> A
```

---

## 一、核心流程：阅读、制卡与复习

### 1. 在阅读中制卡

在阅读界面或摘录列表里，随时按 `Ctrl+K`（macOS 为 `Cmd+K`）打开主窗口侧边制卡区，也可以用全局快捷键 `Ctrl+Alt+K`（可在设置中自定义）呼出独立置顶小窗。你可以全程手动制卡，也可以让 AI 先帮忙起草。

**为什么支持 AI 辅助制卡？**

- **降低制卡门槛**：制作好复习的闪卡其实需要不少经验——如果没有掌握制卡技巧，很容易做出答案太长、塞进好几个知识点、或者没拆到最小粒度的低质量卡片，后期复习会很吃力。软件针对概念、公式、流程、枚举、诗词、外语词汇等不同内容内置了制卡提示词，帮不熟悉制卡规则的人也能更容易做出好用的卡片。
- **提升制卡效率**：读完一段内容后，往往要围绕同一段话拆出好几张卡片。手工制卡时经常需要反复复制粘贴、重复输入相同的背景信息，很耗费时间精力。既然现在的 AI 已经很擅长拆解和整理文本，这些重复、繁琐的工作完全可以让 AI 代劳。
- **生成的是草稿，由你把关**：AI 给出的卡片不会直接放进复习队列，而是作为草稿停留在面板里，经过你查看、修改并确认后才会正式保存。

**制卡区支持的能力：**

- **多种题型**：手动制卡支持普通问答、翻转问答、挖空填空和图片遮挡；AI 制卡在此基础上还支持公式（LaTeX）分解、顺序续写与外语单词卡，也支持随时手动修改。
- **截图与图片遮挡**：读论文、课件或看网页时遇到需要记住的图表、示意图，可以用独立小窗截图，再用矩形、椭圆或多边形把要考的部位遮起来做成图片卡，图片自动保存在本地。
- **本地卡片检查（CardLint）**：无论是自己写的还是 AI 起草的卡片，保存前都会在本地检查一遍常见问题——比如题目或答案是不是太长、一次挖空是不是太多、题干里有没有不小心漏出答案、和已有卡片是否重复等。

<div align="center">
<video src="https://github.com/user-attachments/assets/bd8af67d-1ad3-40c3-a34e-36a44b890179" controls width="760"></video>
<p><sub>截图与图片遮挡制卡：快捷键呼出制卡窗 → 框选屏幕内容 → 遮蔽要点并制卡 → 复习时揭示核对并评分。</sub></p>
</div>

### 2. 用 FSRS 算法安排复习

光读过一遍还是容易忘，制好的卡片交给开源的 **FSRS 6.0** 算法（基于 `ts-fsrs` 引擎）来安排复习。这里特别感谢 **[Jarrett Ye (L-M-Sherlock)](https://github.com/L-M-Sherlock)** 和 **[Open Spaced Repetition](https://github.com/open-spaced-repetition)** 团队开发并开源了这套算法。

<div align="center">
<video src="https://github.com/user-attachments/assets/0b05398e-941e-4a1e-9fc6-9babc49b7c71" controls width="760"></video>
<p><sub>FSRS 复习界面：查看问题 → 翻面核对 → 四档评分。</sub></p>
</div>

- **按记忆情况安排间隔**：每次复习根据你的评分估算记忆保持情况，把下一次复习安排到快要忘掉之前，减少没必要的重复。
- **支持用自己的复习记录调参**：内置 `fsrs-rs` 优化器，本机积累一定复习日志（`review_logs`）后，可以重新训练参数，让间隔安排更贴合自己的实际情况。
- **随时跳回原文**：从材料里做出来的卡片会记录原文位置，复习时突然忘了背景或发现当时其实没完全弄懂，点一下就能跳回书里原来的段落重看上下文。

---

## 二、辅助理解：先把内容看明白

如果一段话自己还没看懂，硬做成卡片背下来通常既吃力又用不上。下面这些功能都是为了在阅读时帮你把意思理清楚，平时按需使用即可，不会打断正常阅读：

### 1. 随文结构与结构全景

读长文章或大部头时，只盯着眼前的几段字，很容易丢失上下文，不知道作者在讲哪一步。Nutation 提供了两种查看结构的方式：

<div align="center">
<video src="https://github.com/user-attachments/assets/d30cd3c6-c554-4761-b95a-25fd6708eff3" controls width="100%"></video>
<p><sub>随文结构 → 结构全景 → 回到正文。</sub></p>
</div>

- **随文结构**：跟在阅读正文旁边，显示当前段落处在整段论述或章节里的什么位置，点一下可以展开下级要点或跳转。
- **结构全景**：把整篇材料的主要观点、论证关系、时间脉络或对比项画在一张画布上（默认按作者的实际论述结构组织，也可以随时切换回按目录浏览；点击关系连线能看到对应的原文引句并跳回出处）。

#### 结构全景的七种版式组合

结构全景在拆解作者的论述时，会分出多层嵌套的结构单元。**它不是整张图套用同一种版式**，而是根据每个层级、每一小块内容各自在讲什么，自动选用最适合的版式来排布——因此一张完整的结构全景往往是多种版式的组合：

1. **大纲版式（Tree）**：树状逐级展开，适合目录体系和层级比较清楚的分类内容。
<div align="center">
<img src="assets/readme/atlas-tree.png" alt="结构全景 · 大纲版式" width="100%" />
</div>

2. **并列版式（Grid）**：分栏网格排列，适合平级的多个概念、子模块或分类清单。
<div align="center">
<img src="assets/readme/atlas-grid.png" alt="结构全景 · 并列版式" width="100%" />
</div>

3. **论证版式（Argument）**：把核心主张、支撑理由、反方观点和反驳关系摆在一起，适合论文和议论性结构。
<div align="center">
<img src="assets/readme/atlas-argument.png" alt="结构全景 · 论证版式" width="100%" />
</div>

4. **时间线版式（Timeline）**：按年份先后横向排开，适合历史事件、思想脉络或技术演变过程。
<div align="center">
<img src="assets/readme/atlas-timeline.png" alt="结构全景 · 时间线版式" width="100%" />
</div>

5. **步骤版式（Chain）**：按编号串联先后顺序，适合操作流程、算法步骤或推导过程。
<div align="center">
<img src="assets/readme/atlas-chain.png" alt="结构全景 · 步骤版式" width="100%" />
</div>

6. **因果版式（Layered）**：从左到右展示前因后果和推导链路，适合机制分析或多因素关联的内容。
<div align="center">
<img src="assets/readme/atlas-layered.png" alt="结构全景 · 因果版式" width="100%" />
</div>

7. **对照版式（Compare）**：横向列出多个对象在不同维度上的异同，适合概念辨析或方案比较。
<div align="center">
<img src="assets/readme/atlas-compare.png" alt="结构全景 · 对照版式" width="100%" />
</div>

### 2. 渐进阅读与摘录

参考了 SuperMemo 提出的渐进阅读（Incremental Reading）思路：读复杂材料时，很难指望一遍就把所有难点都消化完，在一个地方硬啃反而容易卡住。

- 遇到暂时没看透、或者想重点留意的段落，可以先摘录出来，加上批注和优先级，之后分几轮慢慢看；
- 每条摘录都记录了原书位置（CFI / 页码），过后再看摘录时，随时可以点回原文恢复上下文。

### 3. AI 解释

专业书和外文资料里经常出现长难句、省略和一词多义。之所以把 AI 解释直接做进阅读器里，而不是切到外部聊天窗口去问，主要考虑两点：

- **降低提问门槛**：很多人平时并不熟悉怎么向 AI 提问，临时组织一段既说清需求、又交代了背景的话其实挺耗神的。在阅读时选中段落直接点解释，软件会自动附带书名、章节和前后文上下文，不用每次从头铺垫语境。
- **内置可复用的提示词**：软件内置了可重复使用的通用提示词模板（如面对一般内容的“通用解读”和针对复杂句式的“简明解读”），省去了用户每次针对问题重点或回答方式重复输入相同要求的麻烦。

在实际输出上，AI 解释不是替你粗略概括几句大意，而是尽量把原话的意思摊开讲明白：

- **拆短理顺**：把嵌套的长从句拆成更易读的短句，尽量一句只说一个意思，理清前后逻辑；
- **标出歧义与术语**：把句子里容易让人误解的指代或用法挑出来，再把关键术语单独列在下面解释；
- **保留原文分寸**：尽量贴合原文的主张和不确定性，不随便下结论；需要时也可以附带配图、流程图或小自测，帮你确认自己是不是真的读懂了，没明白的地方还能接着追问。

<div align="center">
<video src="https://github.com/user-attachments/assets/5884b34a-633b-49ae-88f3-bc54e763add8" controls width="560"></video>
<p><sub>AI 解释：标出歧义、拆解长句、列出专业术语。</sub></p>
</div>

#### 针对不同科目的持续优化

不同学科在阅读和理解上的难点不一样，后续更新会主要从 AI 解释入手，针对不同学科的内容特点做更细致的优化——例如近期正在持续完善外语学习相关的体验（本地词典导入与查词、单词制卡，以及正在推进中的发音与朗读等）。

### 4. 知识图谱

记录阅读中遇到的概念及其原文出处，帮你把新读到的内容和自己以前学过的知识联系起来看。

---

## 隐私与本地优先（Local-First）

- **无需账号，没有数据收集**：不用注册登录，不收集或上传阅读记录、卡片、批注和复习日志。
- **个人数据保存在本地**：书籍、摘录、卡片和复习记录都保存在本机 SQLite 数据库中；导入、阅读、摘录、手动制卡、FSRS 复习和本地词典查词都可以完全离线使用。
- **联网功能均按需触发且可在设置中关闭（关闭后零请求）**：
  - **AI 服务**：仅在你配置好接口并主动调用 AI 解释或 AI 制卡时向所选服务商发起请求（也支持接入本机 Ollama / LM Studio）；AI 生成的卡片只是草稿，需你确认后才会保存。
  - **AI 解释联网配图**：当 AI 解释涉及人物、物种、解剖结构、器物、艺术作品等适合用图片辅助理解的对象时，软件默认按**对象名称**向 **Wikimedia Commons** 等公开图源（以及可选的图片中继服务或公开图片搜索兜底）获取配图，**不会发送原文段落、书名、卡片或任何个人数据**；可在设置中关闭。
  - **在线词典与在线知识全谱**：默认优先使用本地词典和随包基础图谱；开启在线查词或在线知识全谱分片时按需联网获取，也可随时切回仅本地。
  - **软件更新检查**：打包版启动后会联网检查一次 GitHub Releases 是否有新版本（只检查不自动下载；Linux `.deb` 包由系统包管理器更新），请求不含个人数据，可在设置中关闭。

---

## 支持格式与阅读内核

| 格式 | 处理方式 | 说明 |
| --- | --- | --- |
| **EPUB · MOBI · AZW3 · AZW · FB2 · FBZ · CBZ** | 基于 foliate-js 定制 | 遵循 CFI 规范，重排版时尽量保留划线和摘录位置 |
| **PDF** | 原生 PDF 渲染 | 支持连续滚动与跨页高亮 |
| **Word (.docx) · TXT · Markdown · HTML** | 导入为本地书籍 | 保留标题层级与内嵌图片 |
| **剪贴板文本** | 一键转为本地材料 | 方便把网页文章或零散文本存进软件阅读 |

---

## 快速开始

### 系统要求与安装

支持 **Windows（x64 / ARM64）**、**macOS（Apple Silicon / Intel）** 与 **Linux（x64 / ARM64）**，请前往 [GitHub Releases](https://github.com/xiongdy54/Nutation/releases) 下载对应平台的安装包：

- **Windows**：下载 `.exe` 安装包（支持自定义安装目录，覆盖升级与卸载均不会删除你的本地数据库）。
- **macOS**：下载 `.dmg` 或 `.zip`（ARM64 对应 Apple Silicon，x64 对应 Intel）。
- **Linux**：提供 `.AppImage` 与 `.deb` 安装包（AppImage 支持应用内自动更新，`.deb` 请通过系统包管理器更新；应用默认以 X11 方式运行）。

> 注：当前发布的安装包暂未配置商业代码签名与公证，Windows / macOS 首次打开时如果出现系统安全提醒，按系统提示允许运行即可。

### 从源码运行

需要 **Node.js >= 22.12**：

```bash
git clone https://github.com/xiongdy54/Nutation.git
cd Nutation
npm install        # 安装依赖并验证原生 SQLite 模块
npm run dev        # 启动 Vite + Electron 热重载开发环境
npm run build      # 编译渲染层
npm run dist:win   # 打包 Windows 安装包（macOS 用 dist:mac，Linux 用 dist:linux）
```

---

## 名字的来源：为什么叫 Nutation？

植物在生长发育过程中，其幼茎顶端会在三维空间中缓缓画出螺旋轨迹，一边感知外界阳光与重力，一边调整姿态、探索方向。在生物学中，这一自主运动被称为**回旋转头运动（circumnutation）**。

真实的学习从来不是在一条既定跑道上机械冲刺，而是像生长的幼苗一样：从你当下的环境出发，带着好奇心一圈圈试探，遇到难点绕道扎根，读懂一点便生长一寸。

愿每一位学习者，都能拥有属于自己的生长节奏与精神家园。

---

## 开源许可与致谢

- 遵循 **[GNU AGPL v3.0](./LICENSE)** 许可证开源。
- 特别感谢 **[Jarrett Ye (L-M-Sherlock)](https://github.com/L-M-Sherlock)** 与 **[Open Spaced Repetition](https://github.com/open-spaced-repetition)** 开发并开源了 FSRS 调度器（`ts-fsrs`）与参数优化器（`fsrs-rs`）。
- 感谢 [foliate-js](https://github.com/johnfactotum/foliate-js)、[SuperMemo](https://www.supermemo.com/)，以及 Electron、React、better-sqlite3、KaTeX 等开源项目。
