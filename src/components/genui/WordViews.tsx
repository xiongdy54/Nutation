// v49.279 / D452：词条、搭配与辨析、原文注释、论证结构。按需加载，不进首屏。
import { useEffect, useMemo, useState } from "react";
import { useT } from "../../lib/i18n";
import { dictReading } from "../../lib/genui/readings";
import { locatePart, wordSpeech, type ArgumentBlock, type ClassicalBlock, type LexemeBlock, type UsageBlock } from "../../lib/genui/spec";
import AudioChip from "../media/AudioChip";

function LexemeView({ block }: { block: LexemeBlock }) {
  const T = useT();
  const { lang, href } = wordSpeech(block);
  const head = block.form ?? block.word;
  // 读音以本地词典为准；多音字词典只给一个音，单字仍用 AI 按语境定的音
  const [dict, setDict] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setDict(null);
    if ([...head].length > 1) void dictReading(head, lang).then((r) => { if (alive && r && !r.lemma) setDict(r.reading); });
    return () => { alive = false; };
  }, [head, lang]);
  const reading = dict ?? block.reading;
  return (
    <div className="nui-lex">
      {(!block.bare || block.pos) && <div className="nui-lex-head">
        {!block.bare && <span className="nui-lex-word">{head}</span>}
        {!block.bare && href && <AudioChip href={href} sourceLabel={head} />}
        {!block.bare && reading && <span className="nui-lex-meta">{reading}</span>}
        {block.pos && <span className="nui-lex-meta">{block.pos}</span>}
      </div>}
      {block.form && <div className="nui-note">{T("文中写作 {word}", { word: block.word })}</div>}
      <ol className="nui-lex-senses">
        {block.senses.map((s, i) => (
          <li key={i} className={s.here ? "is-here" : undefined}>
            <span className="nui-lex-no mono">{i + 1}</span>
            <span>
              {s.pos && s.pos !== block.pos && <span className="nui-lex-meta">{s.pos} </span>}
              {s.def}
              {s.here && <span className="nui-lex-here">{T("文中用义")}</span>}
            </span>
          </li>
        ))}
      </ol>
      {block.parts && (
        <dl className="nui-kv">
          <dt>{T("构成")}</dt>
          <dd>{block.parts.map((p, i) => <span key={i} className="nui-lex-part"><b>{p.text}</b> {p.meaning}</span>)}</dd>
        </dl>
      )}
    </div>
  );
}

function UsageView({ block }: { block: UsageBlock }) {
  const T = useT();
  return (
    <div className="nui-rows">
      {block.collocations.length > 0 && (
        <section>
          <h5>{T("搭配")}</h5>
          <ul>
            {block.collocations.map((c, i) => (
              <li key={i}>
                <b>{c.text}</b>{c.meaning && <span className="nui-rows-sub"> {c.meaning}</span>}
                {c.example && <div className="nui-rows-sub">{c.example}</div>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {block.similar.length > 0 && (
        <section>
          <h5>{T("辨析")}</h5>
          <ul>{block.similar.map((s, i) => <li key={i}><b>{s.word}</b><div className="nui-rows-sub">{s.diff}</div></li>)}</ul>
        </section>
      )}
      {block.warn && <p className="nui-ana-limit"><span className="nui-chip nui-chip-warn">{T("注意")}</span>{block.warn}</p>}
    </div>
  );
}

function ClassicalView({ block }: { block: ClassicalBlock }) {
  const T = useT();
  // 有注释的字词在原文里加点线；重叠时只取先出现的
  const segments = useMemo(() => {
    const marks = block.notes.flatMap((n) => (locatePart(block.sentence, n.text) ?? []).map((r) => ({ ...r, note: n }))).sort((a, b) => a.start - b.start);
    const out: { text: string; note?: ClassicalBlock["notes"][number] }[] = [];
    let at = 0;
    for (const m of marks) {
      if (m.start < at) continue;
      if (m.start > at) out.push({ text: block.sentence.slice(at, m.start) });
      out.push({ text: block.sentence.slice(m.start, m.end), note: m.note });
      at = m.end;
    }
    if (at < block.sentence.length) out.push({ text: block.sentence.slice(at) });
    return out;
  }, [block]);
  return (
    <div>
      <p className="nui-cl-text">{segments.map((s, i) => (s.note ? <span key={i} className="nui-cl-mark" title={s.note.meaning}>{s.text}</span> : s.text))}</p>
      {block.translation && <p className="nui-cl-trans">{block.translation}</p>}
      {block.notes.length > 0 && (
        <dl className="nui-kv nui-cl-notes" aria-label={T("注释")}>
          {block.notes.map((n, i) => (
            <div key={i}>
              <dt>{n.text}{n.reading && <span className="nui-lex-meta"> {n.reading}</span>}</dt>
              <dd>{n.meaning}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function ArgumentView({ block }: { block: ArgumentBlock }) {
  const T = useT();
  return (
    <div className="nui-rows">
      <section><h5>{T("主张")}</h5><p className="nui-arg-claim">{block.claim}</p></section>
      {block.against && <section><h5>{T("反对的观点")}</h5><p>{block.against}</p></section>}
      <section>
        <h5>{T("理由")}</h5>
        <ol className="nui-lex-senses">
          {block.reasons.map((r, i) => (
            <li key={i}><span className="nui-lex-no mono">{i + 1}</span><span>{r.text}{r.evidence && <span className="nui-rows-sub nui-arg-ev">{r.evidence}</span>}</span></li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export default function WordView({ block }: { block: LexemeBlock | UsageBlock | ClassicalBlock | ArgumentBlock }) {
  switch (block.type) {
    case "lexeme": return <LexemeView block={block} />;
    case "usage": return <UsageView block={block} />;
    case "classical": return <ClassicalView block={block} />;
    case "argument": return <ArgumentView block={block} />;
  }
}
