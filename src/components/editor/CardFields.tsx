// 卡片字段编辑器（C-34b：从 ManualCardEditor.tsx **原样搬出**并 export——制卡台与复习页/浏览器
// 卡面（EditableField）共用同一套字段编辑器，契约见 docs/EDIT-CONTRACT.md）：
//  · MdField —— 问答字段（Milkdown 紧凑档）；
//  · ClozeField —— 填空源文本（v49.245 / D418：ClozeSourceEditor 逐字保存源文本，媒体令牌显示为
//    播放按钮 / 图片；挖空工具行对源文本偏移操作，见 src/lib/editor/clozeSource.ts）；
//  · ClozeDraftEditor —— EditableField 的填空接法——内部草稿 state，失焦 / Ctrl+Enter / Esc 提交（onDone）。
// 搬出为纯移动（零行为改动）；GrowField 是 ClozeField 的容器依赖，随之同迁。
import { forwardRef, useEffect, useRef, useState, type ReactNode } from "react";
import { isImeComposing } from "../../lib/ime";
import { parseCloze } from "../../lib/cards";
import { useGrowBox } from "../../lib/autoGrow";
import { clozeSelectionHasMedia, nextClozeOrd, unwrapCloze, wrapCloze } from "../../lib/editor/clozeSource";
import { buildAudioMarkdown, buildNuispeakHref } from "../../lib/media/audioToken";
import { isAudioMedia, isImageMedia, mediaLangTag, saveMediaFile } from "../../lib/media/insert";
import { inAudioPopover } from "../media/AudioChipPopover";
import MarkdownEditor, { type MarkdownEditorApi } from "./MarkdownEditor";
import { ClozeSourceEditor, type ClozeSelection, type ClozeSourceEditorApi } from "./ClozeSourceEditor";
import { useT } from "../../lib/i18n";
import { toast } from "../../lib/toast";

/** §J P0（#4）：制卡表单字段统一 Markdown 紧凑档（无工具条、矮盒 minRows=2）。
    onChange 实时镜像（canSave 门控与挖空预览保持逐键响应）；提交语义不需要（表单保存走「创建卡片」），
    onCommit 置空——失焦提交只做镜像核对，不写库（落库链零新通道）。 */
export const MdField = forwardRef<MarkdownEditorApi, {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  label?: string;
  minRows?: number;
}>(function MdField({ value, onChange, placeholder, label, minRows = 2 }, ref) {
  return (
    <MarkdownEditor
      ref={ref}
      value={value}
      variant="compact"
      toolbar={false}
      minRows={minRows}
      placeholder={placeholder}
      ariaLabel={label}
      onChange={onChange}
      onCommit={() => {}}
    />
  );
});

/** 媒体插入三钮（插入图片 / 插入音频 / 朗读选中）：各题型工具行共用 */
export function MediaButtons({ onImage, onAudio, onPronounce, pronounceDisabled }: { onImage: () => void; onAudio: () => void; onPronounce: () => void; pronounceDisabled?: boolean }) {
  const T = useT();
  // mousedown 阻止默认：点击不夺走编辑器焦点，选区得以保留
  const keep = (e: React.MouseEvent) => e.preventDefault();
  return (
    <>
      <button type="button" className="wb-cloze-btn" onMouseDown={keep} onClick={onImage} title={T("插入图片")}>
        {T("插入图片")}
      </button>
      <button type="button" className="wb-cloze-btn" onMouseDown={keep} onClick={onAudio} title={T("插入音频")}>
        {T("插入音频")}
      </button>
      <button type="button" className="wb-cloze-btn" disabled={pronounceDisabled} onMouseDown={keep} onClick={onPronounce} title={T("朗读选中文字生成发音令牌")}>
        {T("朗读选中")}
      </button>
    </>
  );
}

/** 制卡台输入字段外壳（D123 修订）：默认一行、随内容伸缩（高度过渡由 CSS 的 --dur-panel/--ease 承担）；
    右下角可选「带入…」悬停钮（设计稿绿色小字）：点击把外部文本写入该字段；无外部文本但有 generate
    （v48.101/D146「带入 AI 回答」生成链）时点击触发生成（busy 期间显示「生成中…」并忽略再点）。
    v49.95（D261）：幽灵草稿层与 Alt+Enter 接受退役——输入面不再叠加任何来源文字提示。 */
export function GrowField({
  children,
  pick,
  onFocus
}: {
  children: ReactNode;
  /** 焦点进入本字段（宿主据此决定媒体插到哪个字段） */
  onFocus?: () => void;
  pick?: { label: string; empty: string; get: () => string | null | undefined; apply: (t: string) => void; generate?: () => void; busy?: boolean };
}) {
  const T = useT();
  const [clipRef, innerRef] = useGrowBox<HTMLDivElement, HTMLDivElement>(168);
  const [miss, setMiss] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  return (
    <div className="wb-field" onFocus={onFocus}>
      <div className="wb-field-clip" ref={clipRef}>
        <div className="wb-field-inner" ref={innerRef}>{children}</div>
      </div>
      {pick && (
        <button
          type="button"
          className={`wb-pick reveal-on-hover${miss ? " is-miss" : ""}`}
          // 不抢焦点/选区：mousedown 阻止默认，读选区时阅读区选区仍在
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (pick.busy) return;
            const t = (pick.get() ?? "").trim();
            if (t) {
              pick.apply(t);
              return;
            }
            // v48.101（D146）：无既有文本但有生成链（正面非空）→ 触发生成；否则空态提示
            if (pick.generate) {
              pick.generate();
              return;
            }
            setMiss(true);
            if (timer.current) window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setMiss(false), 1400);
          }}
        >
          {pick.busy ? T("生成中…") : miss ? pick.empty : pick.label}
        </button>
      )}
    </div>
  );
}

/** 填空字段（v49.245 / D418）：源文本编辑面 + 挖空工具行 + 实时「N 张卡 · M 个空」。
    音频令牌 / 本机图片显示为播放按钮 / 图片，其余字符（含 {{cN::…}}）逐字保存。 */
export function ClozeField({ value, onChange, onPick, assetOwnerKey = "workbench-assets", typed }: {
  value: string;
  onChange: (v: string) => void;
  onPick?: { label: string; get: () => string | null | undefined };
  assetOwnerKey?: string;
  /** v49.274 / D447：输入题题面——挖空可选，answer 为题面与工具行之间的答案区 */
  typed?: { label: string; placeholder: string; answer: ReactNode };
}) {
  const T = useT();
  const editorRef = useRef<ClozeSourceEditorApi | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const [hasSel, setHasSel] = useState(false);
  const [inBlank, setInBlank] = useState(false);
  const sync = (s: ClozeSelection) => {
    setHasSel(s.start !== s.end);
    setInBlank(!!unwrapCloze(s.text, s.start, !!typed));
  };
  const wrap = (sameCard: boolean) => {
    const s = editorRef.current?.getSelection();
    if (!s) return;
    // v49.237 / D409 §2.3：选区覆盖音频令牌或图片时拒绝挖空
    if (clozeSelectionHasMedia(s.text, s.start, s.end)) {
      toast(T("媒体不能被挖空"));
      return;
    }
    const r = wrapCloze(s.text, s.start, s.end, nextClozeOrd(s.text, sameCard));
    if (r) editorRef.current?.apply(r.text, r.caret[0], r.caret[1]);
  };
  const remove = () => {
    const s = editorRef.current?.getSelection();
    const r = s && unwrapCloze(s.text, s.start, !!typed);
    if (r) editorRef.current?.apply(r.text, r.caret, r.caret);
  };
  const onPickFiles = async (files: File[], kind: "image" | "audio") => {
    const parts: string[] = [];
    for (const f of files) {
      if (kind === "image" && !isImageMedia(f)) { toast(T("不支持的图片格式")); continue; }
      if (kind === "audio" && !isAudioMedia(f)) { toast(T("不支持的音频格式")); continue; }
      const md = await saveMediaFile(f, assetOwnerKey);
      if (md) parts.push(md);
    }
    if (parts.length) editorRef.current?.insert(parts.join(" "));
  };
  const insertPronounce = () => {
    const s = editorRef.current?.getSelection();
    if (!s) return;
    if (clozeSelectionHasMedia(s.text, s.start, s.end)) { toast(T("请先选中要朗读的文字")); return; }
    const text = s.text.slice(s.start, s.end).trim();
    const href = text ? buildNuispeakHref(mediaLangTag(text), text) : null;
    if (!href) { toast(T("请先选中要朗读的文字")); return; }
    editorRef.current?.insert(buildAudioMarkdown(text, href));
  };
  const ords = parseCloze(value).ords;
  const blanks = (value.match(/\{\{c\d+::/g) ?? []).length;
  // 工具钮 mousedown 阻止默认：点击不夺走编辑器焦点，选区得以保留
  const keep = (e: React.MouseEvent) => e.preventDefault();
  return (
    <>
      <GrowField pick={onPick ? { label: onPick.label, empty: T("没有选区"), get: onPick.get, apply: (t) => onChange(t) } : undefined}>
        <ClozeSourceEditor
          ref={editorRef}
          value={value}
          onChange={onChange}
          onSelection={sync}
          ariaLabel={typed?.label ?? T("挖空文本")}
          placeholder={typed?.placeholder ?? T("输入一段话，选中文字后点「挖空」")}
          assetOwnerKey={assetOwnerKey}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return false; // 输入法组字中不触发快捷键
            // Anki 快捷键：Ctrl+Shift+C 挖空（新题）；Ctrl+Alt+Shift+C 同题挖空
            if (!((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c")) return false;
            wrap(e.altKey);
            return true;
          }}
        />
      </GrowField>
      {typed?.answer}
      <div className="wb-cloze-bar">
        <button type="button" className="wb-cloze-btn" disabled={!hasSel} onMouseDown={keep} onClick={() => wrap(false)} title={T("选中文字后点击：新建一题（c1、c2…，Ctrl+Shift+C）")}>
          {T("挖空")}
        </button>
        <button type="button" className="wb-cloze-btn" disabled={!hasSel || ords.length === 0} onMouseDown={keep} onClick={() => wrap(true)} title={T("与上一个挖空同属一题，复习时一起遮（Ctrl+Alt+Shift+C）")}>
          {T("同题挖空")}
        </button>
        <button type="button" className="wb-cloze-btn" disabled={!inBlank} onMouseDown={keep} onClick={remove} title={T("光标放在某个挖空里，点击还原为普通文字")}>
          {T("取消挖空")}
        </button>
        {/* v49.237 / D409：媒体插入（图片 / 音频文件 / 朗读选中文字） */}
        <MediaButtons onImage={() => imgInputRef.current?.click()} onAudio={() => audioInputRef.current?.click()} onPronounce={insertPronounce} pronounceDisabled={!hasSel} />
        <span className="wb-cloze-stat mono" aria-live="polite">
          {blanks === 0 ? (typed ? null : T("尚无挖空")) : T("{cards} 张卡 · {blanks} 个空", { cards: ords.length, blanks })}
        </span>
      </div>
      <input
        ref={imgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        multiple
        hidden
        data-noedit
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []); // 先拷贝：清空 value 会一并清空 FileList
          e.target.value = "";
          void onPickFiles(files, "image");
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4,.mp3,.wav,.ogg,.m4a"
        hidden
        data-noedit
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []); // 先拷贝：清空 value 会一并清空 FileList
          e.target.value = "";
          void onPickFiles(files, "audio");
        }}
      />
    </>
  );
}

/** C-34b：填空源文本编辑器的草稿包装（EditableField 的 renderEditor 接法）。
    受控 ClozeField + 内部草稿 state——「提交语义」在包装层收口（契约 docs/EDIT-CONTRACT.md）：
    失焦（焦点离开整个字段，含挖空工具行）/ Ctrl+Enter / Esc 都走 onDone(draft)——
    内容未变时由 EditableField 幂等短路；聚焦由 EditableField 统一 rAF 轮询 `.ProseMirror` 承担（D215）。
    IME 组字中的 Esc / Ctrl+Enter 属于输入法，不提交。 */
export function ClozeDraftEditor({ value, onDone }: { value: string; onDone: (next: string | null) => void }) {
  const [draft, setDraft] = useState(value);
  // 提交读 ref：失焦可能先于 setDraft 的重渲染到达，读 state 会丢最后一次输入
  const draftRef = useRef(value);
  return (
    <div
      className="cloze-draft-editor"
      onBlur={(e) => {
        // relatedTarget 在字段内部（Tab 到挖空工具钮）＝焦点没走，不提交
        // D419：移到发音按钮浮层同理
        if (!inAudioPopover(e.relatedTarget) && !e.currentTarget.contains(e.relatedTarget as Node)) onDone(draftRef.current);
      }}
      onKeyDownCapture={(e) => {
        if (isImeComposing(e) || inAudioPopover(e.target)) return;
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          // D215：编辑器消费 Esc/Ctrl+Enter 后阻断冒泡——宿主弹层（useDialogA11y document 级
          // 冒泡监听）不再跟着关掉；与 MarkdownEditor 的 onRootKeyDown 同一口径
          e.preventDefault();
          e.stopPropagation();
          onDone(draftRef.current);
        }
      }}
    >
      <ClozeField value={draft} onChange={(v) => { draftRef.current = v; setDraft(v); }} />
    </div>
  );
}
