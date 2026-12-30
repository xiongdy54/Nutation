// v49.291 / D464：查资料的结果。每个说法后的编号对应下面的来源，点编号或标题打开网页。
import { useT } from "../../lib/i18n";
import type { ResearchBlock } from "../../lib/genui/spec";
import { useGenUIActions } from "./GenUIContext";

export default function ResearchView({ block }: { block: ResearchBlock }) {
  const T = useT();
  const { surface } = useGenUIActions();
  const open = (url: string) => void window.windowAPI?.openExternal(url);
  return (
    <div>
      <p className="nui-res-answer">
        {block.answer.split(/\[(\d+)\]/).map((part, i) => {
          if (i % 2 === 0) return part;
          const source = block.sources[Number(part) - 1];
          if (!source) return null;
          return surface === "panel"
            ? <button key={i} type="button" className="nui-res-ref" title={source.title} aria-label={T("来源 {n}", { n: part })} onClick={() => open(source.url)}>{part}</button>
            : <sup key={i}>{part}</sup>;
        })}
      </p>
      <ol className="nui-res-src" aria-label={T("来源")}>
        {block.sources.map((s, i) => (
          <li key={s.url}>
            <span className="mono">{i + 1}</span>
            {surface === "panel" ? <a href={s.url} onClick={(e) => { e.preventDefault(); open(s.url); }}>{s.title}</a> : <span>{s.title}</span>}
            {s.date && <span>{s.date}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
