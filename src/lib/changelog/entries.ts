// v49.173 / D343：更新日志正文（设计 docs/design/CHANGELOG-VIEWER.md §2）。
// 纯数据，随前端打包，零网络。**新版本放最前**。
//
// 编写规则（发版流程的一步）：
//  - 条目在开发仓按**即将发布的版本号**编写，随运行代码同步到发布仓；版本号本身仍只在发布仓 bump。
//  - 发布当天把 date 改成实际发布日期；GitHub 发布说明从这里复制，保证只有一份事实。
//  - 每条写给用户看：说「现在能做什么 / 哪里变好了」，不写实现细节与内部编号。
//  - zh 必填；en 可省（缺译回落 zh）；ja 不维护（缺省即回落 zh）；繁体由界面语言运行时自动转换，不必手写。
import type { ChangelogEntry } from "./index";

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "0.0.16",
    date: "2026-12-12",
    items: [
      {
        kind: "new",
        text: {
          zh: "AI 解释可以联网配图。",
          en: "AI explanations can show images from online sources."
        }
      },
      {
        kind: "new",
        text: {
          zh: "AI 解释里的配图点开大图后，可以直接点「图片挖空」进入挖空编辑器；原「制卡」按钮改名为「插入制卡」，两者不再混淆。",
          en: "When viewing an image from an AI explanation, you can now click \"Image occlusion\" to open the occlusion editor directly. The former \"Make card\" button is now \"Insert into card\" so the two actions are easy to tell apart."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "从配图大图进入图片挖空时，图片与工具栏会平滑左移，右侧面板从右边滑入，不再出现界面闪一下的跳变。",
          en: "Entering image occlusion from an enlarged explanation image now glides the image and toolbar left while the side panel slides in, with no flash or jump."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "配图查看器里的「插入制卡」按钮不再是常驻绿色：平时与同排按钮一样是描边样式，鼠标悬浮时才以主题色填充。",
          en: "The \"Insert into card\" button in the image viewer is no longer always green; it now matches the other outline buttons and reveals the accent color on hover."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "配图查看器的工具条按钮已统一：复制图片、插入制卡、图片挖空、缩放等按钮平时都是描边样式，悬浮时才显示主题色；关闭按钮悬浮时显示红色。",
          en: "The image viewer toolbar now behaves consistently: Copy image, Insert into card, Image occlusion and zoom buttons stay outlined until hovered, and the Close button reveals red on hover."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "图片挖空编辑器的「裁剪图片」「AI 挖空」「撤销」按钮也统一为平时描边、悬浮才显示主题色，「清空」悬浮时显示红色；未进行挖空时，撤销和清空仍保持灰色不可点击。",
          en: "The Crop image, AI occlusion and Undo buttons in the occlusion editor now also stay outlined until hovered, while Clear reveals red on hover; Undo and Clear remain grey and disabled until there is something to act on."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "AI 解释里的人物配图不再受「是否在世」或内部知名度阈值限制；在世人物也能正常显示肖像。",
          en: "Portraits in AI explanations are no longer restricted by whether the person is living or by an internal notability threshold; living people can show portraits too."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "雨林皮肤下，书架的目录表视图补齐了圆角风格：表头、行高亮、封面缩略图、进度条和语言标签都与封面墙保持一致。",
          en: "In the Rainforest skin, the shelf table view now matches the cover wall: rounded header, row highlight, cover thumbnails, progress bars and language tags."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "书架目录表视图里，「语言」那一列现在可以直接点击修改书籍语言，不必再去行末找语言按钮。",
          en: "In the shelf table view, the Language column is now clickable: change a book's language right there instead of hunting for the language button at the end of the row."
        }
      },
      {
        kind: "new",
        text: {
          zh: "导入 PDF 后，书架会自动显示这本书的第一页作为封面；之前已经导入的 PDF 也会在后台逐步补齐封面，不需要手动操作。",
          en: "PDFs now show their first page as the shelf cover automatically after import. Previously imported PDFs also get covers filled in gradually in the background, with no manual step."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "页宽不一致的 PDF，阅读时所有页面统一为同一宽度；适应宽度、适应页面、百分比缩放、快捷键与触控板捏合都按这个共同宽度计算，双页对开也保持等宽，已导入的 PDF 无需重新导入。",
          en: "PDFs with mixed page widths now show every page at one common width; fit width, fit page, percentage zoom, shortcuts and trackpad pinch all follow it, two-page spreads stay equal, and existing PDFs pick it up without re-importing."
        }
      },
      {
        kind: "new",
        text: {
          zh: "阅读页外观新增「雨林夜」深色主题，配色与雨林皮肤的深色模式一致：夜间阅读时，正文、顶栏、浮层和控件一起变暗。",
          en: "A new Rainforest Night dark theme is available for the reader: its colors match the Rainforest skin's dark mode, so the body text, top bar, overlays and controls all dim together for night reading."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "阅读页外观中的「羊皮」更名为「雨林日」，配色改为与雨林皮肤的浅色纸面同色。",
          en: "The reader's \"Sepia\" theme is now called \"Rainforest Day\" and uses the same light paper tone as the Rainforest skin."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复使用雨林皮肤时，阅读设置选「跟随应用」进入阅读后界面突然变白的问题：现在浅色下直接使用「雨林日」，深色下直接使用「雨林夜」，阅读页与书架页的外观保持一致。",
          en: "Fixed the reader turning white when the Rainforest skin was active and the reading theme was set to \"Match app\": it now uses Rainforest Day in light mode and Rainforest Night in dark mode, so the reader and shelf stay visually consistent."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复部分阅读材料在深色主题下文字看不清的问题：有些电子书把正文颜色写死成黑色，在「暗夜」「雨林夜」下几乎无法阅读；现在会自动换成与主题相配的浅色。",
          en: "Fixed unreadable text in some books under dark themes: some e-books hard-code their body text to black, which was nearly impossible to read in Dark and Rainforest Night; such text now automatically switches to a theme-appropriate light color."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复阅读 PDF 时，正文里的链接会透到结构全景上的问题：打开结构全景后，链接位置不再出现可点击的色块，也不会误触打开链接。",
          en: "Fixed PDF links bleeding through the Structure Atlas: after opening the atlas, link areas no longer show a clickable highlight or open links by accident."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复阅读 PDF 并打开随文结构时，展开或收起右侧制卡台会让页面闪一下、正文被挤到左侧、右边空出一大片的问题；收起制卡台后，正文也不再与随文结构重叠，始终是左正文、右结构列。",
          en: "Fixed PDF reading with Structure Flow: opening or closing the right-hand card desk no longer makes the page jump, squeeze the text to the left or leave a wide empty gap, and after closing the desk the text stays clear of the structure column instead of overlapping it."
        }
      }
    ]
  },
  {
    version: "0.0.15",
    date: "2026-12-06",
    items: [
      {
        kind: "new",
        text: {
          zh: "书架支持从系统文件管理器或桌面直接拖入文件导入。",
          en: "You can now drag files from your file manager or desktop directly onto the shelf to import them."
        }
      },
      {
        kind: "new",
        text: {
          zh: "阅读页新增快速缩放：按住 Ctrl（Mac 为 ⌘）滚动鼠标滚轮，或在触控板上双指捏合、张开，即可按百分比放大、缩小正文；也可以使用 Ctrl/⌘ + = 放大、Ctrl/⌘ + - 缩小、Ctrl/⌘ + 0 恢复 100%。PDF 与 EPUB 等重排格式现在使用同一套百分比缩放：文字与图片整体按比例放大，滚动模式下版心随之变宽；分页模式保持页面尺寸并自动重算页数。缩放比例会记住。",
          en: "Quick zoom in the reader: hold Ctrl (⌘ on Mac) and scroll the mouse wheel, or pinch on the trackpad, to zoom the page content by percentage. You can also press Ctrl/⌘ + = to zoom in, Ctrl/⌘ + - to zoom out, and Ctrl/⌘ + 0 to reset to 100%. PDFs and reflowable formats such as EPUB now share the same percentage zoom: text and images scale together, the reading column widens in scrolled mode, and pagination keeps the page size while recalculating the page count. The zoom level is remembered."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "结构全景支持纯键盘缩放：Ctrl/⌘ + 加号放大、Ctrl/⌘ + 减号缩小、Ctrl/⌘ + 0 回到 100%，焦点不在画布上时同样可用。",
          en: "The structure overview now supports keyboard zoom: Ctrl/⌘ + plus to zoom in, Ctrl/⌘ + minus to zoom out, and Ctrl/⌘ + 0 to reset to 100%, even when the canvas is not focused."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "阅读 PDF 时，随文结构不再绘制连接正文与右侧结构图的彩带（PDF 的正文定位尚不稳定，彩带容易与段落错位）；现在只保留右侧结构图，正文保持干净。其他格式的彩带样式不变",
          en: "When reading a PDF, the inline structure no longer draws the colored ribbons between the body text and the structure diagram on the right (PDF paragraph positioning is not yet stable, so the ribbons often drift out of alignment); only the structure diagram is kept, leaving the body text clean. Ribbons in other formats are unchanged"
        }
      },
      {
        kind: "improved",
        text: {
          zh: "优化阅读器与摘录页左侧边栏的展开、收起及固定动效：切换过程更加顺滑不卡顿，瑞士皮肤改为左右滑入滑出，悬停展开后点击固定也不再先收起重开",
          en: "Smoother expand, collapse, and pin animations for the left sidebar in the reader and excerpt views: transitions stay responsive without stutter, the Swiss theme slides smoothly in and out, and pinning while already open on hover no longer collapses and reopens first"
        }
      },
      {
        kind: "improved",
        text: {
          zh: "优化右侧制卡台面板开合、图片遮挡工具切换滑块及各处进度条的过渡动效：切换与推拉过程更加顺滑流畅，减少界面卡顿",
          en: "Smoother animations when opening or closing the card creation dock, switching tools in the image occlusion editor, and updating progress bars across views, reducing visual stutter"
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "顶栏除按钮外的所有空白区域现在都可以按住拖动窗口，修复「数据」页签右侧空白无法拖动的问题；英文版等较长页签在展开制卡台时也不再与标题重叠或遮挡点击",
          en: "All blank non-button areas of the top bar can now be dragged to move the window, fixing the dead zone to the right of the Stats tab; longer tab labels (such as in English) no longer collide with the title or block clicks when the card workbench is open"
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复书架上的无封面材料在书名或作者名很长时，封面被文字撑宽、挤压到旁边书卡的问题；现在书名与作者名都会收在卡片内显示，过长的作者名单行省略",
          en: "Fixed coverless book cards on the shelf being stretched wider by long titles or author names and overlapping neighboring cards; titles and authors now stay within the card, with long author names truncated on one line"
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复书架在「手动顺序」下重命名时，在书名输入框里拖动选择文字会误把整张书卡拖走、文字无法选中的问题；现在改名时可以正常拖选文字，退出改名后仍可拖拽调整书籍顺序",
          en: "Fixed an issue on the shelf in Manual order where dragging to select text in the rename field could drag the whole book card instead; text selection now works normally while renaming, and you can still drag to reorder books after renaming"
        }
      },
      {
        kind: "improved",
        text: {
          zh: "导入本地词典文件后立即显示「正在导入…」提示，并实时更新已扫描行数和已建索引词条数",
          en: "Importing a local dictionary file now immediately shows an “Importing…” notice with live scanned-line and indexed-entry counts"
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复「本地导入词典文件…」在 Windows 上只能选择文件夹、选不中词典压缩包的问题；现在可以直接选中下载好的 .zip 导入（无需解压），也支持 .db、.csv 等文件",
          en: "Fixed the local dictionary import on Windows only allowing folder selection, which made downloaded dictionary archives impossible to pick; you can now select the .zip directly (no unzipping needed), along with .db, .csv, and other files"
        }
      }
    ]
  },
  {
    version: "0.0.14",
    date: "2026-11-28",
    summary: {
      zh: "知识图谱全新设计：知识点以原文为依据，关联路径直接画在图上。材料导图和结构全景更整洁，含较多摘录的 PDF 滚动更顺，更新后也能看到这份日志。",
      en: "A redesigned knowledge graph: concepts are grounded in your source text, and connection paths are drawn right on the graph. Cleaner material maps and overview, smoother scrolling in PDFs with many excerpts, and this changelog appears after each update."
    },
    items: [
      {
        kind: "new",
        text: {
          zh: "知识图谱全新设计：读到一段并停留一会儿后，系统会提取其中原文讲到或用到的术语，每条附原文引文，能追溯到材料里的出处。顺带提到的不记（由「原文术语分析」设置控制）",
          en: "A redesigned knowledge graph: after you linger on a passage, the concepts the text explains or uses are extracted, each with a quoted passage you can trace back to the source. Passing mentions are not recorded (controlled by the “Source term analysis” setting)"
        }
      },
      {
        kind: "new",
        text: {
          zh: "知识图谱的节点详情里有「原文里」一栏，列出这个概念在原文中被讲到或用到的句子。句子前的方块，实心表示你读过这段，空心表示还没读到；点击句子可跳到导图上的对应位置。只有有记录的概念才显示这一栏",
          en: "The node details in the knowledge graph have an “In the source text” section listing the sentences where the concept is explained or used. A square beside each sentence is filled if you've read that passage and hollow if not; click a sentence to jump to its spot on the mind map. The section appears only for concepts with recorded passages"
        }
      },
      {
        kind: "new",
        text: {
          zh: "论证类连线可以查看依据：详情里显示两端的原文句子和它们之间的关系",
          en: "Argument connections show their evidence: the details panel displays the source sentences on both ends and how they relate"
        }
      },
      {
        kind: "new",
        text: {
          zh: "「连到我学过的」：在图上直接画出一个概念与你已学知识之间的路径，路径可以经过你自己的图谱和材料；你学过、但全谱里没有对应条目的知识点，也能作为起点。图谱里找不到可靠路径时，若已配置 AI，会自动请 AI 找一次，结果以虚线显示，由你点「对」或「不对」确认",
          en: "“Connect to what I've learned” draws the path from a concept to what you have already learned, right on the graph. Paths can pass through your own graph and materials, and a learned concept with no full-spectrum entry can also serve as a starting point. If no reliable path exists and AI is configured, it tries once automatically; its suggestion appears as a dashed line for you to confirm with “Correct” or “Incorrect”"
        }
      },
      {
        kind: "new",
        text: {
          zh: "设置里新增「原文术语分析」：「关」只显示你自己制卡的知识点；「阅读时」（默认）读到哪里分析到哪里；「整本预处理」打开一本书就分析全书（跳过叙事、背景等段落），AI 用量较大",
          en: "New “Source term analysis” setting in Settings: “Off” shows only the concepts you made cards for; “While reading” (default) analyzes as you go; “Whole book up front” analyzes the whole book on open (skipping narrative and background passages), using more AI"
        }
      },
      {
        kind: "new",
        text: {
          zh: "更新日志：更新后右下角会提示一次，也可以在「设置 · 关于」里随时查看",
          en: "Changelog: after an update a one-time note appears at the bottom right; you can also open it anytime from Settings · About"
        }
      },
      {
        kind: "new",
        text: {
          zh: "设置里新增「无障碍支持」开关，默认关闭，以保证阅读滚动流畅。关闭时屏幕阅读器等辅助工具读不到界面；开启后需重启才生效",
          en: "New “Accessibility support” switch in Settings, off by default to keep reading smooth. While it is off, screen readers and other assistive tools cannot read the interface. Turning it on takes effect after a restart"
        }
      },
      {
        kind: "improved",
        text: {
          zh: "结构全景：节点卡片宽度随内容变化（最宽 360），整张卡可滚动；单击节点即选中并展开它的子节点，再单击已选中的父节点可收起或重新展开，单击已选中的叶节点则居中；展开的步骤不再压到相邻步骤。卡片上的「展开结构 / 收起结构」按钮已移除",
          en: "Overview: node cards grow with their content (up to 360 wide) and scroll as a whole. Click a node to select it and expand its children; click a selected parent again to collapse or expand it; click a selected leaf to center it. Expanded steps no longer overlap their neighbors. The “Show structure” / “Hide structure” button on cards has been removed"
        }
      },
      {
        kind: "improved",
        text: {
          zh: "材料导图：同一层有 3 个以上只有编号、没有标题文字的章节（如格言体书里的「一、二、三……」）时，不再各占一个空节点，内容并入上一级。对新生成的导图生效",
          en: "Material mind map: when a level has three or more sections that consist only of numbering with no title text (such as “I, II, III…” in aphorism-style books), they no longer each take an empty node; their content moves up one level. Applies to newly generated maps"
        }
      },
      {
        kind: "improved",
        text: {
          zh: "关联路径搜索更快，较远的知识之间也更容易找到路径；节点移动的过渡更平滑",
          en: "Connection paths search faster, and paths between distant concepts are easier to find. Node movement on the graph is smoother"
        }
      },
      {
        kind: "improved",
        text: {
          zh: "含较多摘录标记的 PDF 阅读滚动更流畅",
          en: "Smoother scrolling in PDFs with many excerpt markers"
        }
      },
      {
        kind: "improved",
        text: {
          zh: "右下角的后台进度提示换成统一样式，多条同时出现时自动排列",
          en: "Background progress notes at the bottom right share one unified style and stack neatly when several appear"
        }
      }
    ]
  }
];
