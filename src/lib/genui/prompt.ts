// D299：向解释请求追加「可视化组件」说明（追加在 user 消息末尾，不改动用户可编辑的系统模板）。
// 第三轮（实机反馈：真实阅读里触发率太低）：
//   - 始终附组件目录——每类一行「触发条件 + 字段骨架」，模型逐条对照、命中就用（D378 起至多 4 个）；
//   - 本地规则选中的组件给完整示例并标为优先；
//   - 简明解读（STE）同样追加；D301 起写进 JSON 的 components（带位置），冲突组件（类比 / 例子 / html）禁用；
//   - D301：组件插在所说明的内容之后，不再一律放在末尾。
// flow 不是 nui 组件：它让模型输出既有的 ```mermaid 流程图（ReadMarkdown 早已渲染），归入同一份目录统一调度。
import type { ImageCandidate, UIKind } from "./spec";
import type { ExplainType } from "../explainTypes";

/** 可注入的呈现方式：nui 组件 + mermaid 流程图 */
export type PresentationKind = Exclude<UIKind, "speech" | "person"> | "flow";

/** 判断层给解释请求的呈现计划：本地选中的组件（给完整示例）+ 是否附目录 */
export interface PresentationPlan {
  kinds: PresentationKind[];
  catalog: boolean;
  images?: readonly ImageCandidate[];
  /** D451：配图候选要查本地全谱库，由编排器在正文发出后才取 */
  loadImages?: () => Promise<ImageCandidate[]>;
  /** 配图开关已开（即使本地没召回到候选，也允许 AI 按上下文判断主题并配图） */
  imagesOn?: boolean;
  /** v49.250 / D423：外语句子必出「语句拆解」 */
  parse?: boolean;
  /** 拆解说明所用的语言（如「简体中文」） */
  outLang?: string;
  /** v49.251 / D424：附「人物名牌」段（由模型判断材料里有没有人物） */
  persons?: boolean;
  /** v49.279 / D452：内容类型；judge 存在时只是先按它开始，以判断结果为准 */
  type?: ExplainType;
  /** 图示：undefined＝未定，null＝不需要 */
  visual?: PresentationKind | null;
  judge?: Promise<{ type: ExplainType; visual?: PresentationKind | null }>;
  /** v49.280 / D453：由 AI 编排。focus＝用户手动选的侧重方向；allowPlain＝可改走简明解读。编排失败时按 type 的版式 */
  compose?: { focus?: ExplainType; allowPlain?: boolean; /** 模板被用户改写过、不能编排时，改回原来的类型判断 */ judge?: () => NonNullable<PresentationPlan["judge"]> };
}

// D300：示范一律用〈占位〉而非真实词条。根因（实机）：示范曾写真实内容（如术语示范「边际效用」），
// 且目录每次解释都附带——弱模型把示范词条原样抄进与之毫无关系的回答。占位只示范「字段与版式」，内容必须来自本次材料；
// 渲染侧另有确定性兜底（spec.ts groundBlock）：含〈占位〉的组件不展示，术语词条须出现在本次材料里
// （v49.240 / D413 退役《发音》pronounce 组件及其示范 / 触发条件）。
const EXAMPLES: Record<PresentationKind, string> = {
  formula: '{"type":"formula","title":"〈公式名称〉","latex":"〈LaTeX 公式〉","vars":[{"symbol":"〈符号〉","meaning":"〈含义〉"}]}',
  compare: '{"type":"compare","title":"〈对象甲〉与〈对象乙〉","entities":["〈对象甲〉","〈对象乙〉"],"rows":[{"dimension":"〈维度〉","values":["〈甲的情况〉","〈乙的情况〉"]}]}',
  chart: '{"type":"chart","kind":"bar","title":"〈图表标题〉","unit":"〈单位〉","labels":["〈类别1〉","〈类别2〉"],"series":[{"name":"〈系列名〉","values":[1,2]}],"note":"〈数据出处，如：原文第2段〉"}',
  steps: '{"type":"steps","title":"〈流程名称〉","steps":[{"title":"〈第一步要点〉","detail":"〈一句补充〉"},{"title":"〈第二步要点〉"}]}',
  timeline: '{"type":"timeline","title":"〈主题〉","events":[{"time":"〈时间〉","title":"〈事件〉","detail":"〈一句补充〉"},{"time":"〈时间〉","title":"〈事件〉"}]}',
  tree: '{"type":"tree","title":"〈体系名称〉","root":{"label":"〈总类〉","children":[{"label":"〈子类〉","note":"〈一句说明〉","children":[{"label":"〈细项〉"}]},{"label":"〈子类〉"}]}}',
  quiz: '{"type":"quiz","question":"〈题干〉","options":["〈常见误解〉","〈正确说法〉"],"answer":1,"explain":"〈为什么前者错、后者对〉"}',
  glossary: '{"type":"glossary","terms":[{"term":"〈材料里出现的术语〉","def":"〈一句白话释义〉","alias":"〈外文名，可省〉"}]}',
  analogy: '{"type":"analogy","source":"〈熟悉的事物〉","target":"〈要理解的概念〉","pairs":[{"from":"〈熟悉事物的部分〉","to":"〈概念的对应部分〉"}],"limit":"〈类比不成立之处〉"}',
  scale: '{"type":"scale","title":"〈尺度主题〉","unit":"〈统一单位〉","items":[{"label":"〈参照物〉","value":1},{"label":"〈参照物〉","value":1000,"note":"〈一句说明〉"}]}',
  examples: '{"type":"examples","items":[{"kind":"example","text":"〈一个具体例子〉","why":"〈它为什么符合〉"},{"kind":"counter","text":"〈一个容易误认的反例〉","why":"〈它为什么不算〉"}]}',
  breakdown: '{"type":"breakdown","sentence":"〈原句照抄〉","parts":[{"role":"主干","text":"〈谁做了什么〉"},{"role":"条件","text":"〈在什么条件下〉","note":"〈一句白话〉"}]}',
  parse:
    '{"type":"parse","lang":"〈语言码，如 ja / en〉","sentence":"〈片段甲〉〈片段乙〉〈片段丙〉","gloss":"〈整句译文〉","items":[{"kind":"word","text":"〈片段甲〉","form":"〈词典形〉","reading":"〈读音〉","pos":"〈词性〉","meaning":"〈在本句中的意思〉"},{"kind":"phrase","text":"〈片段乙〉","form":"〈搭配的基本形〉","reading":"〈读音〉","meaning":"〈整体意思〉"},{"kind":"pattern","text":"〈片段丙〉","form":"〈句型写法〉","meaning":"〈表达什么〉","rule":"〈前后接什么形式〉","steps":["〈原形〉","〈变形〉","〈本句形式〉"],"warn":"〈最容易错的一点〉"}]}',
  lexeme: '{"type":"lexeme","lang":"〈语言码，如 zh / en〉","word":"〈选文里的写法〉","form":"〈词典形，与 word 相同就省略〉","reading":"〈读音〉","pos":"〈词性〉","senses":[{"def":"〈选文里用的意思〉","here":true},{"pos":"〈词性〉","def":"〈另一个常用义〉"}],"parts":[{"text":"〈部件或词根〉","meaning":"〈它的意思〉"}]}',
  usage: '{"type":"usage","collocations":[{"text":"〈常见搭配〉","meaning":"〈意思〉","example":"〈一个自然的例句〉"}],"similar":[{"word":"〈容易混用的近义词〉","diff":"〈和它差在哪里〉"}],"warn":"〈最容易用错的一点〉"}',
  classical: '{"type":"classical","sentence":"〈选文原文照抄〉","notes":[{"text":"〈原文里的字词〉","reading":"〈拼音〉","meaning":"〈在这里的意思〉"}],"translation":"〈通顺的今译〉"}',
  argument: '{"type":"argument","claim":"〈作者的主张〉","against":"〈所反对的观点〉","reasons":[{"text":"〈理由〉","evidence":"〈材料里支撑它的事实或例子〉"}]}',
  html: '{"type":"html","title":"〈演示标题〉","height":320,"html":"<div>…</div><script>…</script>"}',
  image: '{"type":"image","subject":"〈根据上下文确定的对象的完整标准名称〉","kind":"〈类别〉","alias":"〈该对象的另一语言完整名称〉"}',
  flow: "flowchart TD\n  A[〈原因〉] --> B[〈机制〉]\n  B --> C[〈结果〉]"
};

/** 触发条件（目录与优先段共用）——写成「看到什么就用」，而不是「什么材料适合」 */
const WHEN: Record<PresentationKind, string> = {
  glossary: "材料里出现 2 个以上读者可能不懂的专业术语时，列术语表（term 照抄材料或解释里的原词，每条释义一句白话，≤30 字）",
  analogy: "用熟悉的事物类比陌生概念时（含「通俗解释」类追问），把类比两边逐项对应，并写明类比不成立之处",
  scale: "涉及数量级、尺度或「大 / 小到什么程度」时（如 10⁻⁸ cm、光年、纳秒），放 2–8 个参照物到同一单位的对数标尺上（value 为同一单位下的正数）",
  examples: "需要举例时，给 1–2 个具体例子，必要时配 1 个反例说明边界",
  breakdown: "原文有难读的长句时，把这一句拆成主干与修饰成分（role 如 主干 / 条件 / 原因 / 结果 / 让步 / 修饰，每个成分配一句白话）",
  formula: "涉及公式 / 方程 / 定理时，把核心公式放进组件（LaTeX，不要外包 $ 符号），并给出变量释义",
  compare: "在比较两个及以上对象时，把对比整理成表（每行一个维度，单元格≤20字）",
  chart: "材料里有 3 个以上可比较的**具体数字**时用图表；数字必须来自材料（材料用汉字数字或「三成」这类写法时换算成阿拉伯数字），或由材料数字直接算出并在 note 写明怎么算的；不要编造或估计。同一系列只放同类、可以直接比较的量，不要把总量和它的一部分并排",
  steps: "有先后次序的流程 / 操作时，用步骤组件（每步标题≤20字）",
  timeline: "涉及按时间发展的事件（≥3 个时间点）时，用时间线",
  tree: "在讲分类、组成或层级体系时，用层级组件（至多 3 层，每层≤8 项，标签≤12字）",
  quiz: "涉及常见误解或易混概念时，在讲解之后附一道单选自测（2–5 个选项，answer 为正确选项下标，从 0 起）",
  flow: "在讲因果链、机制或状态转换时，画一张 mermaid 流程图（节点≤12，节点文字≤10字）；必须用 flowchart TD 从上到下排列，不要用 LR 横向排列——AI 解释面板横向空间有限，横向会把文字压得看不清",
  parse: "选中的是外语句子时，拆出值得学的词语、搭配与句型，逐项说明",
  lexeme: "词条。word 逐字照抄选文，不加标点；外语词在选文里是变形时，form 写词典形。reading 写词典形的读音：中文写拼音（多音字按这里的意思定音），日语写假名，其他语言写国际音标，没把握就省略。senses 至多 4 个，选文里用的那个意思放第一并标 here:true，其余只列常用义，每个 ≤30 字。parts 只在字形部件或词根确有助于记忆、并且你有把握时写，否则省略",
  usage: "词的搭配与辨析，针对它在选文里的意思。collocations 列 2–4 个真实常用的搭配，例句要自然、短；用原词的语言写搭配和例句，meaning 用说明文字的语言。similar 列 1–3 个容易混用的近义词，说清差别。warn 只在确有常见误用时写",
  classical: "文言或诗词的注释与今译。sentence 逐字照抄全部选文。notes 只注古今意思不同、生僻、通假、典故或有特殊用法的字词，text 逐字取自原文，至多 12 条；reading 只给生僻字和多音字写。translation 译全文，通顺准确，补出省略的成分",
  argument: "论证结构。claim 一句话写作者的主张；against 只在材料里确有反对对象时写；reasons 按材料里的顺序列出理由，每条 ≤40 字，evidence 只写材料里真有的事实、例子或引文，没有就省略。不要替作者补理由",
  html: "只有静态组件都表达不了的交互演示才用 html；必须自包含、不引用任何外部资源",
  image: "根据上下文能判断出材料讲的主题、或其中某个关键内容是一个**确定的具体对象**（地点、建筑、作品、物种、化学物质、天体、器物、事件等）时，就给它配图——不要求原文用的是全名或无歧义的写法，由你结合上下文确定它到底指什么"
};

/** 目录顺序：学术阅读里最常命中的在前（术语 / 例子 / 类比 / 量级），html 不进目录（只作兜底，不主动引导） */
const CATALOG_ORDER: PresentationKind[] = ["glossary", "examples", "analogy", "scale", "breakdown", "compare", "formula", "steps", "flow", "tree", "timeline", "chart", "quiz", "image"];

const FENCE: Record<PresentationKind, string> = { ...Object.fromEntries(Object.keys(EXAMPLES).map((k) => [k, "nui"])), flow: "mermaid" } as Record<PresentationKind, string>;

// 系统模板（reader-explain，用户可编辑）末句是「不要输出 JSON」——组件恰是围栏里的 JSON，必须明确豁免，
// 否则模型多半服从系统提示而不出组件。注意：此行不得含围栏字样（单测按围栏计数）。
const FENCE_NOTE = "说明：组件代码块是本软件的渲染协议（会被直接渲染成表格、图表、发音按钮等可视化），不属于「不要输出 JSON」的限制范围；组件之外的正文仍不要输出 JSON。";

// v49.237 / D409：AI 输出只允许 nuispeak: 令牌——教模型在正文 / 短句发音处写内联音频令牌（读态渲染为播放按钮）
const INLINE_AUDIO_NOTE =
  "- 正文里需要朗读的外语单词或短句，写成 `[🔊 单词](nuispeak:<BCP47语言码>/<单词>)`（如 `[🔊 constrictor](nuispeak:en-US/constrictor)`；无标签写 `[🔊](nuispeak:…)`；地址里的空格写成 `%20`），软件会渲染为可点击播放按钮；不要输出 `bookasset://`、`nuitts://`、`nuiimg://` 或 `http(s)` 音频链接。";

export interface AppendixOptions {
  /** 附完整目录（每类都给可照抄的代码块示范） */
  catalog?: boolean;
  /** 简明解读：组件写进 JSON components（D301），冲突组件禁用 */
  ste?: boolean;
  /** D334：额外排除的组件（简明解读 v7 的术语只走 glossary 字段，不再给术语表组件说明） */
  exclude?: PresentationKind[];
  images?: readonly ImageCandidate[];
  imagesOn?: boolean;
  /** v49.250 / D423：追加「语句拆解」必出段（普通解释；简明解读忽略） */
  parse?: boolean;
  outLang?: string;
  /** v49.251 / D424：追加「人物名牌」段（独立于目录，不占组件名额） */
  persons?: boolean;
}

// v49.251 / D424：人物名牌段。本名写法由软件从本地知识全谱取，模型只负责指认；native / lang 仅供互证与兜底
const PERSON_EXAMPLE = '{"type":"person","items":[{"said":"〈原文里的写法〉","name":"〈通行中文全名〉","alias":"〈英文全名〉","native":"〈母语写法〉","lang":"〈母语的语言码，如 de〉"}]}';
const personSection = (ste: boolean, withParse = false) => [
  "",
  "【人物名牌（不计入上面的组件数量）】",
  "材料或问题在谈某位真实人物时，输出一个人物名牌，软件会显示他的本名、发音和肖像。没有这样的人物就不输出。",
  ste
    ? `block 写成：${PERSON_EXAMPLE}`
    : withParse
      ? `放在语句拆解组件之后的正文里（紧跟说明他的段落），格式与其他组件相同：\n\`\`\`nui\n${PERSON_EXAMPLE}\n\`\`\``
      : `放在「直答」之后，格式与其他组件相同：\n\`\`\`nui\n${PERSON_EXAMPLE}\n\`\`\``,
  "- said 逐字照抄选中文本或问题里的人名；「老师」「他」「这位哲学家」等称呼不是人名，不算。name 与 alias 写这个人的完整名称，由你结合上下文判断是谁。",
  "- native 写他母语里的通行名字（德国人写德文，俄国人写俄文字母，日本人写日文汉字）；lang 写该语言的代码。没把握就省略这两项。",
  "- 全部人物写在同一个组件里，至多 4 人，只选与解释最相关的。",
  "- 以下情况不输出：人名只作术语的一部分（如牛顿力学、图灵机）；只出现在引文出处、参考文献或致谢里；虚构或神话人物；普通私人；只有姓氏而上下文判断不出是谁。",
  "- 不要写 Q 号、网址、国籍或生卒年。正文照常用原文的译名，不必再括注本名或读音。"
];

// v49.250 / D423：语句拆解段（独立于可选组件目录，不占「至多 4 个」名额）
const PARSE_SECTION = [
  "",
  "【语句拆解（本次必须输出，不计入上面的组件数量）】",
  "选中的是外语句子。本次回答不适用上面「第一句直答」或「先给译文」的要求：原句的整句译文由下面组件的 gloss 字段给出，正文不要再写译文或整句翻译（包括不要写「译文：…」「直答：…」这样的翻译句，也不要逐字硬译原句）。",
  "把下面这个组件放在整段回答的最前面（作为第一个内容，正文之前），格式与其他组件相同：",
  `\`\`\`nui\n${EXAMPLES.parse}\n\`\`\``,
  "- gloss 写整句译文（用解释正文的语言）；原句译文只写在 gloss 里，正文不再重复翻译。",
  "- 选中多句时，只拆最值得学的 1–2 句，每句一个代码块。sentence 逐字照抄原句，不改字、不加注音。",
  "- items 列 3–8 项，只选值得学的：word 词语（实词，或不好猜的虚词）、phrase 搭配（固定搭配、惯用语、短语动词）、pattern 句型（语法结构）。常见助词、冠词、人称代词不单列。句子很短时可以少于 3 项。",
  "- text 逐字取自 sentence，写完整的词；中间隔开的结构用 … 连接（如 not only … but also）。form 写词典形或句型的通用写法（如 〜そうだ、be about to do）。",
  "- form 不确定时省略，不要猜。reading 写 **form（词典形）** 的读音，不是句中变形的读音（如 text 为 食べていた 时写 たべる）：日语写假名，中文写拼音，其他语言写国际音标；没把握就省略。句型不必写。",
  "- meaning 只写在本句中的意思，≤20 字，不带解释；它会直接成为卡片答案。",
  "- rule 只给句型写，说明前后接什么形式，≤25 字；steps 只在有词形变化时写，每步一个字符串，可用 + 表示相加。",
  "- warn 只在确有常见误用或易混点时写一句，≤30 字；没有就省略这个字段。",
  "- meaning、pos、rule、warn 用解释正文的语言写。拿不准的语法说明不要写，也不要编造用法。",
  "- 拆解里说明过的内容，正文「要点」不再逐项重复，也不要再列术语表。正文直接从要点与语境写起，不再重复翻译原句。"
];

/** D455：条目字段的写法；点选补充与整句拆解用同一套 */
export const PARSE_FIELD_RULES = PARSE_SECTION.filter((l) => /^- (text|form|meaning|rule|warn)[ 、]/.test(l));

// ---------- D451：ExplainAgent 各路请求的固定说明（全部放 system，变动内容只在 user） ----------
/** 材料不适合该组件时模型只回这个词 */
export const NONE = "NONE";
export type TextSection = "direct" | "meaning" | "origin" | "points" | "intuition" | "reading" | "limits" | "context";
/** 软件已在别处显示的内容：正文不要重复 */
export type TextCover = "parse" | "lexeme" | "classical" | "argument";

/** 正文那一路：接在系统模板后面。sections 为空＝整段作答（追问 / 自定义模板） */
export function textSystem(sections: readonly TextSection[], cover?: TextCover): string {
  const out = ["", ""];
  if (sections.length) {
    const what: Record<TextSection, string> = {
      direct: "直答，1–2 句，不加铺垫",
      meaning: "1–3 句。这个字词在选文里具体指什么、为什么是这个意思；没有前后文时说最常用的意思",
      origin: "1–3 句。字形或词义的来历、典故出处；书名、篇名、朝代、引文只有完全确定时才写，不确定就只讲字面怎样引申出现在的意思，不要编造出处",
      intuition: "2–3 句。不靠推导，用大白话讲清这个式子在说什么、各量怎样一起变化",
      reading: "2–4 条，每条一行，以「- 」开头。指出最值得注意的差距或趋势、能说明什么、不能说明什么；数字照抄材料",
      limits: "1–3 条，每条一行，以「- 」开头。这个观点要成立依赖什么前提、在什么情况下不适用；材料没有写明的，注明是读者可以追问的点",
      points: "2–4 条要点，每条一行，以「- 」开头，1–3 句。讲透关键字词、机制或理由，写明成立条件与容易误解之处；各条不重复直答，也不互相重复；引文在这里写出处与说话人",
      context: "1–2 句，说明选文在上下文中起什么作用"
    };
    out.push(
      "【本次输出格式（以本节为准，覆盖上面【回答结构】的编号与排版）】",
      "软件按固定版式显示。只输出下面几段：每段先单独一行照抄标记，再写内容。不要翻译标记，不要另加小标题，不要增减段落。",
      ...sections.map((s) => `[[${s}]]\n（${what[s]}）`)
    );
  }
  out.push("【由软件另外生成的内容】术语表、人物名牌、配图，以及对比、流程、公式等图示会由软件单独生成并排在固定位置。正文不要输出任何组件代码块，不要另列术语清单，也不要提到这些组件。");
  if (cover === "lexeme") out.push("【词条】软件会另外显示这个词的读音、词性、常用义和搭配。正文不要列出词典义项、读音或近义词。");
  if (cover === "classical") out.push("【原文注释】软件会在最上方显示原文、字词注释和全文今译。因此不适用上面「先给译文」的要求：不要写译文或逐句今译，也不要逐字注释读音和字义；要点只讲句意的难处、典故、写法或作者用意。");
  if (cover === "argument") out.push("【论证结构】软件会另外列出作者的主张和各条理由。要点不要复述它们，改为讲清其中关键的概念，以及理由怎样支持主张。");
  if (cover === "parse") out.push("【语句拆解】选中的是外语句子，软件会在回答最上方显示整句译文和逐词拆解。因此不适用上面「先直答」「先给译文」的要求：不要写译文或整句翻译，不要逐词讲解语法，直接写要点。");
  return out.join("\n");
}

const laneRules = (outLang: string, fixed = false) => [
  "你为一款阅读学习软件生成解释里的可视化组件。正文由软件另行生成，你只负责组件。用户给出选中文本，可能附来源、前后文与追问；前后文只用于读懂选文。",
  fixed
    ? `- 软件已判定这段材料要配下面这种组件，请直接生成；内容不多就少写几项。只有材料里完全没有可填的内容时才输出 ${NONE}。`
    : `- 先判断是否合适：材料不适合、信息不足，或只能靠编造才能填满时，只输出 ${NONE}。宁可不出，也不要勉强。`,
  "- 合适时只输出一个代码块，格式与示范一致，不写任何其他文字。示范里〈…〉是占位，必须换成真实内容。",
  "- 内容只能来自材料或可靠通识。人名、年代、出处、数字拿不准就不写；材料与你的印象冲突时以材料为准。",
  `- 说明文字用${outLang}书写，外语术语可保留原文。`
];
/** 指定的一种组件 */
export function componentSystem(kind: PresentationKind, outLang: string, asked = false): string {
  const only = kind === "glossary" ? ["- 只收选文用到、但选文自己没有解释的背景术语；选文正在讲解或定义的概念不收，正文会讲。这样的术语不足 1 个时输出 NONE。"] : [];
  return [...laneRules(outLang, kind !== "glossary" && !asked), ...only, "", `要生成的组件——${WHEN[kind]}：`, `\`\`\`${FENCE[kind]}\n${EXAMPLES[kind]}\n\`\`\``].join("\n");
}
/** 模型可以自选的图示 */
export const AUTO_KINDS: readonly PresentationKind[] = CATALOG_ORDER.filter((k) => k !== "glossary" && k !== "image" && k !== "quiz");
/** 本地判断不出类型：从固定清单里挑最合适的一个，或不用 */
export function autoSystem(outLang: string): string {
  const kinds = AUTO_KINDS;
  return [...laneRules(outLang), `- 从下面选**最有助于理解的一个**，至多一个；纯文字就能讲清时输出 ${NONE}。`, "", ...kinds.map((k, i) => entry(k, i + 1))].join("\n");
}
/** 人物名牌与配图对象 */
export function entitySystem(o: { persons: boolean; images: boolean }): string {
  return [
    `你为一款阅读学习软件找出材料里值得展示的人物和具体对象。只输出下面规定的代码块，不写任何其他文字；一个都没有时只输出 ${NONE}。示范里〈…〉是占位，必须换成真实内容。`,
    ...(o.persons ? personSection(false).map((l) => l.replace("放在「直答」之后，格式与其他组件相同：", "格式：")) : []),
    ...(o.images ? ["", "【配图】", entry("image", 1).slice(3), ...IMAGE_RULES] : [])
  ].join("\n");
}

/** D450：只生成「语句拆解」的请求（system + user）；context＝来源与前后文，只供判断含义 */
export function parseMessages(sourceText: string, context: string[], outLang?: string): { role: string; content: string }[] {
  const rules = PARSE_SECTION.filter((l) => l && !l.startsWith("【") && !l.startsWith("选中的是外语句子") && !l.startsWith("把下面这个组件") && !l.startsWith("- 拆解里说明过"));
  return [
    { role: "system", content: ["你是严谨的语言教师。把用户选中的外语句子拆成值得学的词语、搭配与句型。只输出下面这种代码块，不要输出任何其他文字；示范里〈…〉是占位，必须换成真实内容。", ...rules, outLang ? `- 说明文字一律用${outLang}书写。` : ""].filter(Boolean).join("\n") },
    { role: "user", content: [`【选中文本】\n${sourceText}`, ...context].join("\n\n") }
  ];
}

const IMAGE_RULES = [
  "- 先结合选区、上下文和用户问题判断这里指的到底是哪一个对象（例如材料只写「圣母院」，但讲的是巴黎的哥特建筑，就是巴黎圣母院）。原文可以只写简称、片段或别称。人物不配图，由人物名牌显示。",
  "- subject 写该对象的**完整标准名称**（百科词条名，如「巴黎圣母院」），不要照抄原文的简称；alias 写它的另一语言完整名称（如「Notre-Dame de Paris」）。",
  "- kind 只能是：place 地点、building 建筑、artifact 器物、flag 旗帜徽章、work 作品、document 文献、event 事件、taxon 物种、chemical 化学物质、astronomy 天体、anatomy 解剖结构、structure 分子/晶体结构、object 其他具体事物。",
  "- 材料里有多个确定的核心对象时（例如同时提到万神殿和斗兽场），分别为它们各配一张，每张一个独立代码块，几张连续放在一起（软件会把它们并排成一组）。同一对象只配一次，至多 4 张。不要给图片地址、链接或 Q 号。软件会自行解析和取图。",
  "- 抽象概念、泛类上位词、结合上下文仍判断不出指哪一个的对象、虚构人物、临床病变或血腥图，以及材料中已有插图的同一对象，都不要配图。"
];

/** 一类组件的说明：何时用 + 完整代码块示范（第四轮：不再给一行骨架——弱模型会模仿骨架的版式把组件写成标题和列表） */
function entry(k: PresentationKind, n: number): string {
  return `${n}. ${WHEN[k]}：\n\`\`\`${FENCE[k]}\n${EXAMPLES[k]}\n\`\`\``;
}

/** D301：简明解读（ASD-STE100 式）下与硬约束冲突的组件——类比（比喻）、例子与反例（原文没有的信息）；D334 加句子拆解（照抄原句）。
 *  其余组件保留；判断层、追加段、渲染（steJson）三处共用此表，确保冲突组件在简明解读里不出现。 */
export const STE_BLOCKED_KINDS: ReadonlySet<PresentationKind> = new Set<PresentationKind>(["analogy", "examples", "html", "breakdown", "parse", "image", "lexeme", "usage", "classical", "argument"]);

export function presentationAppendix(kinds: PresentationKind[], opts: AppendixOptions | boolean = false): string {
  const o: AppendixOptions = typeof opts === "boolean" ? { catalog: opts } : opts;
  // D424：人物归名牌，不再作为配图候选
  const images = (o.images ?? []).filter((i) => i.kind !== "person").slice(0, 5);
  const withParse = !!o.parse && !o.ste;
  const allowed = (k: PresentationKind) => Object.prototype.hasOwnProperty.call(EXAMPLES, k) && k !== "parse" && !(withParse && k === "breakdown") && !(o.ste && STE_BLOCKED_KINDS.has(k)) && !(o.exclude ?? []).includes(k);
  const withPersons = !!o.persons;
  const uniq = [...new Set(kinds)].filter((k) => k !== "image" && allowed(k));
  const withImages = allowed("image") && (images.length > 0 || !!o.imagesOn);
  const list = [...uniq, ...CATALOG_ORDER.filter((k) => k === "image" ? withImages : o.catalog && !uniq.includes(k) && allowed(k))];
  if (!list.length && !withParse && !withPersons) return "";
  const out: string[] = o.ste
    ? [
        "",
        "【可视化组件（可选）】",
        "如果下面某种组件对理解**确实有帮助**，把它写进 JSON 的 components 数组，至多 4 个；没有合适的就输出空数组。组件内的文字同样遵守上面的短句规则，只用原文里有的信息。",
        "写法：{\"after\": N, \"block\": 〈示范代码块里的那个 JSON 对象〉}；流程图写 {\"after\": N, \"mermaid\": \"〈mermaid 源码〉\"}。N 是组件要紧跟其后的原句编号——组件会显示在第 N 句的解释后面，所以 N 选组件所说明的那一句。",
        "- 示范里〈…〉是占位，只示范字段：必须换成本次材料里的真实内容，绝不能把示范原样输出；材料里没有的就不要输出该组件。",
        "- 不要用类比、比喻或举例类组件。",
        INLINE_AUDIO_NOTE,
        uniq.length && o.catalog ? "可用组件（前 " + uniq.length + " 种最可能适合这段材料）：" : "可用组件："
      ]
    : [
        "",
        "【可视化组件（可选）】",
        withImages ? "如果下面某种组件对理解**确实有帮助**，就用它。其他组件至多 4 个，配图另外至多 4 张；没有合适的就不加。" : "如果下面某种组件对理解**确实有帮助**，就用它，至多 4 个；没有合适的就不加。",
        withParse
          ? "位置：语句拆解组件放在整段回答的最前面（作为第一个内容，见下方语句拆解段）；其他组件**插在正文中它所说明的那段内容之后**（紧跟相关段落），不要一律堆在回答末尾；正文仍要完整（写要点与语境，不再重复翻译原句），组件只是配图，不能代替正文。"
          : "位置：把组件**插在正文中它所说明的那段内容之后**（紧跟相关段落），不要一律堆在回答末尾；正文仍要完整（第一句直答，再讲机制与联系），组件只是配图，不能代替正文。",
        "格式要求（必须严格遵守，否则界面无法显示）：",
        "- 每个组件单独一个代码块：第一行只写 ```nui，中间是一个 JSON 对象（照抄示范的字段名，只替换内容），最后一行只写 ```。流程图例外，用 ```mermaid。代码块前后各空一行。",
        "- 不要把组件名（glossary、analogy、scale 等）写成标题、列表或正文；不要把 JSON 拆成列表项；不要用 ```json。",
        "- 示范里〈…〉是占位，只示范字段与版式：必须换成本次材料里的真实内容，绝不能把示范原样输出；组件里的词条、对象、数字都必须来自上面的材料或你的解释，材料里没有的就不要输出该组件。",
        "- 组件里的内容不要在正文里再整段重复；数字必须来自材料或常识，不确定就不要编。",
        INLINE_AUDIO_NOTE,
        `- ${FENCE_NOTE}`,
        uniq.length && o.catalog ? "可用组件（前 " + uniq.length + " 种最可能适合这段材料）：" : "可用组件："
      ];
  list.forEach((k, i) => out.push(entry(k, i + 1)));
  if (withImages) {
    out.push(
      ...IMAGE_RULES,
      ...(images.length ? ["本地图库在材料里识别到的对象（仅供参考，不限于此；按上下文确定所指后再写完整名称）："] : [])
    );
    for (const { name, kind, has } of images) {
      const sources = [has.atlas && "Atlas 图片", has.wp && "Wikipedia 首图", has.ext && "外部图源标识符"].filter(Boolean);
      out.push(`- ${JSON.stringify(name)}（类别 ${kind}；${sources.join("、") || "无本地图源记录"}）`);
    }
  }
  if (withPersons) out.push(...personSection(!!o.ste, withParse));
  if (withParse) {
    out.push(...PARSE_SECTION);
    if (o.outLang) out.push(`- 本次回答的正文、标题与组件说明一律用${o.outLang}书写；只有引用的外语原文保持原样，说明文字不要跟随原文的字形。`);
  }
  return out.join("\n");
}
