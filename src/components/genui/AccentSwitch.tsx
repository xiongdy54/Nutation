// D392：口音切换 + 语速（发音组件 / 朗读台右上角）。切换即记为该语言的默认口音（设置里也可改）
import { useT } from "../../lib/i18n";
import { baseLangOf, langSpeech } from "../../lib/tts/accents";
import { setAccentPref, setTtsRate, useTtsPrefs } from "../../lib/tts/client";

const RATES = [1, 0.8, 0.6];

export default function AccentSwitch({ lang, value, onChange, showRate = true }: { lang: string; value: string; onChange?: (id: string) => void; showRate?: boolean }) {
  const T = useT();
  const prefs = useTtsPrefs();
  const ls = langSpeech(baseLangOf(lang));
  const variants = ls?.variants ?? [];
  return (
    <span className="nui-accent" role="group" aria-label={T("口音")}>
      {variants.length > 1 && (
        <select
          aria-label={T("口音")}
          value={value}
          onChange={(e) => {
            setAccentPref(ls!.lang, e.target.value);
            onChange?.(e.target.value);
          }}
        >
          {variants.map((v) => (
            <option key={v.id} value={v.id} title={T(v.label)}>
              {v.short}
            </option>
          ))}
        </select>
      )}
      {showRate && (
        <button
          type="button"
          className="nui-accent-btn"
          title={T("语速")}
          onClick={() => setTtsRate(RATES[(RATES.indexOf(prefs.rate) + 1) % RATES.length])}
        >
          {prefs.rate === 1 ? "1×" : `${prefs.rate}×`}
        </button>
      )}
    </span>
  );
}
