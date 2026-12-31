const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

const debounce = (f, wait, immediate) => {
    let timeout
    return (...args) => {
        const later = () => {
            timeout = null
            if (!immediate) f(...args)
        }
        const callNow = immediate && !timeout
        if (timeout) clearTimeout(timeout)
        timeout = setTimeout(later, wait)
        if (callNow) f(...args)
    }
}

const lerp = (min, max, x) => x * (max - min) + min
const easeOutQuad = x => 1 - (1 - x) * (1 - x)
const animate = (a, b, duration, ease, render) => new Promise(resolve => {
    let start
    const step = now => {
        if (document.hidden) {
            render(lerp(a, b, 1))
            return resolve()
        }
        start ??= now
        const fraction = Math.min(1, (now - start) / duration)
        render(lerp(a, b, ease(fraction)))
        if (fraction < 1) requestAnimationFrame(step)
        else resolve()
    }
    if (document.hidden) {
        render(lerp(a, b, 1))
        return resolve()
    }
    requestAnimationFrame(step)
})

// [local-patch D241] 翻页动效（见 MANIFEST.json localPatches）：缓动曲线解析 + 时长/位移读取。
//   时长与曲线不写死在内核里——读宿主 Token（--reader-turn-*，src/theme.css :root），统一由主题层定义；
//   这里的数字只是 Token 缺席时（单测夹具等）的兜底。
const cubicBezier = (x1, y1, x2, y2) => {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
    const sx = t => ((ax * t + bx) * t + cx) * t
    const sy = t => ((ay * t + by) * t + cy) * t
    const dsx = t => (3 * ax * t + 2 * bx) * t + cx
    const solve = x => {
        let t = x
        for (let i = 0; i < 8; i++) {
            const e = sx(t) - x
            if (Math.abs(e) < 1e-6) return t
            const d = dsx(t)
            if (Math.abs(d) < 1e-6) break
            t -= e / d
        }
        let lo = 0, hi = 1
        t = x
        for (let i = 0; i < 32 && hi - lo > 1e-6; i++) {
            const v = sx(t)
            if (Math.abs(v - x) < 1e-6) break
            if (x > v) lo = t
            else hi = t
            t = (lo + hi) / 2
        }
        return t
    }
    return x => x <= 0 ? 0 : x >= 1 ? 1 : sy(solve(x))
}
const parseEasing = str => {
    const m = /cubic-bezier\(([^)]+)\)/.exec(str || '')
    if (m) {
        const p = m[1].split(',').map(Number)
        if (p.length === 4 && p.every(Number.isFinite)) return cubicBezier(...p)
    }
    return easeOutQuad
}
const readTime = (raw, fallback) => {
    const v = parseFloat(raw)
    if (!Number.isFinite(v) || v < 0) return fallback
    return /ms\s*$/i.test(raw) ? v : /s\s*$/i.test(raw) ? v * 1000 : v
}

// collapsed range doesn't return client rects sometimes (or always?)
// try make get a non-collapsed range or element
const uncollapse = range => {
    if (!range?.collapsed) return range
    const { endOffset, endContainer } = range
    if (endContainer.nodeType === 1) {
        const node = endContainer.childNodes[endOffset]
        if (node?.nodeType === 1) return node
        return endContainer
    }
    if (endOffset + 1 < endContainer.length) range.setEnd(endContainer, endOffset + 1)
    else if (endOffset > 1) range.setStart(endContainer, endOffset - 1)
    else return endContainer.parentNode
    return range
}

// [local-patch v37] setSelectionTo 守卫死节点：跨章节导航时 #anchor 可能仍指向已销毁
// 上一章 iframe 的节点，ownerDocument/defaultView 为 null 会抛 TypeError（relocate 监听器
// 内必现）。detached 文档没有 window，无法选区——直接跳过。
const setSelectionTo = (target, collapse) => {
    let range
    if (target.startContainer) range = target.cloneRange()
    else if (target.nodeType) {
        range = document.createRange()
        range.selectNode(target)
    }
    if (range) {
        const sel = range.startContainer?.ownerDocument?.defaultView?.getSelection?.()
        if (!sel) return
        sel.removeAllRanges()
        if (collapse === -1) range.collapse(true)
        else if (collapse === 1) range.collapse()
        sel.addRange(range)
    }
}

const makeRange = (doc, node, start, end = start) => {
    const range = doc.createRange()
    range.setStart(node, start)
    range.setEnd(node, end)
    return range
}

// use binary search to find an offset value in a text node
const bisectNode = (doc, node, cb, start = 0, end = node.nodeValue.length) => {
    if (end - start === 1) {
        const result = cb(makeRange(doc, node, start), makeRange(doc, node, end))
        return result < 0 ? start : end
    }
    const mid = Math.floor(start + (end - start) / 2)
    const result = cb(makeRange(doc, node, start, mid), makeRange(doc, node, mid, end))
    return result < 0 ? bisectNode(doc, node, cb, start, mid)
        : result > 0 ? bisectNode(doc, node, cb, mid, end) : mid
}

const { SHOW_ELEMENT, SHOW_TEXT, SHOW_CDATA_SECTION,
    FILTER_ACCEPT, FILTER_REJECT, FILTER_SKIP } = NodeFilter

const filter = SHOW_ELEMENT | SHOW_TEXT | SHOW_CDATA_SECTION

// needed cause there seems to be a bug in `getBoundingClientRect()` in Firefox
// where it fails to include rects that have zero width and non-zero height
// (CSSOM spec says "rectangles [...] of which the height or width is not zero")
// which makes the visible range include an extra space at column boundaries
const getBoundingClientRect = target => {
    let top = Infinity, right = -Infinity, left = Infinity, bottom = -Infinity
    for (const rect of target.getClientRects()) {
        left = Math.min(left, rect.left)
        top = Math.min(top, rect.top)
        right = Math.max(right, rect.right)
        bottom = Math.max(bottom, rect.bottom)
    }
    return new DOMRect(left, top, right - left, bottom - top)
}

const getVisibleRange = (doc, start, end, mapRect) => {
    // first get all visible nodes
    const acceptNode = node => {
        const name = node.localName?.toLowerCase()
        // ignore all scripts, styles, and their children
        if (name === 'script' || name === 'style') return FILTER_REJECT
        if (node.nodeType === 1) {
            const { left, right } = mapRect(node.getBoundingClientRect())
            // no need to check child nodes if it's completely out of view
            if (right < start || left > end) return FILTER_REJECT
            // elements must be completely in view to be considered visible
            // because you can't specify offsets for elements
            if (left >= start && right <= end) return FILTER_ACCEPT
            // TODO: it should probably allow elements that do not contain text
            // because they can exceed the whole viewport in both directions
            // especially in scrolled mode
        } else {
            // ignore empty text nodes
            if (!node.nodeValue?.trim()) return FILTER_SKIP
            // create range to get rect
            const range = doc.createRange()
            range.selectNodeContents(node)
            const { left, right } = mapRect(range.getBoundingClientRect())
            // it's visible if any part of it is in view
            if (right >= start && left <= end) return FILTER_ACCEPT
        }
        return FILTER_SKIP
    }
    const walker = doc.createTreeWalker(doc.body, filter, { acceptNode })
    const nodes = []
    for (let node = walker.nextNode(); node; node = walker.nextNode())
        nodes.push(node)

    // we're only interested in the first and last visible nodes
    const from = nodes[0] ?? doc.body
    const to = nodes[nodes.length - 1] ?? from

    // find the offset at which visibility changes
    const startOffset = from.nodeType === 1 ? 0
        : bisectNode(doc, from, (a, b) => {
            const p = mapRect(getBoundingClientRect(a))
            const q = mapRect(getBoundingClientRect(b))
            if (p.right < start && q.left > start) return 0
            return q.left > start ? -1 : 1
        })
    const endOffset = to.nodeType === 1 ? 0
        : bisectNode(doc, to, (a, b) => {
            const p = mapRect(getBoundingClientRect(a))
            const q = mapRect(getBoundingClientRect(b))
            if (p.right < end && q.left > end) return 0
            return q.left > end ? -1 : 1
        })

    const range = doc.createRange()
    range.setStart(from, startOffset)
    range.setEnd(to, endOffset)
    return range
}

const selectionIsBackward = sel => {
    const range = document.createRange()
    range.setStart(sel.anchorNode, sel.anchorOffset)
    range.setEnd(sel.focusNode, sel.focusOffset)
    return range.collapsed
}

const getDirection = doc => {
    const { defaultView } = doc
    const { writingMode, direction } = defaultView.getComputedStyle(doc.body)
    const vertical = writingMode === 'vertical-rl'
        || writingMode === 'vertical-lr'
    const rtl = doc.body.dir === 'rtl'
        || direction === 'rtl'
        || doc.documentElement.dir === 'rtl'
    return { vertical, rtl }
}

const getBackground = doc => {
    const bodyStyle = doc.defaultView.getComputedStyle(doc.body)
    return bodyStyle.backgroundColor === 'rgba(0, 0, 0, 0)'
        && bodyStyle.backgroundImage === 'none'
        ? doc.defaultView.getComputedStyle(doc.documentElement).background
        : bodyStyle.background
}

const makeMarginals = (length, part) => Array.from({ length }, () => {
    const div = document.createElement('div')
    const child = document.createElement('div')
    div.append(child)
    child.setAttribute('part', part)
    return div
})

const setStylesImportant = (el, styles) => {
    const { style } = el
    for (const [k, v] of Object.entries(styles)) style.setProperty(k, v, 'important')
}

class View {
    #observer = new ResizeObserver(() => this.expand())
    #element = document.createElement('div')
    #iframe = document.createElement('iframe')
    #contentRange = document.createRange()
    #overlayer
    #vertical = false
    #rtl = false
    #column = true
    #size
    #zoom = 1
    #layout = {}
    // [local-patch v37] 在途加载的 settle 句柄：iframe 被移除（并发导航换 view）或 load
    // 监听器中途抛错时，load promise 必须立刻 settle——否则等待方（#display → #turnPage）
    // 永久挂起、#locked 无法释放，翻页/目录/滚轮全部失灵（现场表现为阅读器整体假死）
    #loadSettle = null
    constructor({ container, onExpand }) {
        this.container = container
        this.onExpand = onExpand
        this.#iframe.setAttribute('part', 'filter')
        this.#element.append(this.#iframe)
        Object.assign(this.#element.style, {
            boxSizing: 'content-box',
            position: 'relative',
            overflow: 'hidden',
            flex: '0 0 auto',
            width: '100%', height: '100%',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
        })
        Object.assign(this.#iframe.style, {
            overflow: 'hidden',
            border: '0',
            display: 'none',
            width: '100%', height: '100%',
        })
        // `allow-scripts` is needed for events because of WebKit bug
        // https://bugs.webkit.org/show_bug.cgi?id=218086
        this.#iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts')
        this.#iframe.setAttribute('scrolling', 'no')
    }
    get element() {
        return this.#element
    }
    get document() {
        return this.#iframe.contentDocument
    }
    async load(src, afterLoad, beforeRender) {
        if (typeof src !== 'string') throw new Error(`${src} is not string`)
        return new Promise((resolve, reject) => {
            this.#loadSettle = { resolve, reject }
            this.#iframe.addEventListener('load', () => {
                const settle = this.#loadSettle
                this.#loadSettle = null
                try {
                    const doc = this.document
                    afterLoad?.(doc)

                    // it needs to be visible for Firefox to get computed style
                    this.#iframe.style.display = 'block'
                    const { vertical, rtl } = getDirection(doc)
                    const background = getBackground(doc)
                    this.#iframe.style.display = 'none'

                    this.#vertical = vertical
                    this.#rtl = rtl

                    this.#contentRange.selectNodeContents(doc.body)
                    const layout = beforeRender?.({ vertical, rtl, background })
                    this.#iframe.style.display = 'block'
                    this.render(layout)
                    this.#observer.observe(doc.body)

                    // the resize observer above doesn't work in Firefox
                    // (see https://bugzilla.mozilla.org/show_bug.cgi?id=1832939)
                    // until the bug is fixed we can at least account for font load
                    doc.fonts.ready.then(() => this.expand())

                    settle?.resolve()
                } catch (e) {
                    settle?.reject(e)
                }
            }, { once: true })
            this.#iframe.src = src
        })
    }
    render(layout) {
        if (!layout) return
        this.#column = layout.flow !== 'scrolled'
        this.#layout = layout
        this.#zoom = layout.zoom ?? 1
        if (this.#column) this.columnize(layout)
        else this.scrolled(layout)
    }
    scrolled({ gap, columnWidth }) {
        const vertical = this.#vertical
        const doc = this.document
        setStylesImportant(doc.documentElement, {
            'box-sizing': 'border-box',
            'padding': vertical ? `${gap}px 0` : `0 ${gap}px`,
            'column-width': 'auto',
            'height': 'auto',
            'width': 'auto',
        })
        setStylesImportant(doc.body, {
            [vertical ? 'max-height' : 'max-width']: `${columnWidth}px`,
            'margin': 'auto',
        })
        this.setImageSize()
        this.expand()
    }
    columnize({ width, height, gap, columnWidth }) {
        const vertical = this.#vertical
        const zoom = this.#zoom
        // #size 始终是**外层物理视口**（翻页步长/页数分母）；html 的布局尺寸要除以 zoom，
        // 再由注入的 CSS zoom 放大回物理尺寸——两者只差 zoom，页面视觉仍刚好占满视口。
        this.#size = vertical ? height : width

        const doc = this.document
        setStylesImportant(doc.documentElement, {
            'box-sizing': 'border-box',
            'column-width': `${Math.trunc(columnWidth)}px`,
            'column-gap': `${gap}px`,
            'column-fill': 'auto',
            ...(vertical
                ? { 'width': `${width / zoom}px` }
                : { 'height': `${height / zoom}px` }),
            'padding': vertical ? `${gap / 2}px 0` : `0 ${gap / 2}px`,
            'overflow': 'hidden',
            // force wrap long words
            'overflow-wrap': 'break-word',
            // reset some potentially problematic props
            'position': 'static', 'border': '0', 'margin': '0',
            'max-height': 'none', 'max-width': 'none',
            'min-height': 'none', 'min-width': 'none',
            // fix glyph clipping in WebKit
            '-webkit-line-box-contain': 'block glyphs replaced',
        })
        setStylesImportant(doc.body, {
            'max-height': 'none',
            'max-width': 'none',
            'margin': '0',
        })
        this.setImageSize()
        this.expand()
    }
    setImageSize() {
        const { width, height, margin } = this.#layout
        const vertical = this.#vertical
        const zoom = this.#zoom
        // 布局尺寸 = 物理尺寸 / zoom；max-height/max-width 是布局 px，随 CSS zoom 放大回物理尺寸
        const layoutWidth = width / zoom
        const layoutHeight = height / zoom
        const doc = this.document
        for (const el of doc.body.querySelectorAll('img, svg, video')) {
            // preserve max size if they are already set
            const { maxHeight, maxWidth } = doc.defaultView.getComputedStyle(el)
            setStylesImportant(el, {
                'max-height': vertical
                    ? (maxHeight !== 'none' && maxHeight !== '0px' ? maxHeight : '100%')
                    : `${layoutHeight - margin * 2}px`,
                'max-width': vertical
                    ? `${layoutWidth - margin * 2}px`
                    : (maxWidth !== 'none' && maxWidth !== '0px' ? maxWidth : '100%'),
                'object-fit': 'contain',
                'page-break-inside': 'avoid',
                'break-inside': 'avoid',
                'box-sizing': 'border-box',
            })
        }
    }
    expand() {
        const { documentElement } = this.document
        if (this.#column) {
            const side = this.#vertical ? 'height' : 'width'
            const otherSide = this.#vertical ? 'width' : 'height'
            const contentRect = this.#contentRange.getBoundingClientRect()
            const rootRect = documentElement.getBoundingClientRect()
            // offset caused by column break at the start of the page
            // which seem to be supported only by WebKit and only for horizontal writing
            const contentStart = this.#vertical ? 0
                : this.#rtl ? rootRect.right - contentRect.right : contentRect.left - rootRect.left
            const contentSize = contentStart + contentRect[side]
            const pageCount = Math.ceil(contentSize / this.#size)
            const expandedSize = pageCount * this.#size
            this.#element.style.padding = '0'
            this.#iframe.style[side] = `${expandedSize}px`
            this.#element.style[side] = `${expandedSize + this.#size * 2}px`
            this.#iframe.style[otherSide] = '100%'
            this.#element.style[otherSide] = '100%'
            // 布局尺寸除以 zoom；CSS zoom 把它放大回一个物理页宽/页高
            documentElement.style[side] = `${this.#size / this.#zoom}px`
            if (this.#overlayer) {
                this.#overlayer.element.style.margin = '0'
                this.#overlayer.element.style.left = this.#vertical ? '0' : `${this.#size}px`
                this.#overlayer.element.style.top = this.#vertical ? `${this.#size}px` : '0'
                this.#overlayer.element.style[side] = `${expandedSize}px`
                this.#overlayer.redraw()
            }
        } else {
            const side = this.#vertical ? 'width' : 'height'
            const otherSide = this.#vertical ? 'height' : 'width'
            const contentSize = documentElement.getBoundingClientRect()[side]
            const expandedSize = contentSize
            const { margin } = this.#layout
            const padding = this.#vertical ? `0 ${margin}px` : `${margin}px 0`
            this.#element.style.padding = padding
            this.#iframe.style[side] = `${expandedSize}px`
            this.#element.style[side] = `${expandedSize}px`
            this.#iframe.style[otherSide] = '100%'
            this.#element.style[otherSide] = '100%'
            if (this.#overlayer) {
                this.#overlayer.element.style.margin = padding
                this.#overlayer.element.style.left = '0'
                this.#overlayer.element.style.top = '0'
                this.#overlayer.element.style[side] = `${expandedSize}px`
                this.#overlayer.redraw()
            }
        }
        this.onExpand()
    }
    set overlayer(overlayer) {
        this.#overlayer = overlayer
        this.#element.append(overlayer.element)
    }
    get overlayer() {
        return this.#overlayer
    }
    destroy() {
        if (this.document) this.#observer.unobserve(this.document.body)
        // [local-patch v37] view 被替换/销毁时，在途加载立刻失败，唤醒永久等待方
        const settle = this.#loadSettle
        this.#loadSettle = null
        settle?.reject(new Error('view destroyed while loading section'))
    }
}

// NOTE: everything here assumes the so-called "negative scroll type" for RTL
export class Paginator extends HTMLElement {
    static observedAttributes = [
        'flow', 'gap', 'margin', 'animated', 'zoom',
        'max-inline-size', 'max-block-size', 'max-column-count',
    ]
    #root = this.attachShadow({ mode: 'closed' })
    #observer = new ResizeObserver(() => this.render())
    #top
    #background
    #container
    #header
    #footer
    #view
    #vertical = false
    #rtl = false
    #margin = 0
    #index = -1
    #anchor = 0 // anchor view to a fraction (0-1), Range, or Element
    #justAnchored = false
    #locked = false // while true, prevent any further navigation
    #styles
    #styleMap = new WeakMap()
    #mediaQuery = matchMedia('(prefers-color-scheme: dark)')
    #mediaQueryListener
    #scrollBounds
    // [local-patch D246] 滚动几何缓存：容器尺寸只在 render/排版时读一次，视口尺寸在换视图/expand 时失效；
    // 滚轮事件（触控板每秒上百个）只读 scrollTop，不再逐事件触发 getBoundingClientRect 与合成器同步。
    #sizeCache = null
    #viewSizeCache = null
    #touchState
    #touchScrolled
    #lastVisibleRange
    // [local-patch D241] 翻页动效状态：#glide＝分页章内滑行（WAAPI transform，合成层跑）；
    // #tween＝滚动模式整屏翻页（rAF 缓动 scrollTop，用户一滚即让出）；#fx＝跨章淡出/淡入；
    // #wheel＝滚轮/触控板手势状态（一次手势＝一次翻页，横向两指滑动＝跟手 + 吸附）
    #glide = null
    #tween = null
    #fx = null
    #wheel = { last: 0, lastMag: 0, acc: 0, latched: false, turnAt: 0, armed: false, drag: null, idle: null, hold: false, holdAt: 0, landedAt: null, magLog: [] }
    constructor() {
        super()
        this.#root.innerHTML = `<style>
        :host {
            display: block;
            container-type: size;
        }
        :host, #top {
            box-sizing: border-box;
            position: relative;
            overflow: hidden;
            width: 100%;
            height: 100%;
        }
        #top {
            --_gap: 7%;
            --_margin: 48px;
            --_max-inline-size: 720px;
            --_max-block-size: 1440px;
            --_max-column-count: 2;
            --_max-column-count-portrait: 1;
            --_max-column-count-spread: var(--_max-column-count);
            --_half-gap: calc(var(--_gap) / 2);
            --_max-width: calc(var(--_max-inline-size) * var(--_max-column-count-spread));
            --_max-height: var(--_max-block-size);
            display: grid;
            grid-template-columns:
                minmax(var(--_half-gap), 1fr)
                var(--_half-gap)
                minmax(0, calc(var(--_max-width) - var(--_gap)))
                var(--_half-gap)
                minmax(var(--_half-gap), 1fr);
            grid-template-rows:
                minmax(var(--_margin), 1fr)
                minmax(0, var(--_max-height))
                minmax(var(--_margin), 1fr);
            &.vertical {
                --_max-column-count-spread: var(--_max-column-count-portrait);
                --_max-width: var(--_max-block-size);
                --_max-height: calc(var(--_max-inline-size) * var(--_max-column-count-spread));
            }
            @container (orientation: portrait) {
                & {
                    --_max-column-count-spread: var(--_max-column-count-portrait);
                }
                &.vertical {
                    --_max-column-count-spread: var(--_max-column-count);
                }
            }
        }
        #background {
            grid-column: 1 / -1;
            grid-row: 1 / -1;
        }
        #container {
            grid-column: 2 / 5;
            grid-row: 2;
            overflow: hidden;
        }
        :host([flow="scrolled"]) #container {
            grid-column: 1 / -1;
            grid-row: 1 / -1;
            overflow: auto;
        }
        /* 应用级「隐藏滚动条」（用户 2026-10-10）：shadow DOM 不吃应用样式，在此就地隐藏；滚轮/键盘滚动不受影响 */
        #container { scrollbar-width: none; }
        #container::-webkit-scrollbar { display: none; width: 0; height: 0; }
        #header {
            grid-column: 3 / 4;
            grid-row: 1;
        }
        #footer {
            grid-column: 3 / 4;
            grid-row: 3;
            align-self: end;
        }
        #header, #footer {
            display: grid;
            height: var(--_margin);
        }
        :is(#header, #footer) > * {
            display: flex;
            align-items: center;
            min-width: 0;
        }
        :is(#header, #footer) > * > * {
            width: 100%;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
            text-align: center;
            font-size: .75em;
            opacity: .6;
        }
        </style>
        <div id="top">
            <div id="background" part="filter"></div>
            <div id="header"></div>
            <div id="container"></div>
            <div id="footer"></div>
        </div>
        `

        this.#top = this.#root.getElementById('top')
        this.#background = this.#root.getElementById('background')
        this.#container = this.#root.getElementById('container')
        this.#header = this.#root.getElementById('header')
        this.#footer = this.#root.getElementById('footer')

        this.#observer.observe(this.#container)
        this.#container.addEventListener('scroll', () => this.dispatchEvent(new Event('scroll')))
        // [local-patch v20.1] 滚轮翻页与章尾续读（upstream 无 wheel 处理；见 MANIFEST.json localPatches）
        //   分页/对开：滚轮=翻页（跨章节由 #turnPage 处理）；滚动：章尾继续滚→下一章、章首→上一章
        // [local-patch D241] 手势化：①分页/对开——竖向滚轮一次手势只翻一页（触控板惯性不再连翻多页；
        //   停顿或新一次发力才算下一次手势）；横向两指滑动＝页面跟手移动，越过阈值即吸附到相邻页，
        //   不足则回弹（Scroll Snap 手感）。②滚动——到达章尾/章首的那次惯性不翻章，停顿后再滚才续读，
        //   且用户一滚即接管正在进行的整屏缓动。
        // [local-patch D242] 惯性跨章修复：①手势计时改用输入事件自身的时间戳（换算到宿主时间轴；
        //   章节 iframe 各有 timeOrigin）——换章加载卡住主线程时，排队的惯性事件不再被误判为「停顿后
        //   的新手势」；②「重新发力」判定收紧（幅度须陡增 2.2 倍且 ≥16px）——触控板惯性的抖动不再冒充
        //   新手势；③换章一经触发即进入「惯性吸收」：直到这一串惯性停下（静默 ≥ WHEEL_QUIET）或用户
        //   明显重新发力，滚轮事件一律吞掉——新章过渡结束后稳稳停在章首，不会被余下的惯性带走、
        //   更不会一路穿到再下一章。
        const WHEEL_QUIET = 160
        // [local-patch D246] 换章落地后的「重新接管」判定：新章落地 ≥300ms 后，幅度 ≥96px 的真实
        // 滚轮档位（Windows 一档通常 100/120px）且与约 200ms 前幅度相比没有衰减
        //（惯性尾巴在 300ms 内必然明显变小）视为新手势，立即交还输入；惯性尾巴继续按 D242 吸收。
        // 未落地（加载中/失败）时给 1600ms 上限；已落地给 5000ms 安全上限，避免任何情况下永久吞输入。
        const HOLD_NOTCH_GAP = 24
        const HOLD_NOTCH_MAG = 96
        const HOLD_LANDED_DWELL = 300
        const HOLD_MAX_LOADING = 1600
        const HOLD_MAX_LANDED = 5000
        const wheelTime = e => {
            const local = performance.now()
            const view = e.view
            const origin = view && view !== window && view.performance
                ? view.performance.timeOrigin : performance.timeOrigin
            const t = origin + e.timeStamp - performance.timeOrigin
            return e.timeStamp > 0 && Number.isFinite(t) && t <= local + 50 ? t : local
        }
        const wheelTurn = (e) => {
            if (e.ctrlKey) return
            const W = this.#wheel
            const now = wheelTime(e)
            const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.size : 1
            const dx = e.deltaX * unit, dy = e.deltaY * unit
            const mag = Math.max(Math.abs(dx), Math.abs(dy))
            const gap = now - W.last
            const rising = mag >= 16 && mag > W.lastMag * 2.2 && now - W.turnAt > 320
            W.last = Math.max(W.last, now)
            W.lastMag = mag
            // [local-patch D246] 近 400ms 幅度轨迹：用「约 200ms 前」的幅度判断这一串滚动是否在持续衰减。
            // 惯性尾巴随时间衰减（无论设备回报频率是 16ms 还是 31ms，200ms 内都会明显变小）；
            // 真实滚轮档位维持幅度，新的一次滑动幅度上升——二者都高于参考值。
            W.magLog.push([now, mag])
            while (W.magLog.length && now - W.magLog[0][0] > 400) W.magLog.shift()
            if (W.hold) {
                const ref = W.magLog.find(([t]) => now - t <= 200)
                const sustained = !!ref && now - ref[0] >= 150 && mag >= HOLD_NOTCH_MAG && mag >= ref[1] * 0.9
                // 静默（惯性已停）、新章落地后的持续滚轮档位/重新发力，或吸收超时，才算新手势
                const notch = W.landedAt != null
                    && now - W.landedAt > HOLD_LANDED_DWELL
                    && gap >= HOLD_NOTCH_GAP && sustained
                const renewed = rising && now - W.holdAt > 400
                const cap = W.landedAt == null ? HOLD_MAX_LOADING : HOLD_MAX_LANDED
                if (gap > WHEEL_QUIET || notch || renewed || now - W.holdAt > cap) {
                    W.hold = false
                    W.landedAt = null
                    W.magLog = []
                    W.armed = false
                    W.latched = false
                    W.acc = 0
                } else {
                    if (e.cancelable) e.preventDefault()
                    return
                }
            }
            const impulse = gap > WHEEL_QUIET || rising
            if (this.scrolled) {
                this.#stopTween()
                if (this.#locked) {
                    // 换章进行中：不让惯性滚动旧章或抢先滚动新章
                    if (e.cancelable) e.preventDefault()
                    return
                }
                if (Math.abs(dx) > Math.abs(dy)) return
                const atEnd = dy > 0 && (this.viewSize - this.end) <= 2
                const atStart = dy < 0 && this.start <= 2
                if (!atEnd && !atStart) {
                    W.armed = false
                    W.acc = 0
                    // [local-patch D470] 竖排章节沿横向滚动（scrollLeft 自 0 向负），浏览器不会把竖向滚轮换算过去
                    if (this.#vertical) {
                        if (e.cancelable) e.preventDefault()
                        this.#container.scrollLeft -= dy
                    }
                    return
                }
                if (!W.armed) {
                    if (!impulse) return
                    W.armed = true
                    W.acc = 0
                }
                W.acc += dy
                if (Math.abs(W.acc) < 40) return
                W.armed = false
                W.acc = 0
                W.turnAt = now
                W.hold = true
                W.holdAt = now
                W.landedAt = null
                if (e.cancelable) e.preventDefault()
                if (dy > 0) this.next()
                else this.prev()
                return
            }
            if (e.cancelable) e.preventDefault()
            if (impulse) {
                W.latched = false
                W.acc = 0
            }
            if (Math.abs(dx) > Math.abs(dy) && !this.#vertical) {
                this.#wheelDrag(dx, now)
                return
            }
            if (W.latched || W.drag) return
            W.acc += this.#vertical && Math.abs(dx) > Math.abs(dy) ? dx : dy
            if (Math.abs(W.acc) < 24) return
            const dir = W.acc > 0 ? 1 : -1
            W.acc = 0
            W.latched = true
            W.turnAt = now
            // 分页模式下这一下若要跨章，同样吸收余下惯性（新章停在首页 / 上一章停在末页）
            if (dir > 0 ? this.page >= this.pages - 2 : this.page <= 1) {
                W.hold = true
                W.holdAt = now
                W.landedAt = null
            }
            if (dir > 0) this.next()
            else this.prev()
        }
        this.addEventListener('wheel', wheelTurn, { passive: false })
        this.#container.addEventListener('scroll', debounce(() => {
            if (this.scrolled) {
                if (this.#justAnchored) this.#justAnchored = false
                else this.#afterScroll('scroll')
            }
        }, 250))

        const opts = { passive: false }
        this.addEventListener('touchstart', this.#onTouchStart.bind(this), opts)
        this.addEventListener('touchmove', this.#onTouchMove.bind(this), opts)
        this.addEventListener('touchend', this.#onTouchEnd.bind(this))
        this.addEventListener('load', ({ detail: { doc } }) => {
            doc.addEventListener('touchstart', this.#onTouchStart.bind(this), opts)
            doc.addEventListener('touchmove', this.#onTouchMove.bind(this), opts)
            doc.addEventListener('touchend', this.#onTouchEnd.bind(this))
        })

        this.addEventListener('relocate', ({ detail }) => {
            if (detail.reason === 'selection') setSelectionTo(this.#anchor, 0)
            else if (detail.reason === 'navigation') {
                if (this.#anchor === 1) setSelectionTo(detail.range, 1)
                else if (typeof this.#anchor === 'number')
                    setSelectionTo(detail.range, -1)
                else setSelectionTo(this.#anchor, -1)
            }
        })
        const checkPointerSelection = debounce((range, sel) => {
            if (!sel.rangeCount) return
            const selRange = sel.getRangeAt(0)
            const backward = selectionIsBackward(sel)
            if (backward && selRange.compareBoundaryPoints(Range.START_TO_START, range) < 0)
                this.prev()
            else if (!backward && selRange.compareBoundaryPoints(Range.END_TO_END, range) > 0)
                this.next()
        }, 700)
        this.addEventListener('load', ({ detail: { doc } }) => {
            doc.addEventListener('wheel', wheelTurn, { passive: false })
            let isPointerSelecting = false
            doc.addEventListener('pointerdown', () => isPointerSelecting = true)
            doc.addEventListener('pointerup', () => isPointerSelecting = false)
            let isKeyboardSelecting = false
            doc.addEventListener('keydown', () => isKeyboardSelecting = true)
            doc.addEventListener('keyup', () => isKeyboardSelecting = false)
            doc.addEventListener('selectionchange', () => {
                if (this.scrolled) return
                const range = this.#lastVisibleRange
                if (!range) return
                const sel = doc.getSelection()
                if (!sel.rangeCount) return
                if (isPointerSelecting && sel.type === 'Range')
                    checkPointerSelection(range, sel)
                else if (isKeyboardSelecting) {
                    const selRange = sel.getRangeAt(0).cloneRange()
                    const backward = selectionIsBackward(sel)
                    if (!backward) selRange.collapse()
                    this.#scrollToAnchor(selRange)
                }
            })
            doc.addEventListener('focusin', e => this.scrolled ? null :
                // NOTE: `requestAnimationFrame` is needed in WebKit
                requestAnimationFrame(() => this.#scrollToAnchor(e.target)))
        })

        this.#mediaQueryListener = () => {
            if (!this.#view) return
            this.#background.style.background = getBackground(this.#view.document)
        }
        this.#mediaQuery.addEventListener('change', this.#mediaQueryListener)
    }
    attributeChangedCallback(name, _, value) {
        switch (name) {
            case 'animated':
                if (value == null) {
                    this.#stopGlide()
                    this.#stopTween()
                    this.#fx?.cancel()
                    this.#fx = null
                }
                break
            case 'flow':
                this.render()
                break
            case 'zoom':
                // [local-patch D352] 重算页宽/页高/列宽（见 #beforeRender 与 View 的 zoom 分支）
                this.render()
                break
            case 'gap':
            case 'margin':
            case 'max-block-size':
            case 'max-column-count':
                this.#top.style.setProperty('--_' + name, value)
                break
            case 'max-inline-size':
                // needs explicit `render()` as it doesn't necessarily resize
                this.#top.style.setProperty('--_' + name, value)
                this.render()
                break
        }
    }
    open(book) {
        this.bookDir = book.dir
        this.sections = book.sections
        book.transformTarget?.addEventListener('data', ({ detail }) => {
            if (detail.type !== 'text/css') return
            const w = innerWidth
            const h = innerHeight
            detail.data = Promise.resolve(detail.data).then(data => data
                // unprefix as most of the props are (only) supported unprefixed
                .replace(/(?<=[{\s;])-epub-/gi, '')
                // replace vw and vh as they cause problems with layout
                .replace(/(\d*\.?\d+)vw/gi, (_, d) => parseFloat(d) * w / 100 + 'px')
                .replace(/(\d*\.?\d+)vh/gi, (_, d) => parseFloat(d) * h / 100 + 'px')
                // `page-break-*` unsupported in columns; replace with `column-break-*`
                .replace(/page-break-(after|before|inside)\s*:/gi, (_, x) =>
                    `-webkit-column-break-${x}:`)
                .replace(/break-(after|before|inside)\s*:\s*(avoid-)?page/gi, (_, x, y) =>
                    `break-${x}: ${y ?? ''}column`))
        })
    }
    #createView() {
        // [local-patch D246] 换视图即作废视口尺寸缓存；真实尺寸在 load/expand 后写入
        this.#viewSizeCache = null
        if (this.#view) {
            this.#view.destroy()
            this.#container.removeChild(this.#view.element)
        }
        this.#view = new View({
            container: this,
            onExpand: () => {
                // [local-patch D246] 内容高度变化（图片/字体/排版完成）后需重新量视口尺寸
                this.#viewSizeCache = null
                this.#scrollToAnchor(this.#anchor)
            },
        })
        this.#container.append(this.#view.element)
        return this.#view
    }
    #beforeRender({ vertical, rtl, background }) {
        this.#vertical = vertical
        this.#rtl = rtl
        this.#top.classList.toggle('vertical', vertical)

        // set background to `doc` background
        // this is needed because the iframe does not fill the whole element
        this.#background.style.background = background

        const { width, height } = this.#container.getBoundingClientRect()
        const size = vertical ? height : width
        // [local-patch D352] 百分比缩放：zoom 是注入到章节文档 html 的 CSS zoom（1 = 100%）。
        // 这里的 width/height/size 保持**外层物理尺寸**（翻页步长与页数分母不变），
        // 列宽/页高在下面除以 zoom，布局尺寸 × zoom 正好等于一个物理页。
        const zoomValue = parseFloat(this.getAttribute('zoom'))
        const zoom = Number.isFinite(zoomValue) && zoomValue > 0
            ? Math.min(3, Math.max(0.5, zoomValue)) : 1
        // [local-patch D246] 这里已经量过容器尺寸，写入缓存供滚轮/翻页读取
        // （缓存沿滚动轴那一维：横向滚动取 height、纵向/竖排取 width，与 sideProp 同一口径）
        this.#sizeCache = this.sideProp === 'width' ? width : height

        const style = getComputedStyle(this.#top)
        const maxInlineSize = parseFloat(style.getPropertyValue('--_max-inline-size'))
        const maxColumnCount = parseInt(style.getPropertyValue('--_max-column-count-spread'))
        const margin = parseFloat(style.getPropertyValue('--_margin'))
        this.#margin = margin

        const g = parseFloat(style.getPropertyValue('--_gap')) / 100
        // The gap will be a percentage of the #container, not the whole view.
        // This means the outer padding will be bigger than the column gap. Let
        // `a` be the gap percentage. The actual percentage for the column gap
        // will be (1 - a) * a. Let us call this `b`.
        //
        // To make them the same, we start by shrinking the outer padding
        // setting to `b`, but keep the column gap setting the same at `a`. Then
        // the actual size for the column gap will be (1 - b) * a. Repeating the
        // process again and again, we get the sequence
        //     x₁ = (1 - b) * a
        //     x₂ = (1 - x₁) * a
        //     ...
        // which converges to x = (1 - x) * a. Solving for x, x = a / (1 + a).
        // So to make the spacing even, we must shrink the outer padding with
        //     f(x) = x / (1 + x).
        // But we want to keep the outer padding, and make the inner gap bigger.
        // So we apply the inverse, f⁻¹ = -x / (x - 1) to the column gap.
        const gap = -g / (g - 1) * size

        const flow = this.getAttribute('flow')
        if (flow === 'scrolled') {
            // FIXME: vertical-rl only, not -lr
            this.setAttribute('dir', vertical ? 'rtl' : 'ltr')
            this.#top.style.padding = '0'
            // D352：滚动模式版心也是布局 px。物理宽度 = columnWidth × zoom，不得超过视口，
            // 否则 iframe 的 overflow:hidden 会把右侧裁掉（放大到 200% 时尤其明显）。
            const columnWidth = Math.min(maxInlineSize, (vertical ? height : width) / zoom)

            this.heads = null
            this.feet = null
            this.#header.replaceChildren()
            this.#footer.replaceChildren()

            return { flow, margin, gap, columnWidth, width, height, zoom }
        }

        // 列宽是**布局 px**：物理页宽 ÷ zoom − 物理列间距（gap 也会被 CSS zoom 放大）
        const divisor = Math.min(maxColumnCount, Math.ceil(size / (maxInlineSize * zoom)))
        const columnWidth = (size / divisor) / zoom - gap
        this.setAttribute('dir', rtl ? 'rtl' : 'ltr')

        const marginalDivisor = vertical
            ? Math.min(2, Math.ceil(width / (maxInlineSize * zoom)))
            : divisor
        const marginalStyle = {
            gridTemplateColumns: `repeat(${marginalDivisor}, 1fr)`,
            gap: `${gap}px`,
            direction: this.bookDir === 'rtl' ? 'rtl' : 'ltr',
        }
        Object.assign(this.#header.style, marginalStyle)
        Object.assign(this.#footer.style, marginalStyle)
        const heads = makeMarginals(marginalDivisor, 'head')
        const feet = makeMarginals(marginalDivisor, 'foot')
        this.heads = heads.map(el => el.children[0])
        this.feet = feet.map(el => el.children[0])
        this.#header.replaceChildren(...heads)
        this.#footer.replaceChildren(...feet)

        return { height, width, margin, gap, columnWidth, zoom }
    }
    render() {
        // [local-patch D246] 容器尺寸可能随窗口/栏宽变化；排版前作废缓存
        this.#sizeCache = null
        if (!this.#view) return
        this.#view.render(this.#beforeRender({
            vertical: this.#vertical,
            rtl: this.#rtl,
        }))
        this.#scrollToAnchor(this.#anchor)
    }
    get scrolled() {
        return this.getAttribute('flow') === 'scrolled'
    }
    get scrollProp() {
        const { scrolled } = this
        return this.#vertical ? (scrolled ? 'scrollLeft' : 'scrollTop')
            : scrolled ? 'scrollTop' : 'scrollLeft'
    }
    get sideProp() {
        const { scrolled } = this
        return this.#vertical ? (scrolled ? 'width' : 'height')
            : scrolled ? 'height' : 'width'
    }
    get size() {
        if (this.#sizeCache == null)
            this.#sizeCache = this.#container.getBoundingClientRect()[this.sideProp]
        return this.#sizeCache
    }
    get viewSize() {
        if (this.#viewSizeCache == null)
            this.#viewSizeCache = this.#view?.element.getBoundingClientRect()[this.sideProp] ?? 0
        return this.#viewSizeCache
    }
    get start() {
        return Math.abs(this.#container[this.scrollProp])
    }
    get end() {
        return this.start + this.size
    }
    get page() {
        return Math.floor(((this.start + this.end) / 2) / this.size)
    }
    get pages() {
        return Math.round(this.viewSize / this.size)
    }
    scrollBy(dx, dy) {
        const delta = this.#vertical ? dy : dx
        const element = this.#container
        const { scrollProp } = this
        const [offset, a, b] = this.#scrollBounds
        const rtl = this.#rtl
        const min = rtl ? offset - b : offset - a
        const max = rtl ? offset + a : offset + b
        element[scrollProp] = Math.max(min, Math.min(max,
            element[scrollProp] + delta))
    }
    snap(vx, vy) {
        const velocity = this.#vertical ? vy : vx
        const [offset, a, b] = this.#scrollBounds
        const { start, end, pages, size } = this
        const min = Math.abs(offset) - a
        const max = Math.abs(offset) + b
        const d = velocity * (this.#rtl ? -size : size)
        const page = Math.floor(
            Math.max(min, Math.min(max, (start + end) / 2
                + (isNaN(d) ? 0 : d))) / size)

        const dir = page <= 0 ? -1 : page >= pages - 1 ? 1 : null
        // [local-patch D241] Touch snapping shares the chapter transition path;
        // #scrollTo now settles its target immediately, so do not flash a blank edge page.
        if (dir && this.hasAttribute('animated')) {
            if (this.#adjacentIndex(dir) != null) return this.#turnPage(dir)
            return this.#scrollToPage(Math.max(1, Math.min(pages - 2, page)), 'snap')
        }
        return this.#scrollToPage(page, 'snap').then(() => {
            const index = dir ? this.#adjacentIndex(dir) : null
            if (index != null) return this.#goTo({
                index,
                anchor: dir < 0 ? () => 1 : () => 0,
            })
        })
    }
    #onTouchStart(e) {
        this.#commitGlide()
        this.#stopTween()
        const touch = e.changedTouches[0]
        this.#touchState = {
            x: touch?.screenX, y: touch?.screenY,
            t: e.timeStamp,
            vx: 0, xy: 0,
        }
    }
    #onTouchMove(e) {
        const state = this.#touchState
        if (state.pinched) return
        state.pinched = globalThis.visualViewport.scale > 1
        if (this.scrolled || state.pinched) return
        if (e.touches.length > 1) {
            if (this.#touchScrolled) e.preventDefault()
            return
        }
        e.preventDefault()
        const touch = e.changedTouches[0]
        const x = touch.screenX, y = touch.screenY
        const dx = state.x - x, dy = state.y - y
        const dt = e.timeStamp - state.t
        state.x = x
        state.y = y
        state.t = e.timeStamp
        state.vx = dx / dt
        state.vy = dy / dt
        this.#touchScrolled = true
        this.scrollBy(dx, dy)
    }
    #onTouchEnd() {
        this.#touchScrolled = false
        if (this.scrolled) return

        // XXX: Firefox seems to report scale as 1... sometimes...?
        // at this point I'm basically throwing `requestAnimationFrame` at
        // anything that doesn't work
        requestAnimationFrame(() => {
            if (globalThis.visualViewport.scale === 1)
                this.snap(this.#touchState.vx, this.#touchState.vy)
        })
    }
    // allows one to process rects as if they were LTR and horizontal
    #getRectMapper() {
        if (this.scrolled) {
            const size = this.viewSize
            const margin = this.#margin
            return this.#vertical
                ? ({ left, right }) =>
                    ({ left: size - right - margin, right: size - left - margin })
                : ({ top, bottom }) => ({ left: top + margin, right: bottom + margin })
        }
        const pxSize = this.pages * this.size
        return this.#rtl
            ? ({ left, right }) =>
                ({ left: pxSize - right, right: pxSize - left })
            : this.#vertical
                ? ({ top, bottom }) => ({ left: top, right: bottom })
                : f => f
    }
    async #scrollToRect(rect, reason) {
        if (this.scrolled) {
            const offset = this.#getRectMapper()(rect).left - this.#margin
            return this.#scrollTo(offset, reason)
        }
        const offset = this.#getRectMapper()(rect).left
        return this.#scrollToPage(Math.floor(offset / this.size) + (this.#rtl ? -1 : 1), reason)
    }
    async #scrollTo(offset, reason, smooth) {
        const element = this.#container
        const { scrollProp, size } = this
        if (element[scrollProp] === offset) {
            this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
            this.#afterScroll(reason)
            return
        }
        // FIXME: vertical-rl only, not -lr
        if (this.scrolled && this.#vertical) offset = -offset
        // [local-patch D241] 动效翻页：分页＝先把滚动位置一步到位（进度/选区/relocate 即刻按新页计算），
        // 再用 transform 从旧位置滑到新位置（合成层动画，主线程忙也不掉帧；连按时从当前视觉位置续滑）；
        // 滚动＝rAF 缓动 scrollTop（用户滚轮/触摸即让出）。两者都不阻塞下一次翻页。
        if ((reason === 'snap' || smooth) && this.hasAttribute('animated')) {
            if (this.scrolled) {
                return this.#tweenTo(offset, () => {
                    this.#scrollBounds = [element[scrollProp], this.atStart ? 0 : size, this.atEnd ? 0 : size]
                    this.#afterScroll(reason)
                })
            }
            this.#glideTo(offset)
            this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
            this.#afterScroll(reason)
            return
        }
        else {
            this.#stopGlide()
            this.#stopTween()
            element[scrollProp] = offset
            this.#scrollBounds = [offset, this.atStart ? 0 : size, this.atEnd ? 0 : size]
            this.#afterScroll(reason)
        }
    }
    async #scrollToPage(page, reason, smooth) {
        const offset = this.size * (this.#rtl ? -page : page)
        return this.#scrollTo(offset, reason, smooth)
    }
    async scrollToAnchor(anchor, select) {
        return this.#scrollToAnchor(anchor, select ? 'selection' : 'navigation')
    }
    async #scrollToAnchor(anchor, reason = 'anchor') {
        this.#anchor = anchor
        const rects = uncollapse(anchor)?.getClientRects?.()
        // if anchor is an element or a range
        if (rects) {
            // when the start of the range is immediately after a hyphen in the
            // previous column, there is an extra zero width rect in that column
            const rect = Array.from(rects)
                .find(r => r.width > 0 && r.height > 0) || rects[0]
            if (!rect) return
            await this.#scrollToRect(rect, reason)
            return
        }
        // if anchor is a fraction
        if (this.scrolled) {
            await this.#scrollTo(anchor * this.viewSize, reason)
            return
        }
        const { pages } = this
        if (!pages) return
        const textPages = pages - 2
        const newPage = Math.round(anchor * (textPages - 1))
        await this.#scrollToPage(newPage + 1, reason)
    }
    #getVisibleRange() {
        if (this.scrolled) return getVisibleRange(this.#view.document,
            this.start + this.#margin, this.end - this.#margin, this.#getRectMapper())
        const size = this.#rtl ? -this.size : this.size
        return getVisibleRange(this.#view.document,
            this.start - size, this.end - size, this.#getRectMapper())
    }
    #afterScroll(reason) {
        const range = this.#getVisibleRange()
        this.#lastVisibleRange = range
        // don't set new anchor if relocation was to scroll to anchor
        if (reason !== 'selection' && reason !== 'navigation' && reason !== 'anchor')
            this.#anchor = range
        else this.#justAnchored = true

        const index = this.#index
        const detail = { reason, range, index }
        if (this.scrolled) detail.fraction = this.start / this.viewSize
        else if (this.pages > 0) {
            const { page, pages } = this
            this.#header.style.visibility = page > 1 ? 'visible' : 'hidden'
            detail.fraction = (page - 1) / (pages - 2)
            detail.size = 1 / (pages - 2)
        }
        this.dispatchEvent(new CustomEvent('relocate', { detail }))
    }
    async #display(promise) {
        const { index, src, anchor, onLoad, select } = await promise
        // [local-patch v37] 章节加载失败时上游回退为空对象；保留当前 #index，
        // 否则 undefined 会让 #adjacentIndex 永久失效（后续翻页全部失灵）
        if (index != null) this.#index = index
        const hasFocus = this.#view?.document?.hasFocus()
        if (src) {
            const view = this.#createView()
            const afterLoad = doc => {
                if (doc.head) {
                    const $styleBefore = doc.createElement('style')
                    doc.head.prepend($styleBefore)
                    const $style = doc.createElement('style')
                    doc.head.append($style)
                    this.#styleMap.set(doc, [$styleBefore, $style])
                }
                onLoad?.({ doc, index })
            }
            const beforeRender = this.#beforeRender.bind(this)
            await view.load(src, afterLoad, beforeRender)
            // [local-patch v37] 等待期间若被更新的导航替换（#createView 已换新 view），
            // 本轮 display 已过期——不得再把旧 view 写回或滚动旧视口
            if (this.#view !== view) return
            this.dispatchEvent(new CustomEvent('create-overlayer', {
                detail: {
                    doc: view.document, index,
                    attach: overlayer => view.overlayer = overlayer,
                },
            }))
            this.#view = view
        }
        await this.scrollToAnchor((typeof anchor === 'function'
            ? anchor(this.#view.document) : anchor) ?? 0, select)
        if (hasFocus) this.focusView()
    }
    #canGoToIndex(index) {
        return index >= 0 && index <= this.sections.length - 1
    }
    async #goTo({ index, anchor, select}) {
        if (index === this.#index) await this.#display({ index, anchor, select })
        else {
            const oldIndex = this.#index
            const onLoad = detail => {
                this.sections[oldIndex]?.unload?.()
                this.setStyles(this.#styles)
                this.dispatchEvent(new CustomEvent('load', { detail }))
            }
            await this.#display(Promise.resolve(this.sections[index].load())
                .then(src => ({ index, src, anchor, onLoad, select }))
                .catch(e => {
                    console.warn(e)
                    console.warn(new Error(`Failed to load section ${index}`))
                    return {}
                }))
        }
    }
    async goTo(target) {
        if (this.#locked) return
        const resolved = await target
        // [local-patch v37] 目标解析失败（resolveNavigation 返回 undefined）时安静返回，
        // 不再让 resolved.index 抛 TypeError
        if (resolved != null && this.#canGoToIndex(resolved.index)) {
            // [local-patch D241] 目录/链接/跳回原文等换章导航：淡出 → 换章 → 淡入（同章内定位不做过渡）
            const fx = this.hasAttribute('animated') && this.#view
                && resolved.index !== this.#index && !document.hidden
            if (!fx) return this.#goTo(resolved)
            await this.#sectionOut(0)
            try {
                return await this.#goTo(resolved)
            } finally {
                this.#sectionIn(0)
            }
        }
    }
    // [local-patch D241] 滚动模式整屏翻页保留约 1.5 行重叠（读者不丢上一屏末行的上下文）；
    // 缓动进行中再翻页＝以缓动终点为基准续翻（连按 PageDown 不丢键）。
    #scrollStep() {
        const size = this.size
        let lh = NaN
        try {
            const doc = this.#view?.document
            lh = parseFloat(doc.defaultView.getComputedStyle(doc.body).lineHeight)
        } catch { /* 文档未就绪 */ }
        const overlap = Number.isFinite(lh) && lh > 0 ? Math.min(size * 0.15, lh * 1.5) : size * 0.06
        return Math.max(size * 0.5, size - overlap)
    }
    #scrollBase() {
        return this.#tween ? Math.abs(this.#tween.to) : this.start
    }
    #scrollPrev(distance) {
        if (!this.#view) return true
        if (this.scrolled) {
            const base = this.#scrollBase()
            if (base > 0) return this.#scrollTo(
                Math.max(0, base - (distance ?? (this.hasAttribute('animated') ? this.#scrollStep() : this.size))), null, true)
            return true
        }
        if (this.atStart) return
        const page = this.page - 1
        // [local-patch D241] 动效开启时不滑进章首空白边页——直接走跨章过渡（淡出 → 换章 → 淡入）
        if (page <= 0 && this.hasAttribute('animated')) return true
        return this.#scrollToPage(page, 'page', true).then(() => page <= 0)
    }
    #scrollNext(distance) {
        if (!this.#view) return true
        if (this.scrolled) {
            const base = this.#scrollBase()
            if (this.viewSize - (base + this.size) > 2) return this.#scrollTo(
                Math.min(this.viewSize - this.size, base + (distance ?? (this.hasAttribute('animated') ? this.#scrollStep() : this.size))), null, true)
            return true
        }
        if (this.atEnd) return
        const page = this.page + 1
        const pages = this.pages
        if (page >= pages - 1 && this.hasAttribute('animated')) return true
        return this.#scrollToPage(page, 'page', true).then(() => page >= pages - 1)
    }
    // ---------- [local-patch D241] 翻页动效实现 ----------
    #motion() {
        const cs = getComputedStyle(this)
        const v = name => cs.getPropertyValue(name).trim()
        const ease = v('--reader-turn-ease') || 'cubic-bezier(0.22, 1, 0.36, 1)'
        const shift = parseFloat(v('--reader-turn-shift'))
        return {
            turn: readTime(v('--reader-turn-dur'), 420),
            out: readTime(v('--reader-turn-out'), 140),
            // [local-patch D246] 跨章淡入独立时长（Token 缺席时兜底 240ms）
            cross: readTime(v('--reader-cross-dur'), 240),
            ease,
            easeFn: parseEasing(ease),
            outEase: v('--reader-turn-out-ease') || 'cubic-bezier(0.4, 0, 1, 1)',
            shift: Number.isFinite(shift) ? shift : 16,
        }
    }
    #glideAxis() {
        return this.scrollProp === 'scrollLeft' ? 'X' : 'Y'
    }
    // 取消进行中的滑行，返回它此刻的视觉位移（px，沿滚动轴）
    #stopGlide() {
        const anim = this.#glide
        if (!anim) return 0
        this.#glide = null
        let t = 0
        try {
            const m = new DOMMatrixReadOnly(getComputedStyle(this.#view.element).transform)
            t = this.#glideAxis() === 'X' ? m.m41 : m.m42
        } catch { /* 无 transform */ }
        anim.cancel()
        return Number.isFinite(t) ? t : 0
    }
    // 把进行中的滑行「冻结」在当前视觉位置（触摸/横滑接管时用）
    #commitGlide() {
        const t = this.#stopGlide()
        if (t) this.#container[this.scrollProp] -= t
    }
    #glideTo(offset) {
        const element = this.#container
        const { scrollProp } = this
        const visual = element[scrollProp] - this.#stopGlide()
        element[scrollProp] = offset
        const d = element[scrollProp] - visual
        const target = this.#view?.element
        if (!target || Math.abs(d) < 0.5 || document.hidden) return
        const { turn, ease } = this.#motion()
        if (turn <= 0) return
        const axis = this.#glideAxis()
        const anim = target.animate([
            { transform: `translate${axis}(${d}px)` },
            { transform: `translate${axis}(0px)` },
        ], { duration: turn, easing: ease })
        this.#glide = anim
        anim.finished.then(() => { if (this.#glide === anim) this.#glide = null }, () => {})
    }
    #stopTween() {
        const token = this.#tween
        this.#tween = null
        token?.finish()
    }
    #tweenTo(to, done) {
        this.#stopTween()
        const element = this.#container
        const { scrollProp } = this
        const from = element[scrollProp]
        const { turn, easeFn } = this.#motion()
        let resolve
        const settled = new Promise(r => resolve = r)
        const token = { to, finish: () => { try { done?.() } finally { resolve() } } }
        this.#tween = token
        if (document.hidden || turn <= 0 || Math.abs(to - from) < 1) {
            element[scrollProp] = to
            this.#tween = null
            token.finish()
            return settled
        }
        let start
        const step = now => {
            if (this.#tween !== token) return
            start ??= now
            const f = Math.min(1, (now - start) / turn)
            element[scrollProp] = from + (to - from) * easeFn(f)
            if (f < 1) requestAnimationFrame(step)
            else {
                this.#tween = null
                token.finish()
            }
        }
        requestAnimationFrame(step)
        return settled
    }
    // 跨章过渡的运动轴与「前进」方向符号（分页 LTR 前进＝向左出、自右入；RTL 相反；滚动＝自下入）
    #fxAxis() {
        if (this.scrolled) return this.#vertical ? ['X', -1] : ['Y', 1]
        return this.#vertical ? ['Y', 1] : ['X', this.#rtl ? -1 : 1]
    }
    #sectionOut(dir) {
        this.#stopGlide()
        this.#stopTween()
        const { out, outEase, shift } = this.#motion()
        const [axis, sign] = this.#fxAxis()
        this.#fx?.cancel()
        const anim = this.#container.animate([
            { opacity: 1, transform: 'none' },
            { opacity: 0, transform: `translate${axis}(${-dir * sign * shift * 0.5}px)` },
        ], { duration: Math.max(0, out), easing: outEase, fill: 'forwards' })
        this.#fx = anim
        return anim.finished.catch(() => {})
    }
    #sectionIn(dir) {
        if (!this.hasAttribute('animated') || document.hidden) {
            this.#fx?.cancel()
            this.#fx = null
            return
        }
        const { cross, ease, shift } = this.#motion()
        const [axis, sign] = this.#fxAxis()
        const old = this.#fx
        const anim = this.#container.animate([
            { opacity: 0, transform: dir ? `translate${axis}(${dir * sign * shift}px)` : 'none' },
            { opacity: 1, transform: 'none' },
        ], { duration: Math.max(0, cross), easing: ease })
        old?.cancel()
        this.#fx = anim
        anim.finished.then(() => { if (this.#fx === anim) this.#fx = null }, () => {})
    }
    // 横向两指滑动（触控板）：跟手 → 越过阈值吸附到相邻页 / 停手不足阈值回弹
    #wheelDrag(dx, now) {
        const W = this.#wheel
        if (W.latched) return
        if (!W.drag) {
            if (this.#locked || !this.#view || !this.#scrollBounds) return
            this.#commitGlide()
            W.drag = { page: Math.round(this.start / this.size), moved: 0, v: 0, t: now }
        }
        const d = W.drag
        const dt = Math.max(1, now - d.t)
        d.t = now
        d.v = d.v * 0.6 + (dx / dt) * 0.4
        d.moved += dx
        this.scrollBy(dx, 0)
        clearTimeout(W.idle)
        const size = this.size
        if (Math.abs(d.moved) > size * 0.16 || (Math.abs(d.v) > 0.9 && Math.abs(d.moved) > 24)) {
            W.latched = true
            W.turnAt = now
            this.#endWheelDrag(true)
        } else W.idle = setTimeout(() => this.#endWheelDrag(false), 140)
    }
    #endWheelDrag(commit) {
        const W = this.#wheel
        const d = W.drag
        clearTimeout(W.idle)
        if (!d) return
        W.drag = null
        const dir = commit ? Math.sign(d.moved) * (this.#rtl ? -1 : 1) : 0
        // Resolve from the gesture's origin, not this.page: one large wheel event may
        // already pass the midpoint and make this.page report the adjacent page.
        const page = d.page + dir
        if (dir && page > 0 && page < this.pages - 1)
            return this.#scrollToPage(page, 'snap')
        // [local-patch D242] 横滑跨章同样吸收余下惯性（新章停在章首/上一章停在章末）
        if ((dir > 0 && !this.atEnd) || (dir < 0 && !this.atStart)) {
            W.hold = true
            W.holdAt = W.last
            W.landedAt = null
            return dir > 0 ? this.next() : this.prev()
        }
        return this.#scrollToPage(d.page, 'snap')
    }
    get atStart() {
        return this.#adjacentIndex(-1) == null && this.page <= 1
    }
    get atEnd() {
        return this.#adjacentIndex(1) == null && this.page >= this.pages - 2
    }
    #adjacentIndex(dir) {
        for (let index = this.#index + dir; this.#canGoToIndex(index); index += dir)
            if (this.sections[index]?.linear !== 'no') return index
    }
    // [local-patch v37] try/finally 保证 #locked 必然释放：翻页链路上任何一环抛错
    // （章节加载失败、iframe 被并发导航替换等）若吞掉解锁，翻页/目录/滚轮将全部永久失灵
    async #turnPage(dir, distance) {
        if (this.#locked) return
        this.#locked = true
        let ownsLock = true
        try {
            const prev = dir === -1
            const scrolling = prev ? this.#scrollPrev(distance) : this.#scrollNext(distance)
            // Scrolling callers settle after relocation (adapter next/prev returns a bool),
            // but release the input lock immediately so repeated PageDown can retarget.
            if (this.scrolled && this.#tween && typeof scrolling?.then === 'function') {
                ownsLock = false
                this.#locked = false
                await scrolling
                return
            }
            const shouldGo = await scrolling
            // [local-patch D241] 跨章＝淡出（沿翻页方向微移）→ 换章 → 淡入（自翻页方向滑入）；
            // 无相邻章（书首/书尾）时不再以 undefined 下标调用 #goTo（原实现在此抛 TypeError）
            const index = shouldGo ? this.#adjacentIndex(dir) : null
            if (index != null) {
                const fx = this.hasAttribute('animated') && !document.hidden
                if (fx) await this.#sectionOut(dir)
                try {
                    await this.#goTo({
                        index,
                        anchor: prev ? () => 1 : () => 0,
                    })
                } finally {
                    if (fx) this.#sectionIn(dir)
                    // [local-patch D246] 新章已就位（内容、滚动位置都可交互）：记下落地时刻，
                    // 让滚轮手势的惯性吸收据此尽快交还输入；页面已可滚动，不再额外锁 100ms。
                    this.#wheel.landedAt = performance.now()
                }
            }
            // 分页保留 100ms 输入锁（一次手势不连翻两页）；滚动模式落地即可滚动。
            if ((shouldGo || !this.hasAttribute('animated')) && !this.scrolled) await wait(100)
        } finally {
            if (ownsLock) this.#locked = false
        }
    }
    prev(distance) {
        return this.#turnPage(-1, distance)
    }
    next(distance) {
        return this.#turnPage(1, distance)
    }
    prevSection() {
        return this.goTo({ index: this.#adjacentIndex(-1) })
    }
    nextSection() {
        return this.goTo({ index: this.#adjacentIndex(1) })
    }
    firstSection() {
        const index = this.sections.findIndex(section => section.linear !== 'no')
        return this.goTo({ index })
    }
    lastSection() {
        const index = this.sections.findLastIndex(section => section.linear !== 'no')
        return this.goTo({ index })
    }
    getContents() {
        if (this.#view) return [{
            index: this.#index,
            overlayer: this.#view.overlayer,
            doc: this.#view.document,
        }]
        return []
    }
    setStyles(styles) {
        this.#styles = styles
        const $$styles = this.#styleMap.get(this.#view?.document)
        if (!$$styles) return
        const [$beforeStyle, $style] = $$styles
        if (Array.isArray(styles)) {
            const [beforeStyle, style] = styles
            $beforeStyle.textContent = beforeStyle
            $style.textContent = style
        } else $style.textContent = styles

        // NOTE: needs `requestAnimationFrame` in Chromium
        requestAnimationFrame(() =>
            this.#background.style.background = getBackground(this.#view.document))

        // needed because the resize observer doesn't work in Firefox
        this.#view?.document?.fonts?.ready?.then(() => this.#view.expand())
    }
    focusView() {
        this.#view.document.defaultView.focus()
    }
    destroy() {
        this.#stopGlide()
        this.#stopTween()
        this.#fx?.cancel()
        clearTimeout(this.#wheel.idle)
        this.#observer.unobserve(this)
        this.#view.destroy()
        this.#view = null
        this.sections[this.#index]?.unload?.()
        this.#mediaQuery.removeEventListener('change', this.#mediaQueryListener)
    }
}

customElements.define('foliate-paginator', Paginator)
