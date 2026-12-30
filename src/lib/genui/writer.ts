// v49.291 / D464：主笔（写整篇解释的那一路）的组件约定，与各组件请求的说明。只由 explainAgent 引用，按需加载，不进首屏。
// 怎样讲解的原则在用户可编辑的 reader-explain 模板里；这里只说「组件怎么用、信号怎么写」。
import { chartSystem } from "./chartPrompt";
import { ENTITY_KINDS } from "./spec";
import { IMAGE_RULES, NONE, PERSON_RULES, componentSystem, laneRules, type PresentationKind } from "./prompt";

export type WriterKind = Exclude<PresentationKind, "html" | "flow" | "steps" | "timeline" | "tree"> | "person" | "entity" | "dict" | "research";

/** 组件及各自适合的场合。字段怎么填由写组件的那一路负责 */
const USES: Record<WriterKind, string> = {
  entity: "实物卡：选文或讲解的中心是一个有确定所指的东西（物种、食物、物品、产品、书籍作品、矿石、元素、化学物质、天体、地点建筑等）。显示图片、原名、发音、译名和一句说明。抽象概念、泛称和人物不要用",
  person: "人物名牌：正在谈某位真实人物。显示本名、发音和肖像",
  image: "配图：光看文字想不出样子，需要看结构、剖面、构造或场景。只要认识这个东西本身时用 entity",
  parse: "语句拆解：选文是外语句子。显示整句译文，并逐项讲解词语、搭配和句型；固定显示在回答最上方",
  lexeme: "词条：选中的就是这个字词，读者想知道它的读音、词性和义项。句子、段落里的概念不用它，在正文里讲",
  dict: "词典：选文里有读者可能不认识的字词——句子里夹杂的外语单词、生僻字词、古今异义词，或选中的就是一个词。软件直接取本机词典的读音和释义，只需点名：[[dict|词1、词2]]，逐字照抄选文，挑关键的几个，常见词不列",
  usage: "搭配与辨析：选中的是一个词，它容易用错或容易和近义词混淆",
  classical: "原文注释与今译：选文是文言或诗词",
  compare: "对比表：几个对象在几个方面各有不同，逐项对照比文字清楚",
  chart: "图表：画出来比文字更容易看懂的关系——因果与机制、流程与步骤、时间先后、分类与组成、循环、异同、定位、结构与部件、可比较的数字等。只说要表达什么关系、重点是什么；用哪种图由画图的那一路决定",
  formula: "公式：核心公式与各符号的含义",
  scale: "标尺：数量级差距很大，读者对大小没有概念",
  analogy: "类比：概念陌生抽象，有贴切的熟悉事物可以逐项对应",
  examples: "例子与反例：说法抽象，或边界容易误认",
  breakdown: "长句拆解：母语里结构复杂、难读的长句",
  argument: "论证结构：几条理由支撑一个主张，关系值得理清",
  glossary: "术语表：选文用到两个以上背景术语，但自己没有解释",
  quiz: "自测题：有一个很常见的误解值得当场检验",
  research: "查资料：讲清这段话需要核实或补充一个会变化的、较新的或你没有把握的事实。软件会联网查找并附来源"
};
export const isWriterKind = (v: string): v is WriterKind => Object.prototype.hasOwnProperty.call(USES, v);

/** 能识别但不再写进目录：词条由词典组件代替，词典没收录时才由 AI 补（D465）；外语句子由软件判断并固定先出语句拆解（D467） */
const RETIRED: ReadonlySet<WriterKind> = new Set<WriterKind>(["lexeme", "parse"]);

/** 名称不同、现在由别的组件承担的信号 */
export const SIGNAL_ALIAS: Readonly<Record<string, WriterKind>> = { lexeme: "dict", flow: "chart", steps: "chart", timeline: "chart", tree: "chart" };

/** 接在系统模板后面：组件目录与信号写法 */
export function writerSystem(o: { images: boolean; research: boolean }): string {
  const kinds = (Object.keys(USES) as WriterKind[]).filter((k) => !RETIRED.has(k) && (k !== "image" || o.images) && (k !== "research" || o.research));
  return [
    "", "",
    "【组件】",
    "写到某处，内容适合用组件表达时就用组件，不要全写成大段文字：在那里单独写一行信号，软件会马上另行生成这个组件，放在信号所在的位置：",
    "[[组件名|要说明的对象或问题|要点]]",
    "例：",
    "[[entity|うさぎ|这里指家兔]]",
    "[[compare|甲与乙|从成因、适用条件两方面对照]]",
    "[[chart|价格怎样影响需求|从涨价到需求下降的因果链，重点是替代效应]]",
    "下面几样东西正文替代不了。遇到时一定要写信号，通常放在第一段之后；相应的内容就不要在正文里自己列：",
    "- 选中的是一个具体东西或它的名字（物种、食物、物品、产品、书、矿石、元素、地方等，尤其是外语名称）→ entity，让读者看到实物、读音和译名。",
    "- 选中的是字词、成语或外语单词，或母语句子里夹着外语单词、生僻字词 → dict，读音和义项交给它（文言里的一两个字也用它）。用户消息里已附【软件已显示的词典内容】的词不要再点名。",
    "- 选中的是整句的文言或诗词 → classical，注释和今译交给它。",
    "- 正在谈某位真实人物 → person。",
    "- 选文有两个以上可以比较的数量（增减、占比、高低、先后变化）→ chart；数量级差距很大、难以想象 → scale。",
    "下面这些关系，选文里写到了，或讲清选文必须讲到，就用对应的组件代替那段文字：",
    "- 两个以上的对象、观点或做法互相对照 → compare。",
    "- 三个以上环节的因果或机制、先后步骤、几个时间点、分类或组成 → chart。只有「因为甲所以乙」这样一层的，用文字讲。",
    "- 说法抽象，读者难以想象 → examples 或 analogy，选更贴切的一个。",
    "- 几条理由支撑一个主张 → argument。公式或定量关系 → formula。两个以上没解释的术语 → glossary。",
    "写法与分寸：",
    "- 信号独占一行，写在它所配合的那段文字之后，然后接着写正文。要点用一句话交代组件该讲什么，不要写成品内容，也不要写 JSON。",
    "- 动笔前先看一遍上面的关系：论述、说明、数据、史实类的选文大多至少适合一个组件，选最能说明卡点的一两个，不要堆砌。平常的叙事、描写、对话和一句话的建议没有上述关系，一个组件也不要用；不要把你自己推想的情节、心理或理由画成图。",
    "- 交给组件的内容，正文不再写一遍，换个说法也不行；正文只讲组件没有的：它说明什么、为什么、有什么要留意。关键结论在正文里用一句话说清，因为组件可能不显示。",
    "- 写了 classical：正文不写整句译文，也不逐词解释字词。写了 dict，或词典内容已由软件显示：不列读音和义项，只说它在这里取哪个意思、有什么要留意。写了 formula：不列符号含义。写了 compare、chart：不逐项复述其中的内容。",
    "- 同一个东西只交给一个组件。",
    "- 信号之后接着往下讲新的内容，不要从头再解释一遍选文。没有新内容就结束。",
    "- 不要在正文里提到组件、信号或「见下图」。",
    "可用的组件：",
    ...kinds.map((k) => `- ${k}：${USES[k]}`)
  ].join("\n");
}

const PERSON_SYSTEM = (outLang: string) => [
  `你为一款阅读学习软件指认材料里的真实人物，软件会显示他的本名、发音和肖像。只输出一个代码块，不写任何其他文字；没有合适的人物时只输出 ${NONE}。示范里〈…〉是占位，必须换成真实内容。说明文字用${outLang}。`,
  ...PERSON_RULES
].join("\n");

const ENTITY_EXAMPLE = '{"type":"entity","items":[{"name":"〈材料里的原名〉","lang":"〈原名的语言码，如 ja / en / zh〉","reading":"〈读音〉","label":"〈译名〉","kind":"〈类别〉","formal":"〈正式学名〉","latin":"〈拉丁学名〉","formula":"〈化学式〉","by":"〈作者或品牌〉","detail":"〈年份或型号〉","about":"〈一句说明〉","subject":"〈完整标准名称〉","alias":"〈另一语言的完整名称〉"}]}';
const ENTITY_SYSTEM = (outLang: string) => [
  ...laneRules(outLang),
  "",
  "要生成的组件——实物卡：让读者一眼认识这个东西。",
  "```nui\n" + ENTITY_EXAMPLE + "\n```",
  "- 只写要求的那一个对象，items 只有一项。先结合上下文判断它到底指什么。它是抽象概念、泛称、人物或判断不出所指时，只输出 NONE。",
  "- 对象就是【要生成的内容】指定的那个，不要换成它的原料、上位类或相关的东西（要的是迷迭香茶，就不要写成迷迭香）。name 逐字照抄材料里的完整写法（外语就写外语）。reading：日语写假名，中文写拼音（只给生僻字或多音字），其他语言写国际音标；没把握或 name 本身已是假名就省略。",
  `- label 写它在${outLang}里的通行名称；与 name 相同就省略。`,
  "- formal 与 latin 只给物种写：formal 是中文学名（与 label 相同就省略），latin 是拉丁学名。加工品（如茶、果酱）不写这两项，它由什么做成写在 about 里。formula 只给矿石、元素和化学物质写。by 与 detail 只给作品（作者、年份）和产品（品牌、型号）写。拿不准的字段一律省略，不要猜。",
  `- about 用${outLang}写一句话，40 字以内，说清它是什么、有什么特点；不要重复上面各字段。`,
  "- subject 写该对象用于查找图片的完整标准名称（百科词条名，中文优先）；alias 写它的另一语言完整名称。",
  `- kind 只能是：${ENTITY_KINDS.join("、")}。`,
  "- 不要给图片地址、链接或编号。"
].join("\n");

/** 某个组件请求的 system；全部是固定内容，命中前缀缓存 */
export function kindSystem(kind: Exclude<WriterKind, "parse" | "dict" | "research">, outLang: string): string {
  if (kind === "person") return PERSON_SYSTEM(outLang);
  if (kind === "chart") return chartSystem(outLang);
  if (kind === "entity") return ENTITY_SYSTEM(outLang);
  return componentSystem(kind, outLang) + (kind === "image" ? "\n" + IMAGE_RULES.join("\n") : "");
}
