// D299：组件动作与展示面上下文。
// - 动作（makeCards / insertToCard）由宿主 SelectionPanels 提供（同一时刻可能挂多个宿主：阅读器 / 摘录复习 / 制卡台，
//   context 天然就近绑定，不用 EventBus）。
// - 展示面（surface）：只有 AI 面板里的回答是 "panel"（完整工具条）；其余一切展示面（卡面、复习、卡片浏览、日记、
//   制卡面板预览）缺省为紧凑渲染——只出视图、不出工具条（任务卡 T-G4）。
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { groundingText, type ImageBlock, type ImageGrounding, type ParseBlock, type ParseItem, type UIBlock } from "../../lib/genui/spec";
import type { ImageResolveResult } from "../../lib/genui/imageAPI";
import type { ParseDetail } from "../../lib/genui/parseDetail";
import type { PickRequest, PickResult } from "../../lib/genui/parsePick";
import type { CardImageAttachment } from "../../lib/cards";
import type { OcclusionViewerHandoff } from "../../lib/occlusion";

export interface GenUIActions extends ImageGrounding {
  /** v49.293 / D466：打开组件制卡浮窗（block 已带固化内容） */
  openCards?: (block: UIBlock, cloze?: { sentence: string; text: string }) => void;
  /** 组件身份；写在解释栏的组件上，供制卡浮窗与它联动 */
  deckKey?: (block: UIBlock) => string;
  /** 以组件内容为材料走 AI 制卡（产出可勾选确认的制卡建议） */
  makeCards?: (markdown: string) => void;
  saveSpeech?: (src: string) => Promise<string | null>;
  /** v49.242 / D415：立即打开手动制卡面板；音频令牌在后台合成完成后再追加（合成失败时 reject） */
  insertSpeechToCard?: (markdown: Promise<string>) => Promise<void>;
  /** v49.242 / D415：立即开始 AI 制卡；音频与 AI 生成并行，就绪后作为背面附件（失败则不带音频） */
  makeCardsWithSpeech?: (text: string, markdown: Promise<string | null>) => void;
  /** v49.241 / D414：朗读台选区「词典四卡」——本地词典模板生成 4 张候选卡（不经 AI） */
  makeVocabCards?: (text: string, opts?: { contextText?: string; language?: string }) => Promise<void>;
  /** v49.250 / D423：语句拆解——所选条目按固定卡型本地生成候选卡（不经 AI） */
  makeParseCards?: (block: ParseBlock, items: ParseItem[]) => Promise<void>;
  /** 语句拆解「细讲」：按需请求 AI；没有可靠内容时 reject */
  explainPart?: (block: ParseBlock, item: ParseItem) => Promise<ParseDetail>;
  /** v49.282 / D455：点选原句补充讲解；onStop 交出停止函数 */
  explainPick?: (req: PickRequest, onStop: (stop: () => void) => void) => Promise<PickResult>;
  /** 由细讲本地生成辨析卡候选（一张只考一个差别） */
  makeContrastCards?: (block: ParseBlock, item: ParseItem, detail: ParseDetail) => Promise<void>;
  /** 把片段引用到追问输入框 */
  askAbout?: (text: string) => void;
  insertImageToCard?: (block: ImageBlock, resolved: ImageResolveResult) => Promise<void>;
  /** 以配图直接进入图片挖空编辑器，后续建卡由图片挖空链路接管 */
  occludeImage?: (block: ImageBlock, resolved: ImageResolveResult, viewer?: OcclusionViewerHandoff) => Promise<void>;
  makeCardsWithImage?: (input: { text: string; block: ImageBlock; resolved: ImageResolveResult; placement: CardImageAttachment["placement"] }) => Promise<void>;
  /** "panel"＝AI 面板（完整工具条）；缺省＝紧凑（卡面等） */
  surface?: "panel";
  /** D300：落地校验的出处文本（选区 / 追问 / 回答正文，已剥组件代码块）。提供时术语组件只展示出现在其中的词条 */
  ground?: string;
  /** D424：本回答里已显示的配图（名牌肖像据此去重） */
  images?: AnswerImages;
  /** D424：简明解读只显示核对过的本名 */
  checkedOnly?: boolean;
}

/** 一条回答内正在显示的配图地址（nuiimg 地址含文件哈希，相同即同一张图） */
export interface AnswerImages {
  add: (src: string) => () => void;
  has: (src: string) => boolean;
  subscribe: (cb: () => void) => () => void;
}
function createAnswerImages(): AnswerImages {
  const count = new Map<string, number>();
  const listeners = new Set<() => void>();
  const change = (src: string, by: number) => {
    count.set(src, (count.get(src) ?? 0) + by);
    listeners.forEach((f) => f());
  };
  return {
    add: (src) => { change(src, 1); return () => change(src, -1); },
    has: (src) => (count.get(src) ?? 0) > 0,
    subscribe: (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }
  };
}

export const GenUIActionsContext = createContext<GenUIActions>({});
export const useGenUIActions = () => useContext(GenUIActionsContext);

/** AI 面板内的回答区包这一层：继承宿主动作，并声明为完整工具条展示面 */
export function GenUIPanelSurface({ children, ground, groundSource, checkedOnly }: ImageGrounding & { children: ReactNode; checkedOnly?: boolean; ground: (string | null | undefined)[] }) {
  const parent = useGenUIActions();
  const key = ground.map((p) => p ?? "").join("\u0000");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- key 即 ground 的内容指纹
  const text = useMemo(() => groundingText(...ground), [key]);
  const source = useMemo(() => groundingText(groundSource), [groundSource]);
  const [images] = useState(createAnswerImages);
  return <GenUIActionsContext.Provider value={{ ...parent, surface: "panel", ground: text, groundSource: source, images, checkedOnly }}>{children}</GenUIActionsContext.Provider>;
}
