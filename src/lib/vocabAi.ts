// v49.266 / D439：需要 AI 的预制卡（近义辨析 / 常用搭配 / 情景造句）——组请求与解析返回（纯函数）+ 小型执行器。
// AI 只提供素材，卡面由本地模板拼出；返回不合格（没挖到词、没有实际差别）就不出卡。
import { cueLang, surfaceFirst, type DictionaryEntry, type PresetKind, type ReadingContext, type VocabDraft } from "./dict";
import { isKana, toHiragana } from "./jaInflect";
import { cueOf } from "./vocabFace";
import { clozeDraft, headAndGloss, locateHeadword, splitWords } from "./vocabPresets";

type Msg = { role: "system" | "user"; content: string };
export interface AiCardJob {
  /** 近义辨析的对象词；其余为空 */
  target: string;
  kind: PresetKind;
  messages: Msg[];
  parse: (answer: string) => VocabDraft[];
}
/** 自动处理的近义词个数；其余由用户点「继续」 */
export const AUTO_CONTRAST = 4;
const PARALLEL = 2;

function jsonOf(answer: string): Record<string, unknown> | null {
  const a = answer.indexOf("{");
  const b = answer.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(answer.slice(a, b + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[{}]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
const HAN = /\p{Script=Han}/u;
const KANA = /[\u3040-\u30ff]/;
/** D441：读音的写法随词的语言而定，不让模型按字形去猜（日语「矮小」不是中文词） */
function readingRule(lang: string): string {
  if (lang === "ja") return "- reading：【近义词】的日语读音，只写平假名，不写罗马字或拼音；本身就是假名时留空。";
  if (lang === "zh") return "- reading：【近义词】的汉语拼音。";
  return "- reading 留空。";
}
function checkedReading(word: string, reading: string, lang: string): string {
  if (lang === "zh") return reading;
  if (lang !== "ja" || !HAN.test(word) || !reading) return "";
  const kana = toHiragana(reading);
  if (!isKana(kana)) throw new Error("AI 返回的读音不是假名");
  return kana;
}
/** 日语例句必有假名；没有就是写成了中文 */
function checkedExample(text: string, lang: string): string {
  if (lang === "ja" && text && !KANA.test(text)) throw new Error("AI 返回的例句不是日语");
  return text;
}
const named = (word: string, reading: string) => (reading && reading !== word ? `${word}（${reading}）` : word);

export function aiCardJobs(entry: DictionaryEntry, ctx: ReadingContext, kinds: PresetKind[], outLang: string): AiCardJob[] {
  const word = entry.word;
  const lang = cueLang(entry.language);
  const { head, gloss } = headAndGloss(entry, ctx);
  const facts = [
    `【词】${named(word, entry.reading ?? "")}（${lang}）`,
    gloss ? `【释义】${gloss.slice(0, 400)}` : "",
    ctx.sentence && ctx.sentence !== ctx.selectedText ? `【原句】${ctx.sentence.slice(0, 300)}` : "",
  ].filter(Boolean).join("\n");
  const ask = (rules: string[], extra = ""): Msg[] => [
    { role: "system", content: [`你是严谨的外语教师，为学习者准备记忆卡片的素材。说明用${outLang === "中文" ? "简体中文" : outLang}写，外语部分保持${lang}。`, "只输出一个 JSON 对象，不要代码块、不要其他文字。", ...rules].join("\n") },
    { role: "user", content: [facts, extra].filter(Boolean).join("\n") },
  ];
  const jobs: AiCardJob[] = [];

  if (kinds.includes("aiContrast")) {
    for (const other of splitWords(entry.synonyms, word)) {
      jobs.push({
        kind: "aiContrast",
        target: other,
        messages: ask([
          '格式：{"reading":"近义词的读音","here":"","there":"","hereExample":"","thereExample":""}',
          `- 【词】和【近义词】都是${lang}词，一律按${lang}里的意思和用法比较${entry.language === "ja" ? "；写成汉字的也是日语词，不要当成中文" : ""}。`,
          "- 比较两个词，只写最值得记的一个差别（语体、对象、范围或感情色彩之一）。",
          "- here 写【词】的特点，there 写【近义词】的特点，各 ≤20 字，互相对照。",
          `- hereExample / thereExample：各一个自然的${lang}短句，体现这个差别，必须分别用到两个词。`,
          readingRule(entry.language),
          "- 没有可靠的差别时，here 与 there 留空，不要编造。",
        ], `【近义词】${other}（${lang}）`),
        parse: (answer) => {
          const o = jsonOf(answer);
          const here = str(o?.here, 60);
          const there = str(o?.there, 60);
          if (!here || !there || here === there) return [];
          const hereExample = checkedExample(str(o?.hereExample, 160), entry.language);
          const thereExample = checkedExample(str(o?.thereExample, 160), entry.language);
          const reading = checkedReading(other, str(o?.reading, 60), entry.language);
          const side = (w: string, reading: string, note: string, ex: string) => `**${named(w, reading)}**：${note}${ex ? `\n\n${ex}` : ""}`;
          return [{
            kind: "aiContrast", cardType: "qa", cloze: null, example: null,
            contextPrefix: cueOf(lang, "contrast"),
            front: `「${word}」和「${other}」有什么区别？`,
            back: `${side(word, entry.reading ?? "", here, hereExample)}\n\n${side(other, reading, there, thereExample)}`,
          }];
        },
      });
    }
  }
  if (kinds.includes("aiCollocation")) {
    jobs.push({
      kind: "aiCollocation",
      target: "",
      messages: ask([
        '格式：{"items":[{"phrase":"","blank":"","meaning":""}]}',
        "- 给出这个词最常用的 2 个搭配。phrase 是完整搭配，必须包含这个词（可变形）。",
        "- blank 是 phrase 中与它搭配的那个词，逐字取自 phrase，不能是这个词本身。",
        "- meaning：整个搭配的意思，≤20 字。没有把握就少给。",
      ]),
      parse: (answer) => {
        const items = jsonOf(answer)?.items;
        return (Array.isArray(items) ? items : []).slice(0, 2).flatMap((x: Record<string, unknown> | null) => {
          const phrase = str(x?.phrase, 80);
          const blank = str(x?.blank, 40);
          const meaning = str(x?.meaning, 60);
          const i = blank ? phrase.indexOf(blank) : -1;
          if (i < 0 || !meaning || !locateHeadword(phrase, word, entry.language)) return [];
          const h = { before: phrase.slice(0, i), word: blank, after: phrase.slice(i + blank.length) };
          // 空里不能是词头，也不能吞掉词头
          if (!locateHeadword(`${h.before} … ${h.after}`, word, entry.language)) return [];
          return [clozeDraft("aiCollocation", cueOf(lang, "collocation"), h, meaning, `${phrase}\n\n${head}`, phrase)];
        });
      },
    });
  }
  if (kinds.includes("aiScene")) {
    jobs.push({
      kind: "aiScene",
      target: "",
      messages: ask([
        '格式：{"sentence":"","translation":""}',
        "- 换一个与【原句】不同的日常情景，写一个自然的句子，用上这个词（按【释义】中的意思，可变形），其余用词尽量简单。",
        "- 只看句子其余部分就能推出这里该用这个词。长度 ≤ 25 个词（中日韩 ≤ 40 字）。",
        "- translation：整句的翻译。",
      ]),
      parse: (answer) => {
        const o = jsonOf(answer);
        const sentence = str(o?.sentence, 240);
        const h = locateHeadword(sentence, word, entry.language);
        if (!h || !/\p{L}/u.test(h.before + h.after)) return [];
        return [clozeDraft("aiScene", cueOf(lang, "scene"), h, gloss, surfaceFirst({ surface: h.word, word: entry.word, lang: entry.language, cloze: `${h.before}{{c1::${h.word}}}${h.after}` }, [head, str(o?.translation, 240)].filter(Boolean).join("\n\n")), sentence)];
      },
    });
  }
  return jobs;
}

const done = new Map<string, VocabDraft[]>(); // 本次运行内：同一请求不重复花费额度

/** 逐个执行（同时最多 2 个）；返回停止函数。单个失败不影响其余 */
export function runAiCards(
  jobs: AiCardJob[],
  chat: (messages: Msg[], onCancel: (cancel: () => void) => void) => Promise<string>,
  on: { cards: (drafts: VocabDraft[], job: AiCardJob) => void; failed: (job: AiCardJob, message: string) => void; settled: () => void },
): () => void {
  let stopped = false;
  let next = 0;
  let active = 0;
  const cancels = new Set<() => void>();
  const step = () => {
    if (stopped) return;
    if (!active && next >= jobs.length) return on.settled();
    while (active < PARALLEL && next < jobs.length) {
      const job = jobs[next++];
      const key = JSON.stringify(job.messages);
      active++;
      let cancel: (() => void) | null = null;
      const cached = done.get(key);
      (cached ? Promise.resolve(cached) : chat(job.messages, (c) => { cancel = c; cancels.add(c); }).then((answer) => {
        const drafts = job.parse(answer);
        done.set(key, drafts);
        return drafts;
      })).then(
        (drafts) => { if (!stopped) on.cards(drafts, job); },
        (err) => { if (!stopped) on.failed(job, err instanceof Error ? err.message : String(err)); },
      ).finally(() => {
        if (cancel) cancels.delete(cancel);
        active--;
        step();
      });
    }
  };
  step();
  return () => {
    stopped = true;
    cancels.forEach((c) => c());
  };
}

/** 设置预览用的示例（预览不请求 AI） */
export function sampleAiDrafts(kinds: PresetKind[], lang: string): VocabDraft[] {
  const ja = lang === "ja";
  const name = cueLang(ja ? "ja" : "en");
  const all: VocabDraft[] = [
    {
      kind: "aiContrast", cardType: "qa", cloze: null, example: null, contextPrefix: cueOf(name, "contrast"),
      front: ja ? "「道端」和「路傍」有什么区别？" : "「reluctant」和「unwilling」有什么区别？",
      back: ja
        ? "**道端（みちばた）**：日常口语\n\n道端に花が咲いている。\n\n**路傍（ろぼう）**：书面语\n\n路傍の石に目を留める。"
        : "**reluctant**：不情愿，但可能还是会做\n\nShe was reluctant to leave, but she did.\n\n**unwilling**：不愿意，通常不会做\n\nHe was unwilling to compromise.",
    },
    clozeDraft("aiCollocation", cueOf(name, "collocation"),
      ja ? { before: "道端に", word: "座り込む", after: "" } : { before: "reluctant ", word: "agreement", after: "" },
      ja ? "一屁股坐在路边" : "勉强的同意", ja ? "道端に座り込む" : "reluctant agreement", ""),
    clozeDraft("aiScene", cueOf(name, "scene"),
      ja ? { before: "", word: "道端", after: "で子猫を見つけた。" } : { before: "He was ", word: "reluctant", after: " to ask for help, so he struggled alone." },
      ja ? "道路的旁边" : "不情愿的", ja ? "道端（みちばた）\n\n在路边发现了一只小猫。" : "reluctant\n\n他不愿求助，只好独自硬撑。", ""),
  ];
  return all.filter((d) => kinds.includes(d.kind));
}
