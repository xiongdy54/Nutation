// v49.293 / D466：图表请求的说明——图的目录、各种数据的写法。AI 选图并写内容，排布全部由软件完成。
// 只由 writer.ts 引用，随解释流程按需加载。
import { DIAGRAMS, type DiagramKind } from "./diagram";
import { NONE, laneRules } from "./prompt";

/** 各种图适合表达什么；专业图只在材料正好讲这类内容时用 */
export const CHART_USES: Record<DiagramKind, string> = {
  flow: "因果链、机制、判断与分支", state: "一个对象在几种状态之间转换", loop: "首尾相接、反复进行的过程", steps: "照顺序做的几步，没有分支", timeline: "有明确时间的几个事件",
  tree: "分类、组成、上下位关系", org: "机构与隶属", fishbone: "一个结果的多方面原因", nested: "一层套一层的包含关系", layers: "上下叠放的层次", pyramid: "由基础到顶端、逐层依赖或递减", venn: "两三个概念的异同与交集", quadrant: "按两个维度给事物定位", radar: "在几个方面比较一两个对象的强弱",
  bar: "几类事物的数量比较", line: "数量随时间或条件变化", waterfall: "一个总数怎样逐项增减得到", slope: "几个对象在两个时点之间的变化", bump: "名次随时间的变化", dumbbell: "同一对象两个数值之间的差距", funnel: "逐级减少的数量", treemap: "一个整体里各部分的大小", unitgrid: "百分比构成，三五部分", marimekko: "两层占比同时比较", sankey: "数量从来源流向去处", heatmap: "行与列交叉处的数值高低",
  scatter: "两个变量的关系", bubble: "两个变量再加大小", beeswarm: "一批数值的分布", box: "几组数据的中位数与离散程度", ridgeline: "几组分布的形状比较", stream: "几种构成随时间此消彼长", polar: "一天、一年等周期里的数量",
  sequence: "几方之间按先后来回传递", swimlane: "几个人或部门分工完成的流程", procedure: "办事手续或标准作业", process: "多方协作的业务过程", dataflow: "数据由谁处理、流向哪里",
  gantt: "几项工作的起止时间", schedule: "有先后依赖与工期的计划，软件会算出关键路径", route: "沿线各站的距离", journey: "一段经历里感受的起伏", kanban: "按进度分栏的事项", arc: "一列人或事物两两之间的联系",
  exploded: "一件东西由哪些部件或层次叠成", plan: "房间、院落、街区里的相对位置", packet: "报文、寄存器等按位排列的字段",
  arch: "系统由哪些部分组成、怎样相连", stack: "从来源到使用的总体结构", integration: "多个来源汇入再分发", context: "一个系统与外部的人和系统", deploy: "程序部署在哪些环境", depend: "模块或概念之间的依赖", delta: "改动前后的结构差别", itstate: "现有系统及其痛点",
  er: "几类事物及其数量对应关系", uml: "类、接口与继承", schema: "数据库表与外键", git: "代码分支与合并", sbgn: "代谢、信号通路等生物过程", blueprint: "服务过程的台前与幕后", events: "命令、事件与视图", security: "谁对什么有哪些权限", trace: "需求是否都有对应的实现与验证", storymap: "用户活动与各版本功能", medallion: "资料逐级加工", wardley: "各组成部分离用户多近、成熟到什么程度"
};
const GROUPS: [string, DiagramKind[], string, string][] = [
  ["节点与连线", ["flow", "state", "depend", "arc", "arch", "stack", "integration", "context", "itstate", "deploy", "delta", "schedule", "sbgn", "er", "uml", "schema"],
    '"groups":[{"id":"g1","label":"〈分区〉"}],"nodes":[{"id":"a","label":"〈名称〉","note":"〈补充〉","in":"g1"},{"id":"b","label":"〈名称〉","key":true}],"edges":[{"from":"a","to":"b","label":"〈关系〉"}]',
    "nodes 3–12 个，id 用简短字母；groups 与 in 只在确有分区时写。edges 的 label 只在关系不言自明以外才写；虚线（可选、间接、返回）写 \"dash\":true。shape 可写：start 起点、end 终点、decision 判断（label 写成问句，每条出线都要有 label）、store 存储、external 外部。delta 给节点和连线写 state：add 新增、remove 移除、change 改动、move 移动。schedule 每个节点写 value（工期）。sbgn 的酶写 \"shape\":\"process\"。er、uml、schema 的节点写 rows:[{\"name\":\"〈字段〉\",\"kind\":\"〈类型〉\",\"tag\":\"PK\"}]；er 的连线写 \"ends\":[\"1\",\"N\"]；uml 的连线写 \"mark\"：inherit 继承、realize 实现、compose 组合、aggregate 聚合、depend 使用"],
  ["分道", ["swimlane", "procedure", "process", "dataflow", "git"],
    '"lanes":[{"id":"p","label":"〈参与者〉"},{"id":"q","label":"〈参与者〉"}],"nodes":[{"id":"a","label":"〈事项〉","lane":"p"}],"edges":[{"from":"a","to":"b","label":"〈条件〉"}]',
    "lanes 2–5 道，每个节点都写 lane。shape 可写 start、end、decision；procedure 另可写 operate 操作、move 搬送、wait 等待、inspect 检查、file 归档、create 制作"],
  ["往来", ["sequence"], '"lanes":[{"id":"p","label":"〈参与者〉"},{"id":"q","label":"〈参与者〉"}],"edges":[{"from":"p","to":"q","label":"〈传递什么〉"},{"from":"q","to":"p","label":"〈返回什么〉","dash":true}]', "edges 按发生的先后写；返回写 dash；自己处理的动作 from 与 to 相同"],
  ["依次排列的项目", ["steps", "timeline", "loop", "pyramid", "layers", "funnel", "route", "journey", "gantt", "venn", "packet", "exploded", "plan"],
    '"items":[{"label":"〈名称〉","note":"〈一句补充〉"},{"label":"〈名称〉","key":true}]',
    "timeline 每项写 time。loop 3–8 项，可另写 \"center\"。pyramid、layers、exploded 自上而下写。funnel、route 每项写 value（数量、里程），外层写 unit。journey 的 value 写 −2 到 2，表示感受好坏。gantt 外层写 labels（时间刻度），每项写 start 与 end（刻度的序号，从 0 起，可用小数）。venn 2–3 项，外层写 \"overlaps\":[{\"of\":[0,1],\"label\":\"〈共同点〉\"}]。packet 每项写 value（位数，长度不定写 0），外层写 per（每行位数）。exploded 每项写 shape：slab 板、sheet 薄片、strata 地层、disc 圆片、ring 圆环、cylinder 圆柱、lens 镜片、gear 齿轮、coil 线圈、fan 风扇、box 盒、lid 盖、tray 托盘、board 电路板、chip 芯片、die 晶片、battery 电池、screen 屏幕、frame 中框、back 后盖、phone 手机、keyboard 键盘、keycaps 键帽、switches 轴体、plate 定位板。plan 每项写 x、y、w、d（左上角与宽、深，用同一单位）和 shape：room 房间、door 门、desk 桌、table 圆桌、sofa、bed、shelf 架、counter 台、building 楼、house 房屋、tower 塔、tank 罐、tree 树、road 路、water 水面、lawn 草地"],
  ["树", ["tree", "org", "fishbone", "nested"], '"root":{"label":"〈总称〉","children":[{"label":"〈分支〉","note":"〈补充〉","children":[{"label":"〈细项〉"}]}]}', "至多 4 层，每层至多 6 项。fishbone 的 root 写结果，第一层写原因的类别，第二层写具体原因"],
  ["数值", ["bar", "line", "waterfall", "slope", "bump", "dumbbell", "treemap", "unitgrid", "marimekko", "radar", "polar", "box", "ridgeline", "stream"],
    '"unit":"〈单位〉","labels":["〈类别甲〉","〈类别乙〉"],"series":[{"name":"〈系列〉","values":[1,2]}],"note":"〈数据出处或算法〉"',
    "values 与 labels 等长。只有一组数据时 series 只写一项。waterfall 的减少写负数，totals 写属于总数的列的序号。slope 的 labels 只写两个时点，每个对象一项 series。dumbbell 正好两项 series。bump 的 values 写名次。box 的五项 series 依次为最小值、下四分位、中位数、上四分位、最大值。同一张图只放可以直接比较的量，不要把总量和它的一部分并排"],
  ["散点与定位", ["quadrant", "scatter", "bubble", "beeswarm", "wardley"], '"x":{"label":"〈横轴〉","lo":"〈低端〉","hi":"〈高端〉"},"y":{"label":"〈纵轴〉","lo":"〈低端〉","hi":"〈高端〉"},"items":[{"label":"〈名称〉","x":70,"y":30}]',
    "quadrant 与 wardley 的 x、y 是 0–100 的相对位置；quadrant 另写 \"corners\"：左上、右上、左下、右下四格的名称。wardley 给 items 写 id，用 edges 连线，x 越大越成熟，y 越大离用户越近。scatter、bubble 写真实数值，bubble 另写 size；beeswarm 只写 x"],
  ["表格式", ["heatmap", "security", "trace", "blueprint", "events", "storymap"], '"cols":["〈列一〉","〈列二〉"],"rows":[{"label":"〈行〉","cells":["〈内容〉",null]}]', "cells 与 cols 等长，空的写 null。heatmap 的 cells 写数字。trace 有对应写 ✓。blueprint、events 的列是先后阶段，行是层次"],
  ["分栏", ["kanban", "medallion"], '"groups":[{"label":"〈栏目〉","note":"〈说明〉","items":[{"label":"〈事项〉"}]}]', "groups 2–5 栏"],
  ["流量", ["sankey"], '"unit":"〈单位〉","nodes":[{"id":"a","label":"〈来源〉"},{"id":"b","label":"〈去处〉"}],"edges":[{"from":"a","to":"b","value":10}]', "每条 edges 写 value，不能绕回起点"]
];

export function chartSystem(outLang: string): string {
  return [
    ...laneRules(outLang),
    "",
    "要生成的组件——图表。先从目录里挑最能让读者一眼看懂的一种，再写出内容；软件负责排布和绘制。",
    "- 通常只画一张。只有两张图各讲一件事、都不可少时才写两个代码块，类型要不同。",
    "- 按内容的关系选图，不要按题材选。两种都合适时选简单、常见的。目录里带「专业」的只在材料正好讲这类内容时用。",
    "- 要表达的是材料里的数量时，用数值类的图（比较用 bar，随时间变化用 line，构成用 unitgrid 或 treemap，只有一个对象的前后两个数也用 bar，几个对象在两个时点的变化用 slope，几个对象各有两个数值用 dumbbell），不要画成流程图。单位不同的数量不放进同一张图，选最能说明问题的一组。",
    "- 只保留理解所需的内容：节点文字不超过 12 字，note 不超过 20 字，关系写 2–6 字。宁可少几项，不要把整段话塞进去。",
    '- 给最值得记住的 1–3 项写 "key":true，它们会突出显示，并用来出复习题。',
    "- 数字必须来自材料，或由材料里的数字直接算出（在 note 写明算法）。材料没有数字就不要用数值类的图。",
    `- 每个代码块写一个 JSON 对象：{"type":"diagram","kind":"〈图的代号〉","title":"〈标题〉", …各类的内容}。材料里确实没有可画的东西时只输出 ${NONE}。`,
    "",
    "【目录与写法】",
    ...GROUPS.map(([name, kinds, sample, rules]) => [`■ ${name}`, ...kinds.map((k) => `${k} ${DIAGRAMS[k][0]}${PRO.has(k) ? "（专业）" : ""}：${CHART_USES[k]}`), `写法：${sample}`, `${rules}。`].join("\n")),
    "",
    "示范：",
    '```nui\n{"type":"diagram","kind":"flow","title":"〈标题〉","nodes":[{"id":"a","label":"〈原因〉"},{"id":"b","label":"〈机制〉","key":true},{"id":"c","label":"〈结果〉"}],"edges":[{"from":"a","to":"b"},{"from":"b","to":"c","label":"〈条件〉"}]}\n```'
  ].join("\n");
}
const PRO = new Set<DiagramKind>(["arch", "stack", "integration", "context", "itstate", "deploy", "delta", "schedule", "sbgn", "er", "uml", "schema", "git", "dataflow", "packet", "wardley", "events", "security", "trace", "storymap", "blueprint", "medallion", "kanban"]);
export const CHART_KINDS_COVERED = GROUPS.flatMap(([, k]) => k);
