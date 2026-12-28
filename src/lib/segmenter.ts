// Intl.Segmenter 的类型不在 ES2020 lib 里；Electron 与 Node 都自带实现。
interface Segment { segment: string; index: number; isWordLike?: boolean }
type Segments = Iterable<Segment> & { containing(index: number): Segment | undefined };
type SegmenterCtor = new (lang: string | undefined, opts: { granularity: "word" | "sentence" }) => { segment(text: string): Segments };

export function segments(text: string, granularity: "word" | "sentence", lang?: string): Segments {
  return new (Intl as unknown as { Segmenter: SegmenterCtor }).Segmenter(lang, { granularity }).segment(text);
}
