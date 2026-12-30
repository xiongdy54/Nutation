import { isImeComposing } from "../../lib/ime";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useT } from "../../lib/i18n";
import { detectLang, LANGS } from "../../lib/tts/accents";
import { ensureClip, playerProgressNow, speak, speakSequence, stop, usePlayerMeta, useTtsPrefs, variantFor } from "../../lib/tts/client";
import AccentSwitch from "./AccentSwitch";
import { IconPlay, IconRegenerate, IconStop } from "../icons";
import { composePointerDown, RegenGlyph, useRegenerate } from "../media/useRegenerate";
import { regenerateAudio } from "../../lib/media/regenerate";
import { copyAudioMarkdown } from "../../lib/media/copyAudio";
import { useGenUIActions } from "./GenUIContext";
import { speechItemAudioMarkdown, type SpeechBlock } from "../../lib/genui/spec";
import { copyBlock } from "../../lib/genui/copyLazy";
import BlockTools from "./BlockTools";
import { isVocabSelection } from "../../lib/dict";
import { mergeAbbreviationSplits } from "../../lib/sentenceBoundary";
import { joinCjkBreaks, stripRuby } from "../../lib/reader/furiganaText";

function segments(text: string, granularity: "sentence" | "word", lang: string): string[] {
  const parts = rawSegments(text, granularity, lang);
  // 系统切句会把 Mr. / Mrs. / J. 的点当句号，按共用规则并回
  return granularity === "sentence" ? mergeAbbreviationSplits(parts) : parts;
}

function rawSegments(text: string, granularity: "sentence" | "word", lang: string): string[] {
  try {
    const Segmenter = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: string }) => { segment: (s: string) => Iterable<{ segment: string }> } }).Segmenter;
    if (Segmenter) return Array.from(new Segmenter(lang, { granularity }).segment(text), (x) => x.segment).filter(Boolean);
  } catch { /* fallback for unsupported locales */ }
  return granularity === "sentence" ? (text.match(/[^.!?。！？\n]+[.!?。！？]*\s*|\n+/g) || [text]) : (text.match(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*|[^\p{L}\p{M}\p{N}]+/gu) || [text]);
}

interface SpeechToken { text: string; word: number; start: number; end: number }
interface SpeechModel { tokens: SpeechToken[]; starts: number[]; total: number }
/** 逐词时间模型：按可读字符数分配权重（短词保底 2，避免单字母词占时过短被跳过） */
function buildSpeechModel(sentence: string, lang: string): SpeechModel {
  const tokens: SpeechToken[] = [];
  const starts: number[] = [];
  let total = 0;
  let at = 0;
  for (const text of segments(sentence, "word", lang)) {
    const start = at;
    at += text.length;
    if (!/[\p{L}\p{N}]/u.test(text)) { tokens.push({ text, word: -1, start, end: at }); continue; }
    const letters = (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
    starts.push(total);
    total += Math.max(2, letters);
    tokens.push({ text, word: starts.length - 1, start, end: at });
  }
  return { tokens, starts, total };
}
function wordIndexAt(progress: number, model: SpeechModel): number {
  if (model.total <= 0) return -1;
  const pos = (progress <= 0 ? 0 : progress >= 1 ? 1 : progress) * model.total;
  for (let i = model.starts.length - 1; i >= 0; i--) if (pos >= model.starts[i]) return i;
  return 0;
}

type Drag = { kind: "word" | "line"; anchor: number; x: number; y: number; moved: boolean };
type Voice = { language: string; accent: string };

// ---- 「重新生成发音」接入：句子播放钮 / 单词 / 拖选浮窗「发音」各自持有手势（右键或长按 → ↻ → 再点重新生成） ----

function StudioLineButton({ sentence, id, active, voice, onPointerDown, onPlay }: {
  sentence: string; id: string; active: boolean; voice: Voice;
  onPointerDown: (e: ReactPointerEvent) => void; onPlay: () => void;
}) {
  const T = useT();
  const regen = useRegenerate(() => regenerateAudio({ id, source: { text: sentence, lang: voice.language, accent: voice.accent, kind: "sentence" } }));
  const tip = T("点击朗读本句，上下拖动选择多句");
  return <button type="button" className={`nui-studio-icon-btn${regen.className}`} {...regen.bind}
    onPointerDown={composePointerDown(onPointerDown, regen.bind.onPointerDown)} onClick={onPlay}
    title={regen.title(tip)} aria-label={regen.label(active ? T("停止") : T("朗读"))}>
    <RegenGlyph base={active ? <IconStop size={16} /> : <IconPlay size={16} />} armed={regen.armed} busy={regen.busy} />
  </button>;
}

function StudioWord({ word, id, index, selected, voice, wordRef, onPointerDown, onTap, onKey }: {
  word: string; id: string; index: number; selected: boolean; voice: Voice;
  wordRef: (el: HTMLSpanElement | null) => void;
  onPointerDown: (e: ReactPointerEvent) => void; onTap: () => void; onKey: (e: ReactKeyboardEvent) => void;
}) {
  const T = useT();
  const regen = useRegenerate(() => regenerateAudio({ id, source: { text: word, lang: voice.language, accent: voice.accent, kind: "word" } }));
  const on = regen.armed || regen.busy;
  return <span data-w={index} ref={wordRef} role="button" tabIndex={0}
    className={`nui-studio-word${selected ? " is-selected" : ""}${regen.className}`}
    title={regen.title(T("点击单词发音，拖动选择词组"))}
    aria-label={on ? regen.label(word) : undefined}
    {...regen.bind}
    onPointerDown={composePointerDown(onPointerDown, regen.bind.onPointerDown)}
    onClick={onTap}
    onKeyDown={onKey}>{word}{on && <span className={`nui-studio-regen-badge${regen.busy ? " is-busy" : ""}`} aria-hidden="true"><IconRegenerate size={16} /></span>}</span>;
}

function StudioPopSpeak({ text, id, playing, voice, kind, onPlay }: {
  text: string; id: string; playing: boolean; voice: Voice; kind: "word" | "passage"; onPlay: () => void;
}) {
  const T = useT();
  const regen = useRegenerate(() => regenerateAudio({ id, source: { text, lang: voice.language, accent: voice.accent, kind } }));
  return <button type="button" className={regen.className.trim() || undefined} {...regen.bind} onClick={onPlay}
    title={regen.title("")} aria-label={regen.label(playing ? T("停止") : T("发音"))}>
    <RegenGlyph base={playing ? <IconStop size={14} /> : <IconPlay size={14} />} armed={regen.armed} busy={regen.busy} size={14} />
    {regen.armed || regen.busy ? T("重新生成") : playing ? T("停止") : T("发音")}
  </button>;
}

export default function SpeechStudio({ text, lang }: { text: string; lang?: string }) {
  const T = useT();
  const actions = useGenUIActions();
  const prefs = useTtsPrefs();
  const player = usePlayerMeta();
  const root = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const uid = useRef(`studio-${Math.random().toString(36).slice(2)}`).current;
  const [language, setLanguage] = useState(lang || detectLang(text));
  const accent = variantFor(language, text, prefs.accents[language]).id;
  const voice = useMemo<Voice>(() => ({ language, accent }), [language, accent]);
  // 排版断行（PDF 行尾、注音残留的汉字间空格）先接回，避免一句话被切成多句（furigana.ts）
  const sentences = useMemo(() => segments(joinCjkBreaks(stripRuby(text)), "sentence", language).map(s => s.trim()).filter(Boolean), [text, language]);
  const models = useMemo(() => sentences.map(s => buildSpeechModel(s, language)), [sentences, language]);
  // 全局词序号：跨句连续，拖选按整词计
  const { base, words } = useMemo(() => {
    const base: number[] = [];
    const words: Array<{ line: number; start: number; end: number }> = [];
    models.forEach((m, line) => { base.push(words.length); for (const t of m.tokens) if (t.word >= 0) words.push({ line, start: t.start, end: t.end }); });
    return { base, words };
  }, [models]);
  const textRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const pillRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const wordRefs = useRef<Array<Array<HTMLSpanElement | null>>>([]);
  const activeLine = sentences.findIndex((_, i) => player.id === `${uid}-s${i}` && player.status !== "idle");
  const [expanded, setExpanded] = useState(false);
  const [sel, setSel] = useState<{ a: number; b: number } | null>(null);
  const [settled, setSettled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const lo = sel ? Math.min(sel.a, sel.b) : -1;
  const hi = sel ? Math.max(sel.a, sel.b) : -2;
  // 朗读/制卡文本取原文切片，保留词间标点，跨句停顿自然
  const selText = useMemo(() => {
    if (!sel || !words[lo] || !words[hi]) return "";
    const parts: string[] = [];
    for (let l = words[lo].line; l <= words[hi].line; l++) {
      const s = sentences[l];
      parts.push(s.slice(l === words[lo].line ? words[lo].start : 0, l === words[hi].line ? words[hi].end : s.length));
    }
    return parts.join(" ").trim();
  }, [sel, lo, hi, words, sentences]);
  const selId = `${uid}-sel`;
  const selPlaying = player.id === selId && player.status !== "idle";
  const tooLong = selText.length > 1200;
  /** v49.241 / D414：仅单词 / 短词组可走「词典四卡」（与阅读器查词选区门控同一判据） */
  const vocabOk = isVocabSelection(selText);
  const playing = player.status !== "idle" && !!player.id?.startsWith(uid);
  const clearSel = () => { setSel(null); setSettled(false); setError(""); };
  useEffect(clearSel, [sentences]);
  const play = (s: string, id: string, kind: "word" | "sentence" | "passage" = "sentence") => {
    if (player.id === id && player.status !== "idle") stop();
    else void speak(s, { lang: language, accent, kind, id });
  };
  const hitAt = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!el || !root.current?.contains(el)) return null;
    const w = el.closest<HTMLElement>("[data-w]");
    const line = el.closest<HTMLElement>("[data-line]");
    return { w: w ? Number(w.dataset.w) : -1, line: line ? Number(line.dataset.line) : -1 };
  };
  const lineRange = (a: number, b: number) => {
    const from = Math.min(a, b), to = Math.max(a, b);
    const first = base[from], last = (base[to + 1] ?? words.length) - 1;
    if (last < first) return null;
    return a <= b ? { a: first, b: last } : { a: last, b: first };
  };
  /** 点一下＝听，拖一下＝选：移动超过 4px 才进入拖选 */
  const begin = (e: ReactPointerEvent, kind: Drag["kind"], anchor: number) => {
    if (e.button !== 0) return;
    suppressClick.current = false;
    drag.current = { kind, anchor, x: e.clientX, y: e.clientY, moved: false };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moved) {
        if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 4) return;
        d.moved = true;
        setSettled(false);
        setError("");
        setSel(d.kind === "word" ? { a: d.anchor, b: d.anchor } : lineRange(d.anchor, d.anchor));
      }
      const hit = hitAt(ev.clientX, ev.clientY);
      if (!hit) return;
      if (d.kind === "word" && hit.w >= 0) setSel(s => s && s.b === hit.w ? s : { a: d.anchor, b: hit.w });
      else if (d.kind === "line" && hit.line >= 0) { const r = lineRange(d.anchor, hit.line); if (r) setSel(r); }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      if (drag.current?.moved) { suppressClick.current = true; setSettled(true); }
      drag.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const tap = (fn: () => void) => { if (suppressClick.current) { suppressClick.current = false; return; } clearSel(); fn(); };
  // 选区外按下或 Esc 取消选区
  useEffect(() => {
    if (!sel) return;
    const down = (e: PointerEvent) => { if (!drag.current && !popRef.current?.contains(e.target as Node)) clearSel(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") clearSel(); };
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointerdown", down); window.removeEventListener("keydown", key); };
  }, [sel]);
  // 浮窗定位：选区首词上方，放不下则置于末词下方；水平夹在组件内
  useLayoutEffect(() => {
    const pop = popRef.current, box = root.current;
    if (!pop || !box || !settled || !sel) return;
    const first = box.querySelector(`[data-w="${lo}"]`), last = box.querySelector(`[data-w="${hi}"]`);
    if (!first || !last) return;
    const r = box.getBoundingClientRect(), f = first.getBoundingClientRect(), l = last.getBoundingClientRect();
    const gap = 6;
    let top = f.top - r.top - pop.offsetHeight - gap;
    if (top < 0) top = l.bottom - r.top + gap;
    pop.style.top = `${top}px`;
    pop.style.left = `${Math.max(0, Math.min(f.left - r.left, r.width - pop.offsetWidth))}px`;
  }, [settled, sel, lo, hi, expanded]);
  const save = async (mode: "ai" | "manual") => {
    if (!selText || busy) return;
    if (tooLong) { setError(T("组合内容过长，请控制在 1200 字符以内")); return; }
    setError("");
    // v49.242 / D415：先响应制卡（立即打开面板 / 开始 AI 制卡），发音在后台合成并保存，就绪后再补进卡片
    const text0 = selText, lang0 = language, accent0 = accent;
    const audio = (async () => {
      const clip = await ensureClip(text0, { lang: lang0, accent: accent0, kind: "passage" });
      if (!clip.ok) throw new Error(T("保存发音需要可用的云端语音服务"));
      const src = await actions.saveSpeech?.(clip.src);
      if (!src) throw new Error(T("音频保存失败"));
      // v49.238 / D411：制卡写入内联音频令牌（不写源码围栏），编辑态与读态均直接渲染为播放按钮
      const md = speechItemAudioMarkdown({ text: text0, lang: lang0, accent: accent0, src });
      if (!md) throw new Error(T("音频保存失败"));
      return md;
    })();
    if (mode === "ai") {
      // 音频失败时 AI 制卡照常完成，只是不带原声（朗读台可能已随解释面板收起，无处显示错误）
      actions.makeCardsWithSpeech?.(text0, audio.catch(() => null));
      return;
    }
    setBusy(true);
    try { await actions.insertSpeechToCard?.(audio); }
    catch (e) { setError(e instanceof Error ? e.message : T("音频保存失败")); }
    finally { setBusy(false); }
  };
  // v49.241 / D414：词典卡片——本地模板机械生成候选卡（不经 AI；D427 起由 4 种增至 7 种）；失败就地显示在朗读台提示行
  const makeVocab = async () => {
    if (!selText || busy || !vocabOk || !actions.makeVocabCards) return;
    setBusy(true);
    setError("");
    try {
      await actions.makeVocabCards(selText, { contextText: text, language });
    } catch (e) {
      setError(T("生成失败：{msg}", { msg: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };
  /** v49.293 / D466：选中了一段就用这一段，否则用全文各句 */
  const speech = (): SpeechBlock => ({ type: "speech", items: (selText ? [selText] : sentences).map((s) => ({ text: s, lang: language, accent })) });
  const make = () => {
    const line = sel && words[lo] && words[lo].line === words[hi]?.line ? sentences[words[lo].line] : null;
    actions.openCards?.(speech(), line && line !== selText ? { sentence: line, text: selText } : undefined);
  };
  // v49.246 / D419：复制发音按钮。合成参数与浮窗「发音」一致，复制到的就是刚听到的那段
  const copyChip = async () => {
    if (!selText || busy || tooLong) return;
    const item = { text: selText, lang: language, accent };
    setBusy(true);
    setError("");
    try {
      const clip = await ensureClip(item.text, { lang: item.lang, accent: item.accent, kind: lo === hi ? "word" : "passage" }).catch(() => null);
      const src = clip?.ok ? await actions.saveSpeech?.(clip.src).catch(() => null) : null;
      // 无云端语音：短文本改用虚拟令牌（保存时再固化，离线由系统语音朗读）；超出其 200 字上限则如实报错
      const md = src || Array.from(item.text).length <= 200 ? speechItemAudioMarkdown(src ? { ...item, src } : item) : null;
      if (!md) { setError(T("保存发音需要可用的云端语音服务")); return; }
      await copyAudioMarkdown(md);
    } finally {
      setBusy(false);
    }
  };
  // 逐词高亮：rAF 直读播放进度并只写合成器属性（不触发 React 重渲染），滑块位置由 CSS 过渡缓动跟随
  useEffect(() => {
    if (activeLine < 0) return;
    const textEl = textRefs.current[activeLine];
    const pill = pillRefs.current[activeLine];
    const model = models[activeLine];
    const wordEls = wordRefs.current[activeLine];
    if (!textEl || !pill || !model || !wordEls) return;
    let raf = 0;
    let shown = -1;
    let alive = true;
    const place = (idx: number, instant: boolean) => {
      const el = wordEls[idx];
      if (!el) return;
      const box = textEl.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      if (instant) pill.style.transition = "none";
      pill.style.width = `${rect.width}px`;
      pill.style.height = `${rect.height}px`;
      pill.style.transform = `translate3d(${rect.left - box.left}px, ${rect.top - box.top}px, 0)`;
      if (instant) {
        void pill.offsetWidth; // 先提交无过渡的首帧位置，再恢复 CSS 过渡
        pill.style.transition = "";
      }
    };
    const tick = () => {
      if (!alive) return;
      const target = wordIndexAt(playerProgressNow(), model);
      if (target >= 0) {
        if (shown < 0) {
          shown = target;
          place(shown, true);
          pill.classList.add("is-placed");
        } else if (target > shown) {
          // 进度跨过多个词时逐帧补位（每帧最多进一个词，保证短词可见；大幅跳变直接对齐）
          const next = target - shown > 3 ? target : shown + 1;
          shown = next;
          place(next, false);
        } else if (target < shown) {
          shown = target;
          place(target, false);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => { if (shown >= 0) place(shown, true); }) : null;
    ro?.observe(textEl);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro?.disconnect();
      pill.classList.remove("is-placed");
    };
  }, [activeLine, models, expanded]);
  return <div className="nui-studio" data-speech-studio ref={root}>
    <div className="nui-studio-head"><strong>{T("朗读")}</strong><select aria-label={T("朗读语言")} value={language} onChange={e => { stop(); clearSel(); setLanguage(e.target.value); }}><option value={language}>{T(LANGS.find(l => l.lang === language)?.name || language)}</option>{LANGS.filter(l => l.lang !== language).map(l => <option key={l.lang} value={l.lang}>{T(l.name)}</option>)}</select><AccentSwitch lang={language} value={accent} />
      <button type="button" className="nui-studio-icon-btn" title={playing ? T("停止") : T("逐句播放")} aria-label={playing ? T("停止") : T("逐句播放")} onClick={() => playing ? stop() : void speakSequence(sentences.map((s, i) => ({ text: s, lang: language, accent, id: `${uid}-s${i}` })))}>{playing ? <IconStop size={16} /> : <IconPlay size={16} />}</button>
      <span onPointerDown={(e) => e.stopPropagation() /* 保留选区 */}><BlockTools onCopy={() => copyBlock(speech())} onMake={actions.openCards && make} /></span>
    </div>
    <div className={`nui-studio-lines${sel ? " has-selection" : ""}`}>{sentences.slice(0, expanded ? undefined : 6).map((sentence, i) => {
      const id = `${uid}-s${i}`;
      const active = player.id === id && player.status !== "idle";
      const model = models[i];
      let before = 0;
      return <div className={`nui-studio-line${active ? " is-active" : ""}`} key={id} data-line={i}>
        <StudioLineButton sentence={sentence} id={id} active={active} voice={voice} onPointerDown={e => begin(e, "line", i)} onPlay={() => tap(() => play(sentence, id))} />
        <span ref={el => { textRefs.current[i] = el; }}>
          <span ref={el => { pillRefs.current[i] = el; }} className="nui-studio-word-pill" aria-hidden />
          {model.tokens.map((token, j) => {
            if (token.word < 0) {
              const pos = base[i] + before - 0.5;
              return <span key={j} className={pos >= lo && pos <= hi ? "is-selected" : undefined}>{token.text}</span>;
            }
            before++;
            const g = base[i] + token.word;
            const word = token.text;
            const wid = `${uid}-w${i}-${j}`;
            const say = () => play(word, wid, "word");
            return <StudioWord key={j} word={word} id={wid} index={g} selected={g >= lo && g <= hi} voice={voice}
              wordRef={el => { const list = (wordRefs.current[i] ||= []); list[token.word] = el; }}
              onPointerDown={e => begin(e, "word", g)}
              onTap={() => tap(say)}
              onKey={e => { if (isImeComposing(e)) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); clearSel(); say(); } }} />;
          })}
        </span>
      </div>;
    })}</div>
    {sentences.length > 6 && <button type="button" onClick={() => { clearSel(); setExpanded(!expanded); }}>{expanded ? T("收起") : T("展开全部")}</button>}
    {sel && settled && selText && <div ref={popRef} className="nui-studio-pop" role="toolbar" aria-label={T("朗读")}>
      <StudioPopSpeak text={selText} id={selId} playing={selPlaying} voice={voice} kind={lo === hi ? "word" : "passage"} onPlay={() => play(selText, selId, lo === hi ? "word" : "passage")} />
      <button type="button" disabled={busy || tooLong} title={tooLong ? T("组合内容过长，请控制在 1200 字符以内") : T("复制发音按钮，可粘贴到卡片、批注或摘录")} onClick={() => void copyChip()}>{T("复制")}</button>
      {actions.makeVocabCards && <button type="button" data-open-cards disabled={busy || !vocabOk} title={!vocabOk ? T("仅支持单个单词或短语（最多 3 个词、30 字以内）") : undefined} onClick={() => void makeVocab()}>{T("词典卡片")}</button>}
      {actions.makeCardsWithSpeech && <button type="button" disabled={busy || tooLong} title={tooLong ? T("组合内容过长，请控制在 1200 字符以内") : undefined} onClick={() => void save("ai")}>{T("AI 制卡")}</button>}
      {actions.insertSpeechToCard && <button type="button" disabled={busy || tooLong} title={tooLong ? T("组合内容过长，请控制在 1200 字符以内") : undefined} onClick={() => void save("manual")}>{T("手动制卡")}</button>}
    </div>}
    {player.id?.startsWith(uid) && player.notice && <div className="nui-studio-notice">{T(player.notice)}</div>}
    {error && <div role="alert" className="nui-studio-notice">{error}</div>}
  </div>;
}
