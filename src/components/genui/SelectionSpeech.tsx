// v49.250 / D423：回答区选区浮条里的「发音 + 读音」行（设计决策 13）。选中的是外语才出现。
// 发音立即可用；读音先查本地词典，查不到时点「查读音」才请求 AI。
import { useEffect, useMemo, useState } from "react";
import { useT } from "../../lib/i18n";
import { ttsLangTag } from "../../lib/dictClient";
import { extractSentence } from "../../lib/dict";
import { learnerSettings } from "../../lib/learner";
import { buildNuispeakHref } from "../../lib/media/audioToken";
import { askReading, cachedAiReading, dictReading, needsReading, selectionSpeech, usefulReading, type Reading } from "../../lib/genui/readings";
import AudioChip from "../media/AudioChip";
import "./genui.css";

/** 选区起点所在元素的语言（只认回答区内部的标注）与是否位于「」『』内 */
function originOf(range: Range): { attr: string | null; quoted: boolean } {
  const start = range.startContainer;
  const el = start instanceof Element ? start : start.parentElement;
  const tagged = el?.closest("[lang]");
  const body = el?.closest('[data-testid="wb-explain-body"]');
  const attr = tagged && body?.contains(tagged) && tagged.contains(range.endContainer) ? tagged.getAttribute("lang") : null;
  const before = start.nodeType === 3 ? (start.textContent ?? "").slice(0, range.startOffset) : "";
  const after = range.endContainer.nodeType === 3 ? (range.endContainer.textContent ?? "").slice(range.endOffset) : "";
  const quoted = /[「『][^」』]*$/.test(before) && /^[^「『]*[」』]/.test(after);
  return { attr, quoted };
}

export default function SelectionSpeech({ range, text, source }: { range: Range; text: string; source?: string | null }) {
  const T = useT();
  const [natives, setNatives] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    learnerSettings.read().then(
      (s) => { if (alive) setNatives(s.effectiveNativeLangs.length ? s.effectiveNativeLangs : ["zh"]); },
      () => { if (alive) setNatives(["zh"]); }
    );
    return () => { alive = false; };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- range 随 text 一起更新
  const speech = useMemo(() => (natives ? selectionSpeech(text, { ...originOf(range), source }, natives) : null), [natives, text, source]);
  if (!speech) return null;
  return <SpeechRow key={`${speech.lang}|${speech.text}`} text={speech.text} lang={speech.lang} sentence={extractSentence(source ?? "", speech.text)} T={T} />;
}

function SpeechRow({ text, lang, sentence, T }: { text: string; lang: string; sentence: string; T: ReturnType<typeof useT> }) {
  const href = buildNuispeakHref(ttsLangTag(lang), text);
  const wants = needsReading(text, lang);
  const [found, setFound] = useState<Reading | null>(null);
  const [state, setState] = useState<"looking" | "idle" | "asking" | "failed">(wants ? "looking" : "idle");
  useEffect(() => {
    if (!wants) return;
    let alive = true;
    void dictReading(text, lang, sentence).then((r) => {
      if (!alive) return;
      const cached = r ? null : cachedAiReading(text, lang, sentence);
      setFound(r ?? (cached ? { reading: cached, from: "ai" } : null));
      setState("idle");
    });
    return () => { alive = false; };
  }, [text, lang, sentence, wants]);
  const ask = async () => {
    setState("asking");
    const r = await askReading(text, lang, sentence).catch(() => null);
    if (r) setFound({ reading: r, from: "ai" });
    setState(r ? "idle" : "failed");
  };
  const reading = found && (found.lemma ? found.reading : usefulReading(text, found.reading));
  return (
    // 点本行不夺走正文选区（与浮条其余按钮同一手法）
    <div className="sel-speech" data-selection-speech onMouseDown={(e) => e.preventDefault()}>
      {href && <AudioChip href={href} sourceLabel={text} />}
      {reading ? (
        <span className="sel-speech-reading" lang={lang} title={found.from === "ai" ? T("读音未经词典核对") : undefined}>
          {found.lemma && <span className="sel-speech-lemma">{found.lemma}</span>}
          {reading}
        </span>
      ) : wants && !found && state !== "looking" ? (
        <button type="button" className="sel-btn" disabled={state === "asking"} onClick={() => void ask()}>
          {state === "asking" ? T("查询中…") : state === "failed" ? T("没有查到，重试") : T("查读音")}
        </button>
      ) : (
        <span className="sel-speech-reading" lang={lang}>{Array.from(text).length > 16 ? T("朗读所选") : text}</span>
      )}
    </div>
  );
}
