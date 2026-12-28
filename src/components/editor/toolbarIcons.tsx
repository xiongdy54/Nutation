// 工具条图标集（D97 起；v49.289 / D462 重绘）：16×16 画布、内容落在 2–14、线宽统一 1.5、无填充。
// 功能名称由按钮的 title / aria-label 承担，图标只承载形状。
const make = (d: string, dots?: Array<[number, number]>) => () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={d} />
    {dots?.map(([cx, cy]) => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1" fill="currentColor" stroke="none" />)}
  </svg>
);

/** 发音：喇叭 + 声波 */
export const IconSpeak = make("M7.5 3 4.5 5.5H2v5h2.5L7.5 13zM10.3 6a3 3 0 0 1 0 4M12.3 4a5.8 5.8 0 0 1 0 8");
/** 插入音频文件：波形（与发音的喇叭区分） */
export const IconAudio = make("M2.5 7v2M5.25 4.5v7M8 2.5v11M10.75 5v6M13.5 7v2");
export const IconImage = make("M2 3h12v10H2zM2.4 12.2 6 8.6l2.4 2.4 1.9-1.9 3.3 3.3", [[10.8, 5.8]]);

export const IconBold = make("M4.5 3h4.2a2.4 2.4 0 0 1 0 4.8H4.5zM4.5 7.8h5a2.6 2.6 0 0 1 0 5.2h-5z");
export const IconItalic = make("M7 3h5M4 13h5M9.7 3 6.3 13");
export const IconStrike = make("M2.5 8h11M11.2 4.8C10.8 3.6 9.6 3 8 3 6.200 3 5 3.900 5 5.200c0 .5.2 1 .5 1.300M4.700 10.900C5 12.200 6.300 13 8 13c1.900 0 3.200-.9 3.200-2.400 0-.2 0-.4-.1-.6");
/** 标注：荧光笔 + 底线 */
export const IconMark = make("m9.800 2.500 3.200 3.200-5 5H4.800V7.500zM2.500 13.500h11");
export const IconCodeInline = make("M5 4.500 1.800 8 5 11.500M11 4.500 14.200 8 11 11.500");
export const IconLink = make("M6.700 9.300a2.700 2.700 0 0 0 3.800 0l2.200-2.200a2.700 2.700 0 0 0-3.800-3.800l-.9.900M9.300 6.700a2.700 2.700 0 0 0-3.800 0L3.300 8.900a2.700 2.700 0 0 0 3.800 3.800l.9-.9");
/** 行内公式：fx */
export const IconInlineMath = make("M8 3.200C6.300 2.600 5.600 3.500 5.400 5l-.9 6c-.2 1.500-1 2.300-2.500 1.800M3.200 6.800h4.300M9.200 7.500l4.300 5M13.500 7.500l-4.300 5");
export const IconMathBlock = make("M12.500 4.800V3h-9l5 5-5 5h9v-1.800");

export const IconHeading = make("M4 3v10M12 3v10M4 8h8");
export const IconUl = make("M6.500 4H14M6.500 8H14M6.500 12H14", [[3, 4], [3, 8], [3, 12]]);
export const IconOl = make("M7 4h7M7 8h7M7 12h7M2.500 3.300 3.700 2.500V6.200M2.300 10.300c.3-.6 1.900-.7 1.900.3 0 .8-1.900 1.500-1.900 2.700h2");
export const IconTask = make("M2.500 2.500h11v11h-11zM5.200 8.200l2 2 3.600-4.200");
export const IconQuote = make("M3 3v10M6.500 4.500H14M6.500 8H14M6.500 11.500h4.500");
export const IconTable = make("M2 3h12v10H2zM2 6.300h12M2 9.700h12M8 6.300V13");
export const IconCodeBlock = make("M2 2.500h12v11H2zM6.200 6 4.400 8l1.800 2M9.800 6l1.800 2-1.800 2");
/** 图表：流程图 */
export const IconMermaid = make("M2 2.500h5v3.500H2zM9 10h5v3.500H9zM4.500 6v5.800H9");
export const IconDetails = make("m2.500 3 2.500 2-2.500 2M7.500 5H14M7.500 9H14M7.500 12.500H14");
export const IconHr = make("M2 8h12M4.500 4h7M4.500 12h7");

export const IconUndo = make("M5.500 3 2.500 6l3 3M2.500 6h7a3.700 3.700 0 0 1 0 7.400H6");
export const IconRedo = make("m10.500 3 3 3-3 3M13.500 6h-7a3.700 3.700 0 0 0 0 7.400H10");

/** 挖空：方括号里的空位 */
export const IconCloze = make("M4.500 3H2v10h2.500M11.500 3H14v10h-2.500", [[5.300, 8], [8, 8], [10.700, 8]]);
/** 同题挖空：同一组括号里的两处空 */
export const IconClozeSame = make("M4.500 3H2v10h2.500M11.500 3H14v10h-2.500M5.500 6h5M5.500 10h5");
/** 取消挖空：括号划去 */
export const IconUncloze = make("M4.500 3H2v10h2.500M11.500 3H14v10h-2.500M6 6l4 4M10 6l-4 4");
