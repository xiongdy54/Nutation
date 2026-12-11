declare module "pdfjs-dist/build/pdf.mjs" {
  export const version: string;
  export const GlobalWorkerOptions: typeof import("pdfjs-dist").GlobalWorkerOptions;
  export const getDocument: typeof import("pdfjs-dist").getDocument;
  export const PDFWorker: typeof import("pdfjs-dist").PDFWorker;
  export const AnnotationMode: typeof import("pdfjs-dist").AnnotationMode;
  export const PixelsPerInch: typeof import("pdfjs-dist").PixelsPerInch;
}
declare module "pdfjs-dist/web/pdf_viewer.mjs" {
  export class EventBus {
    on(event: string, handler: (e: never) => void, opts?: unknown): void;
    off(event: string, handler: (e: never) => void): void;
    dispatch(event: string, data?: unknown): void;
  }
  export class PDFLinkService {
    constructor(opts: { eventBus: unknown });
    setViewer(viewer: unknown): void;
    setDocument(doc: unknown, baseUrl?: string | null): void;
  }
  export type PdfPage = Pick<import("pdfjs-dist").PDFPageProxy, "getViewport" | "rotate">;
  export interface PDFPageView {
    div: HTMLDivElement;
    pdfPage: PdfPage | null;
    rotation: number;
    scale: number;
    viewport: ReturnType<PdfPage["getViewport"]>;
    setPdfPage(page: PdfPage): void;
    update(options: { scale?: number; rotation?: number; drawingDelay?: number; optionalContentConfigPromise?: Promise<unknown> }): void;
  }
  export interface PdfPageDestination {
    pageNumber: number;
    destArray?: unknown[] | null;
    ignoreDestinationZoom?: boolean;
    allowNegativeOffset?: boolean;
    center?: "both" | "horizontal" | "vertical" | null;
  }
  export class PDFViewer {
    constructor(opts: Record<string, unknown>);
    container: HTMLElement;
    currentPageNumber: number;
    pagesCount: number;
    setDocument(doc: unknown): void;
    getPageView(index: number): PDFPageView | undefined;
    scrollPageIntoView(opts: PdfPageDestination): void;
    /** 刷新可见范围和渲染队列；还会重选当前页并广播阅读位置。 */
    update(): void;
    /** pdf.js 6.3 内部页码入口；D357 只在适宽重排时抑制自动换页。 */
    _setCurrentPageNumber(pageNumber: number, resetCurrentPageView?: boolean): boolean;
    /** 缩放：预设值（page-width/page-fit/...）或百分比数字（v29） */
    currentScaleValue: string;
    currentScale: number;
    nextPage(): boolean;
    previousPage(): boolean;
    scrollMode: number;
    spreadMode: number;
  }
  export const RenderingStates: Record<string, number>;
  export const ScrollMode: { UNKNOWN: number; VERTICAL: number; HORIZONTAL: number; WRAPPED: number; PAGE: number };
  export const SpreadMode: { UNKNOWN: number; NONE: number; ODD: number; EVEN: number };
}
declare module "pdfjs-dist/web/pdf_viewer.css";
declare module "pdfjs-dist/build/pdf.worker.mjs?url" {
  const url: string;
  export default url;
}
