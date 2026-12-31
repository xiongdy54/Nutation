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
    version: "0.0.30",
    date: "2027-01-01",
    items: [
      {
        kind: "new",
        text: {
          zh: "复习中的成长提示换成了勋章：每枚都由你的真实复习记录长成一株茎，常常还会开花，有樱、百合、牡丹、郁金香、鸢尾等二十五种，再按这次复习生成独有的画面，画法有一百多种，从镜面铬、玉石、苏绣、透明玻璃，到化石、苔藓、极光、梵高厚涂和极简线条，底与图案还会用不同材质搭配，几乎不会重样；材质有真实的光影，移动指针时反光会跟着流转。金色只留给极难达成的成就；旁边直接画出这次进步，不用再点开。新增六种提示，例如跨过上次忘记的坎、答得更快了、最远的一次回忆。",
          en: "Growth notes during review are now medals: each one grows a stem from your actual review history, often opening into one of twenty-five flowers such as cherry blossom, lily, peony, tulip or iris, then generates its own picture in one of more than a hundred styles, from mirror chrome, jade, silk embroidery and clear glass to fossils, moss, aurora, Van Gogh impasto and minimal line art, sometimes inlaying one material in another, so repeats are rare. Materials are truly lit, and their reflections move with your pointer, with gold kept for the hardest achievements. A chart of the progress is shown right beside it. Six new kinds were added, such as getting past the gap where you last forgot, answering faster, and your longest recall yet."
        }
      },
      {
        kind: "new",
        text: {
          zh: "数据页的成长记录里新增勋章柜：已获得的可以逐枚翻看，未获得的写明条件。",
          en: "The growth record on the Stats page now has a medal cabinet: browse the ones you've earned, and see what it takes to earn the rest."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "关闭动画后，复习中的成长提示不再一闪即逝。",
          en: "With animations turned off, growth notes during review no longer vanish instantly."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "复习时把卡片移到别的知识点：没有同名知识点时可以直接新建并移过去，找不到也会说明，不再毫无反应。",
          en: "When moving a card to another knowledge point during review, you can now create the point on the spot if it doesn't exist, and you're told when nothing matches."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "「在图谱中定位」现在总能显示并居中对应的知识点，包括还没点亮的。",
          en: "“Locate in graph” now always shows and centers the knowledge point, even if it isn't lit yet."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "复习页的知识点面板重新排版，按钮和搜索框更小、更清爽。",
          en: "The knowledge point panel in review has a cleaner layout with smaller buttons and search box."
        }
      }
    ]
  },
  {
    version: "0.0.29",
    date: "2026-12-31",
    items: [
      {
        kind: "fixed",
        text: {
          zh: "修复 AZW3、MOBI 电子书只能看到第一页、继续滚动就报错的问题。固定版式的书滚一下翻一页，竖排的书也能用滚轮阅读。",
          en: "Fixed AZW3 and MOBI books that stuck on the first page and then crashed when you kept scrolling. Fixed-layout books now turn a page per scroll, and vertical text scrolls with the wheel."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "AZW3、MOBI 电子书现在会显示封面，已经导入的书也会自动补上。",
          en: "AZW3 and MOBI books now show their covers, including books you imported earlier."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "没有下载完整的 EPUB，只要内容还在就能正常导入和阅读；缺了章节会说明缺几章，无法读取时会提示重新下载。",
          en: "EPUB files that didn't finish downloading can now be imported and read if their content is intact. You'll see how many chapters are missing, or be asked to download the file again if it can't be read."
        }
      }
    ]
  },
  {
    version: "0.0.28",
    date: "2026-12-30",
    items: [
      {
        kind: "fixed",
        text: {
          zh: "修复软件更新下载到 100% 又从 0% 开始、始终装不上的问题。现在下载会按实际速度在 CNB 和 GitHub 之间选择，太慢时自动换到更快的一边；断网、换线路或重启软件后，都从已下载的位置继续。",
          en: "Fixed updates that reached 100%, started over from 0% and never finished. Downloads now pick CNB or GitHub by measured speed, move to the faster one when it gets slow, and continue where they left off after a dropped connection, a source change or a restart."
        }
      },
      {
        kind: "new",
        text: {
          zh: "「设置 → 软件更新」新增手动下载入口：自动更新不成功时，可直接打开 CNB 或 GitHub 仓库下载最新安装包。下载时还会显示速度和进度条。",
          en: "Settings → Software updates now links to the CNB and GitHub repositories, so you can download the latest installer yourself if an automatic update fails. Downloads also show their speed and a progress bar."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复卡片里插入大图后图片超出页面、向右滚动时顶栏和按钮错位的问题。过宽的表格、代码、公式和网址也不再撑破页面。",
          en: "Fixed large images in cards spilling past the page and shifting the header and buttons when scrolled sideways. Wide tables, code, formulas and links no longer break the layout either."
        }
      }
    ]
  },
  {
    version: "0.0.27",
    date: "2026-12-29",
    items: [
      {
        kind: "improved",
        text: {
          zh: "AI 解释更常用图表和组件，少写大段文字：选中外语句子时固定先显示语句拆解；选文里有可以比较的数量时会配上图表；对照、步骤、因果等内容也更多用表格和图来讲。",
          en: "AI explanations now use charts and components more often instead of long text. Foreign-language sentences always start with a sentence breakdown, passages with comparable figures get a chart, and contrasts, steps and causes are shown as tables or diagrams more often."
        }
      },
      {
        kind: "new",
        text: {
          zh: "AI 解释里的图表全部重做：五十多种图统一了排版和配色，流程、时间线、层级、数据图、系统结构、拆解图等都有。AI 会按内容挑最合适的一两种，点「放大」可看宽版。以前保存的图表也会换成新样式。",
          en: "Charts in AI explanations have been redrawn: more than fifty types share one refined style, from flows, timelines and hierarchies to data charts, system diagrams and exploded views. The AI picks the one or two that fit best; use Zoom in for a wide version. Charts you saved earlier get the new look too."
        }
      },
      {
        kind: "new",
        text: {
          zh: "解释里的每个组件都能直接制卡：点右上角的制卡图标，制卡台左侧会展开浮窗。点图上的文字就能遮住它制成一张卡，按住 Ctrl 可把多处合成一张，也可以自己写问题或让 AI 出题。图表、人物、实物、朗读和语句拆解会先列出现成的卡片，逐张编辑、接受。",
          en: "Make cards from any component in an explanation: click its card icon and a panel opens beside the card desk. Click text in the figure to hide it as a card, hold Ctrl to combine several, write your own question, or ask the AI for some. Charts, people, things, speech and sentence breakdowns come with ready-made cards to edit and accept one by one."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "组件复制到批注、卡片、摘录和追问框后仍是渲染好的样子，里面的文字可以直接改。粘贴到 Word、飞书等软件时带格式，图表会附上图片；粘贴到纯文本软件时是 Markdown。",
          en: "Components stay rendered when pasted into notes, cards, extracts and the follow-up box, and you can edit their text in place. Pasting into Word and similar apps keeps the formatting and includes a picture for charts; plain-text apps get Markdown."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "AI 解释重写：不再先判断内容类型、套用固定版式，而是围绕你可能卡住的地方直接讲。需要对比表、流程图、公式等时，AI 边写边插入，做好一个先显示一个，没做好的位置会写明正在生成什么。",
          en: "AI explanations have been rebuilt. Instead of sorting your text into a type and filling a fixed layout, the AI explains what you're likely stuck on. Tables, flowcharts, formulas and more are added as it writes, each appearing as soon as it's ready, with a note where one is still being made."
        }
      },
      {
        kind: "new",
        text: {
          zh: "选中物种、食物、产品、书籍、矿石等具体东西时，解释里会显示它的图片、原名、发音、译名和一句说明。点图片可以放大。",
          en: "Select a species, food, product, book, mineral or other concrete thing, and the explanation shows its picture, original name, pronunciation, translation and a one-line description. Click the picture to enlarge it."
        }
      },
      {
        kind: "new",
        text: {
          zh: "选中单词、词组或生僻字词时，AI 解释里会直接显示本机词典的内容，不用等 AI。显示哪些字段沿用「词典与查词」里的设置；选中外语句子时仍显示语句拆解。",
          en: "Select a word, phrase or rare term, and the explanation shows your local dictionary's entry right away, without waiting for the AI. It uses the fields you chose under Dictionary & lookup. Foreign-language sentences still get the sentence breakdown."
        }
      },
      {
        kind: "new",
        text: {
          zh: "配图来源更多：除百科和专业图库外，AI 还会到官方网站等公开网页找图，核对是同一样东西才显示。不想让它访问网页，可在设置的「AI 服务」里关闭「允许访问公开网页」。",
          en: "Pictures now come from more places. Besides encyclopedias and specialist libraries, the AI can look on official sites and other public pages, and only shows a picture after checking it's the right thing. To stop it visiting web pages, turn off public web access under AI service in Settings."
        }
      },
      {
        kind: "new",
        text: {
          zh: "可选填 Brave 或 Tavily 的搜索密钥：填写后，AI 解释遇到较新的或没把握的事实会联网查证，并列出来源。",
          en: "You can add a Brave or Tavily search key. With one, explanations look up recent or uncertain facts online and list their sources."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复修改词典卡片的发音按钮后，复习时自动发音仍读原词的问题：现在自动播放的内容与卡片上的发音按钮一致，之前改过的卡片也会生效。",
          en: "Fixed auto-pronounce still reading the original word after you changed the pronunciation button on a dictionary card: it now plays exactly what the button on the card plays, including on cards you edited earlier."
        }
      }
    ]
  },
  {
    version: "0.0.26",
    date: "2026-12-28",
    items: [
      {
        kind: "improved",
        text: {
          zh: "所有卡片、摘录和笔记的输入框改用同一套工具条，制卡台的插入图片、挖空等文字按钮也换成了图标；放不下时在工具条上滚动滚轮即可横向移动。设置里可选固定在底部、固定在顶部、按需出现（选中文字时显示，输入 / 插入内容）或不显示。",
          en: "Every card, excerpt and note editor now shares one toolbar, and the workbench's text buttons are now icons. When it doesn't fit, scroll the wheel over it to move sideways. In Settings you can dock it to the bottom or top, show it only when needed (on selection, or type / to insert), or hide it."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "工具条的链接按钮现在可以使用；插入表格、公式块、分隔线等不再删掉选中的文字；列表、引用、代码块再点一次即可取消；编辑卡片时选择图片或音频文件不再退出编辑。",
          en: "The toolbar's link button now works; inserting tables, formula blocks or dividers no longer deletes the selected text; clicking list, quote or code block again turns it off; and choosing an image or audio file no longer closes the card you are editing."
        }
      },
      {
        kind: "new",
        text: {
          zh: "制卡、修改候选卡片或复习中改卡时，选中文字后点工具条里的喇叭，就能在文字后面加上发音按钮，原文不变。编辑时点击已有的发音按钮，可以修改按钮文字、朗读文本和语言。",
          en: "When making cards, editing suggested cards or editing a card during review, select text and click the speaker in the toolbar to add a pronunciation button after it; your text stays as it is. While editing, click an existing pronunciation button to change its text, what it reads aloud and the language."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "导入 MDict 词典时，词典文件会完整存进软件，之后移动或删除原文件都不影响查词、图片和发音。之前导入的词典会在启动后自动补存，请等设置 → 词典与查词里的提示消失后，再移动或删除原文件。词典会占用相应的磁盘空间，备份不包含它们，换电脑后需重新导入。",
          en: "MDict dictionaries are now saved in full inside the app, so moving or deleting the original files no longer affects lookups, images or audio. Dictionaries imported earlier are saved automatically after startup; wait until the notice in Settings → Dictionary & lookup is gone before moving or deleting the originals. They take up disk space accordingly, and backups don't include them, so import them again on a new computer."
        }
      },
      {
        kind: "new",
        text: {
          zh: "导入网页、Markdown 和 Word 时，文中的图片、音频和视频会一起保存到本机，阅读时直接显示和播放，离线也能看。网页和 Markdown 引用的网络图片和音频会自动下载，可在设置 → 阅读里关闭；有内容没取到时，导入结果会写明数量，文中保留说明或原链接。之前导入时缺图的书，重新导入一次即可补上。",
          en: "Importing web pages, Markdown and Word files now saves their images, audio and video on this device, shown and played right in the text, even offline. Online images and audio referenced by web pages and Markdown are downloaded automatically; turn this off in Settings → Reading. If something can't be retrieved, the import result says how many, and the text keeps the caption or original link. To get images back in books imported earlier, import them again."
        }
      },
      {
        kind: "new",
        text: {
          zh: "新增查词小窗：按 Ctrl+Alt+D，在 Windows 的其他软件里选中一个词，或把鼠标停在词上，就会弹出小窗直接查词，并自动带上它所在的原句，方便顺手做成卡片；在阅读器或摘录页里选中词时，仍打开原来的侧边词典。读不到选区时，会在本机识别鼠标附近的文字来补出原句，不联网、不保存截图。小窗可点图钉固定、按住顶栏按钮拖动，按 Esc 或点击别处收起，正在编辑候选卡文字时不会收起。密码框不会取词；软件以管理员身份运行时取不到词，会说明原因。macOS 和 Linux 上按快捷键打开小窗手动输入，暂不支持在其他软件里取词。",
          en: "New dictionary window: press Ctrl+Alt+D with a word selected in another Windows app, or with the pointer resting on a word, and a small window opens with the definition and the sentence the word came from, ready to make into a card; selecting a word in the reader or extract view still opens the sidebar dictionary as before. If the selection can't be read, text near the pointer is recognized on this device to recover the sentence — no network, no saved screenshots. Pin the window to keep it open when clicking elsewhere, drag it by holding a button in its top bar, and press Esc or click elsewhere to close it; it stays open while you edit a candidate card. Text is never read from password fields; if an app runs as administrator, the window says its text can't be read. On macOS and Linux the shortcut opens the window for typing a word; reading text from other apps isn't supported yet."
        }
      },
      {
        kind: "new",
        text: {
          zh: "设置 → 全局快捷键新增「查词」：快捷键可修改或关闭；Windows 上还可关闭「读不到选中文字时，用复制的方式取词」——该方式会在取词后还原剪贴板，但所选文字可能留在 Win+V 历史里。这里也有「试一下查词小窗」按钮。",
          en: "New in Settings → Global shortcuts: Look up — change or turn off the shortcut, and on Windows turn off If the selection can't be read, get it by copying (the clipboard is restored afterwards, but the selected text may stay in Win+V history). There is also a Try the dictionary window button."
        }
      },
      {
        kind: "new",
        text: {
          zh: "查词小窗取到的文字太长、不适合查词典时，会提示「交给制卡台解释」：点一下打开制卡台并立即开始解释；如果制卡台正在生成或已有内容，只把文字放进输入框，由你发送，不覆盖已有内容。",
          en: "When the text taken by the dictionary window is too long for a lookup, it offers Explain in the workbench: one click opens the workbench and starts explaining right away; if the workbench is already generating or has content, the text is only placed in the input box for you to send, without overwriting anything."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "导入书籍不再限制大小：上万章、上百 MB 的 EPUB 也能导入，打开很快；Word 文档内嵌图片超过 10MB 也可以导入。书架不再随着书变多、变大而越来越慢。",
          en: "Books of any size can now be imported: EPUBs with thousands of chapters or hundreds of megabytes import and open quickly, and Word documents with more than 10 MB of images are accepted too. The shelf no longer slows down as you add more or larger books."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "查词带出的原句更准确了：英文句子不再被句号连成一大段，同一个词出现多次时取的是你选中的那一句；在 EPUB 和 PDF 里选词会取所在段落，原句不再被截短。",
          en: "The sentence shown with a lookup is now more accurate: English sentences no longer run together across periods, and when a word appears more than once the sentence you selected is used; selecting a word in EPUB and PDF takes its paragraph, and the sentence is no longer cut short."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "复习图片挖空卡或内容较长的卡片时，底部评分栏不再被挤矮，高度和上下边距始终一致。",
          en: "The rating bar at the bottom no longer gets squeezed when reviewing image occlusion cards or long cards; its height and spacing now stay the same."
        }
      }
    ]
  },
  {
    version: "0.0.25",
    date: "2026-12-27",
    items: [
      {
        kind: "new",
        text: {
          zh: "外语「语句拆解」没列出你想知道的内容时，可以直接在原句里点词、拖选词组，或逐个点选不相邻的几个词，再点「讲解」或「看语法」请 AI 补充；只点中语法结构的一部分，也能找出完整结构。不知道该点哪里时，可以点「补充句型」检查整句。补充的内容同样可以发音、细讲和制卡，在本次打开软件期间保留。",
          en: "When Sentence analysis doesn't list what you want to know, click words in the sentence, drag over a phrase, or click several separate words, then choose Explanation or Grammar to have AI add it. Picking just part of a grammar structure is enough to find the whole one. Not sure what to pick? Find more patterns checks the entire sentence. Added items can also be played, explained in detail and turned into cards, and stay until you close the app."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "在「语句拆解」的原句中点带下划线的词时，会平滑滚动到对应条目并短暂高亮，一眼就能看到位置。",
          en: "Clicking an underlined word in Sentence analysis now scrolls smoothly to its entry and briefly highlights it, so you can spot it at a glance."
        }
      }
    ]
  },
  {
    version: "0.0.24",
    date: "2026-12-27",
    items: [
      {
        kind: "new",
        text: {
          zh: "AI 解释会先识别选中的内容类型：生僻字、词语成语、外语词句、文言诗词、概念术语、观点论述、对比辨析、原理流程、公式定理、数据解读、人物史实等，每一类用不同的组件和排列顺序。新增「词条」「搭配与辨析」「原文注释」「论证结构」四种组件。识别不对时，可在回答上方的「内容类型」里直接改，立即按新类型重做。",
          en: "AI explanations now first identify what you selected — a rare character, a word or idiom, a foreign word or sentence, classical Chinese, a concept or term, an argument, a comparison, a mechanism or process, a formula or theorem, data, people and history, and more — and each type has its own components and order. Four new components: Entry, Usage, Annotated text and Argument structure. If the type is wrong, change it under Content type above the answer to redo the explanation right away."
        }
      },
      {
        kind: "new",
        text: {
          zh: "设置 → AI 服务新增「由 AI 安排解释内容」（默认关闭）：开启后由 AI 决定每次解释讲哪几节、用哪些图示，第一段文字出现得更早，全部写完可能更慢；关闭时按内容类型使用固定版式。生僻字、外语词句和本地模型始终使用固定版式。",
          en: "New option in Settings → AI service: Let AI plan explanations (off by default). When on, the AI decides which sections and visuals each explanation uses — the first lines appear sooner, but the full answer may take longer. When off, each content type uses its fixed layout. Rare characters, foreign words and sentences, and local models always use the fixed layout."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "解释还没写完时，回答末尾会一直显示还在生成哪些内容，对应位置也会先留好，不会再误以为已经结束；生成期间下方的快捷追问按钮会暂时收起。后面的内容没能生成成功时，会提示可以重新解释。",
          en: "While an explanation is still being written, the end of the answer shows what is still coming and its place is reserved, so it no longer looks finished too early; the quick follow-up buttons are hidden while it generates. If the rest fails to generate, a note suggests running the explanation again."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "关闭思考和调整思考强度适配了更多服务与模型：官方接口和网关都会自动选用对应的写法，不允许关闭思考的模型会改用最低强度。开启思考时，强度只用于正文，图示、术语表等组件不再跟着变慢。",
          en: "Turning thinking off and changing its level now work with more services and models: the right setting is chosen automatically for official APIs and gateways, and models that cannot turn thinking off use their lowest level. When thinking is on, the level applies only to the main text, so visuals, glossaries and other components are no longer slowed down."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "AI 解释改用固定版式：各部分的位置和图示种类由软件决定，不再由 AI 随意发挥。图表里的数字必须能在原文中找到，或能由原文的数字算出，否则不显示；原文写成汉字数字、「三成」「百分之三十」等也能对上。讲字词来历、典故时，提到的书名或出处若在原文里找不到，会标明「出处由 AI 给出，未核实」。",
          en: "AI explanations now use a fixed layout: the app decides where each part goes and which visual to use instead of leaving it to the AI. Chart numbers must appear in the source text or follow from its numbers, or the chart is not shown; numbers written out in words, as fractions or as percentages also count. When an origin note mentions a book or source that is not in the text, it is marked as given by the AI and not verified."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "AI 解释和 AI 制卡明显变快：默认不再让模型先长时间思考，解释通常几秒内开始显示。外语语句拆解单独生成并自动检查，没通过才让模型思考后重做。思考模式为「自动」时，可在「设置 → AI 服务」里分别调整解释和制卡的思考强度；鼠标移到「AI 解释」「AI 制卡」等按钮上时会提前连好服务，点下去更快。",
          en: "AI explanations and AI card creation are much faster: by default the model no longer spends a long time thinking first, so explanations usually start showing within seconds. Foreign-sentence breakdowns are generated separately and checked automatically, and redone with thinking only if they fail. With Thinking mode set to Auto, you can set the thinking level for explanations and card creation separately in Settings → AI service. Hovering over AI explain, AI cards and similar buttons now pre-connects to the service so the request starts faster."
        }
      },
      {
        kind: "new",
        text: {
          zh: "手动制卡的「输入题」可以直接在题面里挖空：选中文字点「挖空」即可制卡，不必再填写下方的答案；「同题挖空」可在一张卡里放多个空。复习时按回车跳到下一个空，在最后一个空按回车核对，并逐空显示对错。",
          en: "Type-in cards you make by hand can now have blanks right in the question: select text and click Cloze, with no separate answer to fill in. Same-question cloze puts several blanks on one card. During review, Enter moves to the next blank, and Enter on the last one checks your answers blank by blank."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "AI 制卡页的「知识点与后续可补」板块重新排版：每个知识点标题加上与候选卡背面相同的浅色底，与下方建议条目清晰分层；每条知识点用细线分隔，展开解释不再带左侧竖线、改为浅底面板，解释正文里的表格补上了分隔线与表头底色，标题、列表和代码也更整齐；同时取消勾选后批量制卡，改为在每条「解释」右侧直接点「制卡」，单独为该条目补充卡片。",
          en: "The Knowledge points & follow-ups section on the AI card page has a new layout: each knowledge point heading now has the same tinted background as the back of candidate cards, clearly separating it from the suggested items below; knowledge points are separated by thin rules, expanded explanations no longer have a left vertical bar and use a light panel instead, tables in explanations now have grid lines and a shaded header, and headings, lists and code are tidier. Multi-select batch card creation has been replaced by a Make card button right next to Explain on each item, so you can add cards for one item at a time."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "手动制卡时，相似卡检查提示的样式已优化。",
          en: "Improved the styling of the similar-card warning shown while making a card by hand."
        }
      }
    ]
  },
  {
    version: "0.0.23",
    date: "2026-12-26",
    items: [
      {
        kind: "fixed",
        text: {
          zh: "修复在设置 → AI 服务中切换服务提供商后再切回、之前填写的服务地址和模型名被还原的问题：现在每个服务会记住自己的服务地址和模型名，切回时自动恢复；切换前刚修改但未点「保存配置」的内容也会保留。本地模型的连接测试显示正常后，红色的「地址缺少 /v1 后缀」提示不再显示；修改地址后未验证时才重新提示。",
          en: "Fixed the service address and model name being reset when you switch to another provider in Settings → AI service and switch back: each provider now remembers its own address and model and restores them automatically, including edits made just before switching without saving. Also, a successful connection test for a local model no longer keeps showing the red “URL lacks the /v1 suffix” notice; it returns only after you change the address again."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "设置 → AI 服务的供应商选项不再在名称里附带括号说明，也不会预填默认模型（CoreCode 与硅基流动的模型名框会提示「推荐 DeepSeek-V4.1-Flash 或更强」）。",
          en: "Provider options in Settings → AI service no longer carry parenthetical notes in their names, and they no longer prefill a default model (for CoreCode and SiliconFlow the model field suggests DeepSeek-V4.1-Flash or a stronger model). "
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复阅读时打开词典，正文先闪到左侧再移回来的问题。",
          en: "Fixed the text jumping to the left and sliding back when opening the dictionary while reading, and the whole window sometimes staying shifted left with a large blank area on the right."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "所有左右侧边栏（阅读与摘录页的左侧栏、制卡台、侧边词典、卡片详情）现在使用同一套展开与收起动效，并随皮肤变化；词典和卡片详情收起时也有了过渡。",
          en: "All side panels (the left sidebar in reading and extracts, the card workbench, the side dictionary and card details) now open and close with the same motion, which follows the current skin. The dictionary and card details now animate when closing too."
        }
      },
      {
        kind: "new",
        text: {
          zh: "支持直接导入 MDict 词典（.mdx / .mdd），可一次导入整个词典文件夹。阅读时选词展开的侧边词典会列出各部词典的释义、例句、音标、发音和图片，日语词可用汉字或假名查，也能反查释义里含有所选文字的词。",
          en: "You can now import MDict dictionaries (.mdx / .mdd), including a whole folder at once. The side dictionary that opens when you select a word while reading lists definitions, examples, phonetics, audio and images from each one. Japanese words can be found by kanji or kana, and reverse lookup finds words whose definitions contain the selection."
        }
      },
      {
        kind: "new",
        text: {
          zh: "阅读工具栏新增「词典」按钮，不选文字也能直接输入查词。",
          en: "A new Dictionary button in the reading toolbar lets you type a word to look up."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "侧边词典重新排版：词典与语言选择合并为一行，发音按钮始终可用（先播放词典录音，没有则用已配置的朗读服务，再用系统语音）。查词时不再需要逐项勾选：到「设置 → 词典与查词 → 查词面板」选好显示内容和候选卡片即可，右侧用你安装的词典即时预览，还能为每种语言单独设置。释义、例句、近义词、反义词、词源和图片都可以逐条点选，点几条就分别制作几组卡片，再点一次取消；例句自带发音时会一并放进卡片。词典配图可以裁剪，也可以转为图片挖空卡片。候选卡片新增例句填空、汉字写假名、反义词、词源、看图说词等，并可选用 AI 制作近义辨析、常用搭配和情景造句卡片。",
          en: "The side dictionary has a new layout: dictionaries and language now share one row, and the pronunciation button is always available (dictionary recording first, then your speech service, then the system voice). You no longer tick items during a lookup: choose what to show and which cards to offer in Settings → Dictionary & lookup → Lookup panel, with a live preview from your own dictionaries and separate choices per language. Definitions, examples, synonyms, antonyms, etymology and images can each be clicked: every item you select gets its own cards, and clicking again removes them. Examples that come with audio keep it on the card. Dictionary images can be cropped or turned into image-occlusion cards. New card types include example cloze, kanji to kana, antonyms, etymology and image cards, plus optional AI cards for synonym contrast, collocations and new contexts."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复开启自动发音后部分卡片不自动发音的问题：现在只要卡片当前这一面带有发音按钮，出现或翻面时就会自动播放，不再只限于从词典制作的单词卡；同一面有多个发音按钮时播放第一个。",
          en: "Fixed some cards staying silent with auto-pronounce on: any card with a pronunciation button on the side being shown now plays automatically when it appears or is flipped, not just vocabulary cards made from the dictionary. If a side has several pronunciation buttons, the first one plays."
        }
      }
    ]
  },
  {
    version: "0.0.22",
    date: "2026-12-25",
    items: [
      {
        kind: "improved",
        text: {
          zh: "外语单词与语句拆解生成的卡片采用了新的题头与题面：卡片顶部直接写明语言和考查方向，例如「释义 → 英语」「英语 → 释义」「听音 → 英语 · 释义」；题面只显示要回答的内容，不再夹带「释义：」「拼写：」「请回忆…」这类提示语句。已有卡片无需重新制作，打开时会自动按新样式显示，编辑时仍按原本的文字修改。背面统一带读音与发音按钮；日语卡片即使词典把假名写在音标栏，也会按读音显示，每个卡型的背面都能看到假名；挖空题的释义提示单独以小字显示。",
          en: "Foreign-language vocabulary cards and sentence-analysis cards now use a new header and front: the top of the card states the language and what you need to recall, such as “Meaning → English,” “English → Meaning,” and “Listening → English · Meaning,” while the front shows only the content to answer, without lines like “Meaning:”, “Spelling:”, or “Please recall…”. Cards you already have do not need to be recreated — they appear in the new form automatically, and editing still changes their original text. The back always includes the reading and a pronunciation button; Japanese cards show kana as a reading even when the dictionary stores it in the phonetic field, so every card type shows kana on the back, and cloze hints appear separately in small text."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "制卡台候选卡片重新排版：每张卡分为题头、正面、背面与操作区，正面和背面各有小字标注，背面垫浅底以便区分；已被接受的卡片会收成一行，只显示题头与题面，把位置让给还没处理的卡片。词典面板、对比卡与重新生成弹窗也采用同一卡面。现在每次重新制卡都会用新一批候选替换上一批并回到列表顶部，不再越叠越长；在同一原句里已经接受过的卡片，切换到别的词再切换回来仍会标为已接受，连点「接受」也只会加入一张。",
          en: "Candidate cards in the card workbench have a new layout: each card is split into a header, front, back, and actions, with small labels marking the front and back and a light background behind the back; accepted cards in the list collapse into a single row showing only their header and front, leaving room for cards you have not handled yet. The dictionary panel, comparison cards, and regenerate dialog use the same card face. Each new card generation now replaces the previous candidates and scrolls back to the top instead of piling up; cards you already accepted from the same original sentence stay marked as accepted when you switch to another word and back, and clicking Accept repeatedly only adds one card."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复制卡台的几处并发问题：连续点击不同词语或不同句子制卡时只保留最后一次的结果，先前还在查询或核对中的候选不会随后覆盖新列表；AI 制卡还在生成时改用本地制卡，迟到的 AI 候选也不会盖掉新候选；只显示发音按钮的听音卡不再被相似卡提醒误判为彼此相似。",
          en: "Fixed several concurrency issues in the card workbench: when you generate cards for different words or sentences in quick succession, only the latest result is kept and earlier lookups or checks no longer overwrite the new list; starting local card creation while AI card generation is still running no longer lets the late AI result replace the new candidates; and listening cards whose front contains only a pronunciation button are no longer flagged as similar to each other."
        }
      }
    ]
  },
  {
    version: "0.0.21",
    date: "2026-12-24",
    items: [
      {
        kind: "improved",
        text: {
          zh: "外语语句拆解现在支持对照本地词典核对词语的原形和读音，核对结果与词典查词保持一致：词条显示并朗读原形；原形被词典改正或读音与词典不同时会明确提示，词典未收录的词语会标注「未经词典核对」，制卡和复制也使用核对后的写法。日语词语另外会显示句中变形、变化过程与同一词的另一种写法，带送假名的词按假名朗读；词典查词中的日语还原也改用同一套规则。",
          en: "Foreign-language sentence analysis now supports checking words against your local dictionaries, so base forms and readings agree with dictionary lookup: each entry shows and pronounces the base form, when the dictionary corrects a base form or gives a different reading the app says so, words not found in the dictionary are marked as unchecked, and card creation and copying use the checked forms. For Japanese words, the form used in the sentence also gets its own reading, pronunciation and change sequence, an alternative spelling of the same word is noted, words written with okurigana are pronounced from their kana reading, and dictionary lookup uses the same conjugation rules."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复日语语句拆解把一词多读的词语误判为读音不符的问题：日语词典现在会保留词条的全部读音，「開く」同时收录「ひらく」和「あく」，句子里读作「あいた」的「開いた」不再提示请核对。已经安装的日语词典需要重新下载或导入一次才会生效。",
          en: "Fixed Japanese sentence analysis wrongly flagging words that have more than one reading: Japanese dictionaries now keep every reading of an entry, so 開く stores both ひらく and あく and a correct reading such as あいた for 開いた is no longer flagged. Japanese dictionaries you have already installed need to be downloaded or imported once more for this to take effect."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "外语解释中，AI 不再在语句拆解之外重复写出整句译文，原句译文统一显示在语句拆解组件内；语句拆解组件现在总是显示在朗读组件下方、AI 回答的最前面，正文与其余内容依次排在后面。",
          en: "In foreign-language explanations, AI no longer repeats the full-sentence translation outside the sentence analysis component, so the translation appears once inside it; sentence analysis is now always shown right below the reading component at the top of the AI response, with the rest of the explanation following below."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复朗读组件中英文人名缩写的句点被错误当作断句句号的问题：遇到「Mr.」「Mrs.」「Ms.」「Dr.」「Prof.」等称谓、「J. R. R. Tolkien」这类人名首字母，以及「No. 5」「Fig. 2」这类编号缩写时，原本会被从缩写处拆成多行、逐句朗读时在句中停顿；现在会作为同一句连续显示并朗读。中文和日文等其他语言的分句保持不变。",
          en: "Fixed English abbreviations being mistaken for the end of a sentence in the reading-aloud component: honorifics like “Mr.,” “Mrs.,” “Ms.,” “Dr.,” and “Prof.,” name initials like “J. R. R. Tolkien,” and numbered abbreviations such as “No. 5” and “Fig. 2” no longer split a sentence across lines or pause playback mid-sentence; they now stay in one sentence for display and playback. Sentence splitting in Chinese, Japanese, and other languages is unchanged."
        }
      }
    ]
  },
  {
    version: "0.0.20",
    date: "2026-12-24",
    items: [
      {
        kind: "fixed",
        text: {
          zh: "修复 v0.0.18 和 v0.0.19 在 Apple 芯片（M 系列）的 Mac 上一启动就闪退的问题。受影响的用户请从下载页重新下载安装，原有学习数据不受影响。",
          en: "Fixed v0.0.18 and v0.0.19 crashing on launch on Macs with Apple silicon (M-series). If you are affected, please download and install the app again; your study data is not affected."
        }
      }
    ]
  },
  {
    version: "0.0.19",
    date: "2026-12-23",
    items: [
      {
        kind: "new",
        text: {
          zh: "制卡台新增「输入题」，取代原来的「翻转问答」：正面写问题，背面写要求输入的内容。复习时会自动出现输入框，输入后按回车核对，软件会标出差异并给出评分建议，再按一次回车采纳建议，也可以按 1–4 自己改判。以前做过的翻转卡照常复习。词典与外语查词新增「看释义输入」「听发音输入」「原句输入」三种候选卡，与原有四种共七种，语句拆解的搭配也多一张输入题；AI 制卡在内容需要逐字准确，或你在设置里勾选了「需要练习拼写的语言」时，也会生成输入题，候选草稿可在问答题和输入题之间切换。词典入口统一改称「词典卡片」。",
          en: "The card workbench now offers typed-answer cards in place of reversed Q&A: write the question on the front and the required answer on the back. During review an input box appears automatically; type your answer and press Enter to check it, and the app highlights differences and suggests a rating that you accept with Enter or override with 1–4. Cards made earlier as reversed Q&A keep working as before. Dictionary and foreign-language lookup also adds three typed-answer forms — type from the definition, type what you hear, and fill the blank in the original sentence — for seven candidate forms in total, and sentence analysis adds a typed-answer card for collocations. AI card creation produces typed-answer cards when accuracy matters word for word or when you select languages to practice spelling for in Settings, and drafts can switch between Q&A and typed answers. Dictionary entries are now labelled Dictionary cards."
        }
      },
      {
        kind: "new",
        text: {
          zh: "AI 解释新增「人物名牌」。选中文本或追问谈到真实人物时，解释会显示人物的母语本名与发音，并补充通行译名、原文写法，以及有用的英语名、出生名或其他常用名；有肖像时会一并展示，也可以放大查看原图。本名优先采用知识全谱中收录的写法；未收录时，才使用 AI 给出的写法并明确标注。正文仍保留原文中的译名与人名，不改写引文。",
          en: "AI explanations now include person nameplates. When selected text or a follow-up asks about real people, the explanation shows each person's native-language name and pronunciation, along with the common translated name, how it was written in the source, and useful English, birth or other familiar names. When a portrait is available, it appears too and can be opened at full size. Native names use spellings from the knowledge atlas first; only when the atlas has no spelling does the app use one supplied by AI, and it labels that spelling as unverified. The explanation keeps the translated name and wording used in the source and does not rewrite quotations."
        }
      },
      {
        kind: "new",
        text: {
          zh: "设置 → 发音与朗读新增「各语言的模型与音色」。可以为不同语言分别选择语音服务、模型和音色，朗读或试听该语言时自动使用；未添加的语言继续使用默认服务，模型与音色留空时沿用该服务自己的设置。每条规则都可以单独测试或移除，系统语音也可指定该语言使用的语音。",
          en: "Settings → Pronunciation & speech now includes “Model and voice per language.” You can choose a speech service, model, and voice for different languages, and they apply automatically when reading or previewing that language. Languages you don’t add keep using the default service, and blank model or voice fields use that service’s own settings. Each rule can be tested or removed independently, and system speech can target a specific voice for that language."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "人物信息的呈现也做了整理：发音尽量遵循人物本来使用的语言与口音；同一回答及后续追问中，同一人只出现一个名牌；名牌肖像与其他配图重复时不会显示两次。缺少本名、语音或肖像时只展示已有内容；简明解读中不展示未经核对的写法，离线时仍可使用已收录的数据。",
          en: "Person details are also presented more cleanly: pronunciation follows the person's own language and accent whenever possible, each person gets only one nameplate across an explanation and its follow-ups, and a portrait is not shown twice when it also appears as another illustration. If a native name, voice or portrait is unavailable, only the details that are available are shown. Brief explanations omit unverified spellings, and locally stored data remains available offline."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "设置页重新整理了布局与视觉。",
          en: "The settings page has a refreshed layout and visual design."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复升级到 v0.0.18 后，检查更新总是提示「网络连接失败或更新服务暂不可用」的问题。现在 GitHub 与 CNB 的更新检查都能正常完成；其中一个来源暂时不可用时，另一个来源仍可独立完成检查。",
          en: "Fixed update checks always reporting a network failure after upgrading to v0.0.18. Checks now complete normally for both GitHub and CNB, and either source can still check for updates independently when the other is unavailable."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "制卡台的手动制卡更顺手：问答题和输入题现在也能像填空题一样，直接插入图片、音频，或把选中的文字变成发音按钮；切换题型时内容会按页签方向轻微滑入，输入框在雨林皮肤下统一为圆角描边样式（浅色和深色都适用），输入题的「Aa」按钮与答案框对齐，填空题的工具行在窄窗口中自动换行。空字段的占位提示也正常显示。",
          en: "Manual card creation in the workbench is smoother: Q&A and typed-answer cards can now insert images and audio, or turn selected text into a pronunciation button, just like cloze cards; switching card types slides the content slightly in the direction of the tabs, inputs use matching rounded outlines in the Rainforest skin in both light and dark modes, the typed-answer “Aa” button lines up with the answer box, and the cloze toolbar wraps cleanly in narrow windows. Placeholder hints in empty fields now display properly."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复在制卡台选择要插入的图片或音频文件后，文件没有出现在题面、答案或填空文本中的问题。",
          en: "Fixed choosing an image or audio file to insert in the card workbench not adding the file to the question, answer, or cloze text."
        }
      }
    ]
  },
  {
    version: "0.0.18",
    date: "2026-12-22",
    items: [
      {
        kind: "new",
        text: {
          zh: "单词和短句的发音现在可以直接嵌在卡片、摘录和笔记正文里：文字旁会出现一个带喇叭图标的播放按钮，点一下即可朗读，候选卡上就能先试听。接受卡片或保存内容后，发音会自动保存为本地音频，离线复习、清理缓存后依然可以播放；词典候选卡、AI 制卡和 AI 解释都已统一支持。",
          en: "Pronunciation for words and short phrases can now sit directly inside card, extract and note text: a speaker button appears beside the text and plays it with one click, so you can preview it right on candidate cards. When a card is accepted or content is saved, the pronunciation is stored as local audio and still plays offline or after clearing caches. Dictionary candidate cards, AI card generation and AI explanations all use the same inline button."
        }
      },
      {
        kind: "new",
        text: {
          zh: "所有长期保存内容的编辑处都能插入图片和音频：在编辑器工具栏可以选择本地图片或音频文件，也可以朗读选中的文字直接生成发音按钮；支持粘贴或拖入图片、音频文件，粘贴的图片会自动保存到本地。填空题和批注也提供同样的插入、粘贴与试听预览。为避免破坏内容，填空题不允许把图片或发音按钮选作挖空范围。",
          en: "Every editor for content you keep now supports inserting images and audio: use the editor toolbar to choose a local image or audio file, or turn selected text into a playable pronunciation button; you can also paste or drop image and audio files, and pasted images are saved locally. Cloze fields and annotations offer the same insertion, pasting and preview. To keep content intact, cloze deletion cannot be applied to an image or a pronunciation button."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "导出到 Anki 时，卡片中的发音音频会一并导出到 media 文件夹，并在 Anki 中作为声音播放；尚未保存为本地音频的发音会转为文字并写入跳过说明，方便核对。",
          en: "When exporting to Anki, pronunciation audio attached to cards is copied into the media folder and plays as sound in Anki; pronunciations not yet stored locally are exported as text and listed in the warnings for review."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复删除书籍后，卡片里引用的图片或音频在备份恢复后丢失的问题：被现有卡片、摘录、批注或日记引用的媒体，即使原书已删除，也会随备份保留并能在恢复后继续显示和播放。在线词典的真人发音也改为先保存到本地再播放，不再依赖网络地址，清理缓存或断网后复习仍可正常使用。",
          en: "Fixed images and audio referenced by cards going missing after deleting a book and restoring from backup: media referenced by existing cards, extracts, annotations or journal entries is now kept in backups and still displays and plays after restore, even when the source book has been deleted. Recorded dictionary audio is now saved locally before playback instead of streaming from a remote address, so review keeps working after clearing caches or going offline."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复部分词典查词结果不显示发音按钮、无法播放发音的问题。现在只要词典的“发音”字段已开启，单词和词组旁都会显示朗读按钮；有真人音频时优先播放，没有时则自动使用发音设置中的语音服务，并在服务不可用时回退到系统语音。",
          en: "Fixed some dictionary lookup results missing the pronunciation button and audio playback. When the dictionary’s Audio field is enabled, words and phrases now always show a pronunciation button: recorded audio plays when available; otherwise the app uses the speech service configured in Pronunciation settings and falls back to system speech when that service is unavailable."
        }
      },
      {
        kind: "new",
        text: {
          zh: "发音设置新增「自定义接口」，可接入两类服务：OpenAI 兼容的同步 TTS 服务，以及通过“提交任务 → 轮询状态 → 读取音频”工作的 HTTP 异步任务 TTS 服务。设置页只提供通用配置：由你自行填写服务地址、可选的模型与音色，并提供符合目标服务的任务协议；保存后若协议声明了音色列表接口，即可加载音色、筛选选择或继续手工填写。访问令牌由系统密钥库加密保存，合成失败时自动回退系统语音。软件不会下载模型或启动外部程序，也不内置特定服务预设；接入哪种服务、文字发送到何处以及服务是否离线，由你配置的服务地址和任务协议决定。",
          en: "Pronunciation settings now include Custom interfaces for two kinds of services: OpenAI-compatible synchronous TTS services and HTTP asynchronous task TTS services that submit a job, poll its status and then retrieve the audio. The settings page provides a generic configuration: enter the service URL, optional model and voice, and the task protocol used by the target service. Once saved, if the protocol declares a voice-list endpoint, you can load voices, filter and select them, or continue entering a voice manually. Access tokens are encrypted in the system keychain, and synthesis failures automatically fall back to system speech. The app does not download models or launch external programs or include named service presets. Which service is used, where text is sent and whether the service runs offline are determined by the service URL and task protocol you configure."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "词典查词后的制卡流程改为可直接预览、编辑和逐张接受的候选卡：释义下方会直接展示四种卡片内容（中→外、外→中、听音、原句挖空），不再需要先勾选卡型再一键批量制卡。每张卡都可先查看题面与答案，当场修改后单独接受并加入复习队列；词典查词面板会保持打开，便于继续处理。词典查词面板也做了紧凑化调整：移除顶部重复的待查词，并将语言选项收为词条拼写右侧的下拉选单。释义与候选卡之间新增了分隔线，便于区分词典释义和制卡区域。候选卡上多余的质检提示也已隐藏。",
          en: "The dictionary lookup card workflow now shows four candidate card forms—Chinese-to-foreign, foreign-to-Chinese, listening and sentence cloze—directly below the definition. You can inspect each card’s question and answer, edit it in place, and accept it individually into the review queue without first selecting card types and generating a batch. The dictionary lookup panel stays open so you can continue with the remaining cards. The dictionary lookup panel is also more compact. The repeated word at the top has been removed, and language options now sit in a dropdown beside the word. A divider now separates definitions from candidate cards, making the two areas easier to tell apart. Redundant quality-check badges are also hidden on candidate cards."
        }
      },
      {
        kind: "new",
        text: {
          zh: "发音与朗读现已支持 AI 解释、AI 制卡和词典：可朗读整句、单词、拖选片段或多段组合，并按语言记住默认口音与语速。除离线可用的系统语音外，还可使用 Gemini、Azure、OpenAI / 兼容服务、Google Cloud、ElevenLabs、豆包 Seed TTS 3.0、阿里云百炼 Qwen TTS 和阶跃星辰 StepAudio 3；云端失败时会自动回退系统语音。",
          en: "Pronunciation and read-aloud now work in AI explanations, AI card generation and dictionary lookups: play a sentence, a word, a selected passage or a combined set of passages, with the default accent and speed remembered for each language. In addition to offline system speech, you can use Gemini, Azure, OpenAI / compatible services, Google Cloud, ElevenLabs, Doubao Seed TTS 3.0, Alibaba Cloud Qwen TTS and StepFun StepAudio 3; cloud failures automatically fall back to system speech."
        }
      },
      {
        kind: "new",
        text: {
          zh: "发音设置按「国际 / 国内」整理服务，音色留空时会按语言、口音和性别自动选择。每个服务都提供对应的 API Key 获取入口。",
          en: "Speech settings group international and China services and choose a voice by language, accent and gender when left blank. Every service includes a link to its API key page."
        }
      },
      {
        kind: "new",
        text: {
          zh: "制卡可以附带发音：AI 制卡会把同一段朗读音频附到每张接受卡片的背面，手动制卡则加到题面。音频固化后随书籍资产一起备份，清理临时缓存不会删除卡片上的发音，离线复习也能播放。",
          en: "Cards can now carry pronunciation audio: AI card generation attaches the same clip to the back of every accepted card, while manual cards add it to the front. Pinned audio is backed up with book assets, survives cache clearing, and plays offline during review."
        }
      },
      {
        kind: "new",
        text: {
          zh: "软件更新现在同时支持 GitHub 和 CNB 两个来源。新增 CNB 是为了让无法访问 GitHub 的用户也能顺利获取更新：每次检查会先选出最新的正式版本，再从当前可用的来源中自动选择更快的线路。一个来源暂时无法访问时，另一个来源仍可独立完成检查和下载。",
          en: "App updates now support both GitHub and CNB. CNB gives users who cannot access GitHub another way to receive updates: each check chooses the newest stable release first, then automatically selects the faster available source. If one source is temporarily unavailable, the other can still complete both checks and downloads."
        }
      },
      {
        kind: "new",
        text: {
          zh: "发音按钮现在可以复制，也可以修改按钮上的文字：在朗读选区弹出的工具条中点「复制」，就能把这段发音作为按钮粘贴到卡片、摘录、日记等编辑处（云端语音不可用时，较短的文本会生成可离线朗读的按钮）；编辑时右键发音按钮可修改文字或复制，卡片、摘录等读态中右键或长按按钮也可复制。修改文字只改变按钮上显示的内容，不影响实际朗读和重新生成发音所用的原文；把含发音按钮的纯文本粘贴到编辑器时，按钮会自动还原为可点击的发音按钮，其余文字按原样保留。",
          en: "Pronunciation buttons can now be copied and given custom text: click Copy in the toolbar that appears when text is selected for read-aloud to paste the pronunciation as a button into cards, extracts, journal entries and other editors (when cloud speech is unavailable, short text produces a button that can be read offline); while editing, right-click a pronunciation button to change its text or copy it, and in read-only cards and extracts, right-click or long-press a button to copy it. Changing the text only changes what the button displays; it does not affect what is actually spoken or the source used to regenerate pronunciation. Pasting plain text containing a pronunciation button into an editor restores the button as clickable while keeping all other text as-is."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复填空题中已有发音按钮显示为一长串地址代码的问题：手动制卡的填空题以及复习、浏览卡面编辑填空题时，发音按钮现在直接显示为可点击的播放按钮，本机图片直接显示为图片，语音块也显示为播放按钮，不再出现单独的预览框。填空题原文保持逐字不变，编辑不会改写挖空语法、反斜杠、空行、列表符号或链接，远程图片保持原文且不会在编辑时加载；输入后立即失焦或按 Esc 也不会丢失最后一次输入。",
          en: "Fixed existing pronunciation buttons appearing as long address code in cloze fields: in the manual card form and when editing cloze cards in review or the card browser, pronunciation buttons now appear directly as clickable play buttons, local images appear inline, and speech blocks appear as play buttons, with no separate preview box. Cloze source text is kept verbatim: editing no longer rewrites cloze syntax, backslashes, blank lines, list markers or links, remote images remain as text and are not loaded while editing, and blurring or pressing Esc right after typing no longer loses the last input."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "卡片和摘录的各类列表与摘要（队列、相似卡片提示、辨析候选、难点处理、删除确认等）不再露出音频地址或图片路径：发音按钮显示为「🔊 文字」，本机图片显示为「🖼 说明」。摘录详情以及图片遮挡卡的题面、答案也改为正常排版显示，加粗、列表、链接等格式可以正确呈现，其中的发音按钮可以直接点击播放。",
          en: "Card and extract lists and summaries (queues, similar-card hints, disambiguation candidates, leech handling, delete confirmations and more) no longer expose audio addresses or image paths: pronunciation buttons show as \"🔊 text\" and local images as \"🖼 description\". Extract details and the question and answer text of image-occlusion cards now render with normal formatting—bold, lists and links display properly, and pronunciation buttons inside them can be clicked to play."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复发音按钮的几个细节问题：按钮文字含有方括号时也能正确识别、显示和复制；在批注预览、填空题编辑等位置操作发音按钮的改文字或复制浮层时，不再误触发保存或退出编辑；正文中按钮文字与同一行文字的垂直对齐也已修正。",
          en: "Fixed several pronunciation-button details: labels containing square brackets are now recognized, displayed and copied correctly; using a pronunciation button's rename or copy popover inside annotation previews, cloze editing and similar places no longer triggers an unintended save or exit; and inline button text is now vertically aligned with the text on the same line."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复复习自动发音与卡片上已保存的发音不一致的问题：开启自动发音后，卡片里已经保存了该单词的发音时，会直接播放这段已保存的音频，不再按当前选择的音色重新朗读，切换音色后旧卡片仍保持原来的声音；只有卡片没有保存发音或音频文件缺失时，才按当前音色即时朗读。切换音色后，同一次运行期间新制作的卡片也会使用新音色，不再复用旧音色生成的音频。",
          en: "Fixed review auto-speak not matching the pronunciation saved on the card: with auto-speak on, if a card already has a saved pronunciation clip for the word, that clip now plays instead of being re-synthesized with the currently selected voice, so older cards keep their original sound after you switch voices; only cards with no saved pronunciation, or whose audio file is missing, are synthesized on the fly with the current voice. After switching voices, cards created in the same session now use the new voice instead of reusing audio synthesized with the previous voice."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复同一单词生成的多张卡片（中→外、外→中、听音、原句挖空）在开启「同源卡延后」后仍连续出现的问题。现在，同一个单词的卡片无论在词典查词还是独立制卡台中制作，都会按单词归为同源组，同一学习日只放行其中一张；同一段摘录中的不同单词不再互相占用名额，同一单词在别处再次制卡时也仍归为同组。此前未走完学习步而遗留的卡片现在也计入延后名额：当天已经评过的卡片照常出现，不打断当前学习步；组内会优先放行到期复习卡和遗留的学习卡，新卡往后排。此修复对已有卡片立即生效，无需重新制卡或修改设置。",
          en: "Fixed cards made for the same word (Chinese-to-foreign, foreign-to-Chinese, listening and sentence cloze) still appearing back to back even with Sibling burying turned on. Cards for the same word now count as siblings wherever they were created, whether from a dictionary lookup or the standalone card workbench, so only one form of a word is shown per study day; different words from the same excerpt no longer take up each other's slot, and making another card for the same word elsewhere keeps it in the same group. Unfinished learning-step cards left over from previous days now also count toward the daily limit: cards already reviewed today still appear so the current learning step is not interrupted, and overdue review cards and leftover learning cards are shown before new cards. The fix applies immediately to existing cards—no need to recreate cards or change settings."
        }
      },
      {
        kind: "new",
        text: {
          zh: "选中外语句子（不是单词或很短的词组）使用 AI 解释时，回答中会加入「语句拆解」：把原句拆成值得学的词语、搭配和句型，逐项列出读音、词性、在本句中的意思等信息；句型还会给出接续方式和变形过程，需要时标出容易用错的地方。每个条目旁都有发音按钮，点击即可朗读。点击上方原句里对应的片段可以定位到该项说明；只保留能在原句中定位到的条目，原句也必须来自你选中的文字或追问，AI 自己补写的句子或条目不会显示；生成过程中已写完的条目会先显示。一次选中多句时，优先只拆最值得学的 1–2 句；追问里问到结构或语法时同样会给出。",
          en: "When you select a foreign-language sentence (not a single word or a very short phrase) for AI explanation, the answer now includes a Sentence analysis block: the sentence is broken down into useful words, collocations and patterns, listing each item's reading, part of speech and meaning in this sentence where available; patterns also show how they connect and inflect, with a note on common mistakes when relevant. Every item has a pronunciation button that plays it aloud. Click a segment of the original sentence to jump to its explanation; only items that can be located in the sentence are kept, and the sentence must come from your selection or follow-up question, so sentences or items invented by AI are not shown; completed items appear while the rest is still being generated. When several sentences are selected, it prioritizes analyzing only the one or two most useful; it is also produced when a follow-up asks about structure or grammar."
        }
      },
      {
        kind: "new",
        text: {
          zh: "语句拆解中的每一项都可以直接生成为候选卡，不需要再次调用 AI：词语生成中→外、外→中、听音和原句挖空四张卡（原句没有剩余文字可作线索时不出挖空卡），搭配生成中→外、外→中与原句挖空，句型生成看句型说意思、看意思说句型、原句挖空，有接续说明时再加一张接续卡。可以单项制卡，也可以勾选多项一起制卡，候选会追加到制卡候选列表，由你逐张确认后加入复习队列。词语的释义只采用它在本句中的意思，读音优先取本地词典；查不到同词形的词典条目时，AI 给出的读音会标注「未经词典核对」，日语中词典读音与 AI 读音不一致时也会提示核对。易错提醒和细讲中的说明文字不会进入基础卡。同一词语、搭配或句型的卡片会归为同源组，配合「同源卡延后」按学习日错开出现。",
          en: "Every item in Sentence analysis can be turned into candidate cards locally without calling AI again: words produce Chinese-to-foreign, foreign-to-Chinese, listening and sentence-cloze cards (the cloze card is omitted when no clue remains in the sentence); collocations produce Chinese-to-foreign, foreign-to-Chinese and sentence-cloze cards; patterns produce pattern-to-meaning, meaning-to-pattern and sentence-cloze cards, plus a connection card when a connection rule is given. You can make cards for one item or select several items at once; candidates are appended to the card draft list for you to review and accept into the review queue one by one. Word meanings use only the sense in this sentence, and readings prefer the local dictionary; when no dictionary entry with the same word form is found, an AI-provided reading is marked as not checked against a dictionary, and for Japanese a reading that differs from the dictionary is also flagged for review. Mistake notes and explanatory text in details never enter base cards. Cards for the same word, collocation or pattern are grouped as siblings so Sibling burying can space them across study days."
        }
      },
      {
        kind: "new",
        text: {
          zh: "语句拆解中的每一项都可以按需「细讲」：点开后才请求 AI，列出换个说法、容易混淆、这里为什么用它和使用场合；没有可靠内容的栏目不会显示，结果在本次会话内缓存，再次展开不重复请求。每个替换说法旁都有发音按钮，有读音时一并显示；原句说法与换用后的简短对照齐全且确有不同时，会用「原句说法 / 换用后」两栏呈现。可以点「继续追问」把该条目和原句带到追问框，也可以把有明确差别的说法直接做成辨析卡——一张卡只考一个差别，说明文字不会进入卡面；辨析卡也会与同一词语、搭配或句型的其他卡片归为同源组。",
          en: "Each item in Sentence analysis can be explained in detail on demand: click Details to request AI for other ways to say it, easily confused expressions, why it is used here and when to use it; sections without reliable content are hidden, and results are cached for the session so reopening does not request again. Each alternative has a pronunciation button and shows its reading when available; when the short notes for the original and the replacement are both present and differ, they appear as an In the sentence / If replaced comparison. Use Ask more to carry the item and sentence into the follow-up box, or make contrast cards from expressions with a clear difference—each card tests one difference, and explanatory notes never enter the card; contrast cards are also grouped as siblings with other cards for the same word, collocation or pattern."
        }
      },
      {
        kind: "new",
        text: {
          zh: "在 AI 解释的回答里选中一段外语（不超过 200 字），选区工具条上方会多出一行：左侧是发音按钮，点一下即可朗读；右侧显示读音、所选文字或「查读音」入口。读音先查本地词典（查到原形时会一并标出）；查不到时，日语中含汉字的文字、中文以及其它语言的单词和短词组可以点「查读音」再请 AI 给出，结果在本次会话内缓存，不会自动请求 AI。纯汉字的词不会仅凭字形判断：会结合所在位置的语言标注、是否出现在原文里以及是否在引号内来判断是否为外语，中文说明文字一般不会出现这一行。",
          en: "Select a foreign-language passage (up to 200 characters) in an AI explanation and an extra row appears above the selection toolbar: a pronunciation button on the left plays it aloud, and the right side shows the reading, the selected text or a Get reading entry. The reading is looked up in the local dictionary first (with the base form shown when matched); if not found, Japanese text containing kanji, Chinese, and single words or short phrases in other languages offer Get reading to ask AI, with results cached for the session and no automatic AI request. Pure Han-character words are not judged by script alone: they are identified as foreign or native using the language tag at that position, whether they appear in the source sentence and whether they are inside quotation marks, so Chinese explanation text generally does not show this row."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "外语句子在「自动」解释模式下现在使用普通解释，以便生成语句拆解；手动选择「简明解读」时行为不变，也不会生成语句拆解。原有的「句子拆解」仍保留给母语长句，要求生成语句拆解时不再同时要求「句子拆解」。",
          en: "Foreign-language sentences now use the standard explanation in Automatic mode so sentence analysis can be generated; choosing Concise interpretation manually works as before and does not produce sentence analysis. The existing Sentence breakdown component remains for long passages in your native language, and when sentence analysis is requested, Sentence breakdown is no longer requested alongside it."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复 AI 解释中的发音按钮有时显示为一长串地址源码的问题：模型把空格直接写进朗读地址时，现在会自动修正为可用的发音按钮；提示词也要求地址中的空格改用 %20 书写。",
          en: "Fixed pronunciation buttons in AI explanations sometimes showing as a long stretch of raw address code: when a model writes spaces directly into a read-aloud address, it is now corrected into a working pronunciation button; the prompt also asks for spaces in addresses to be written as %20."
        }
      }
    ]
  },
  {
    version: "0.0.17",
    date: "2026-12-13",
    items: [
      {
        kind: "fixed",
        text: {
          zh: "修复 AI 制卡与 AI 解释会互相覆盖的问题：同时使用或并行生成时，两边已生成的内容都会保留；停止或重跑其中一项，也不会中断或清空另一项。",
          en: "Fixed AI card generation and AI explanations overwriting each other: when used together or generated in parallel, both results are kept, and stopping or rerunning one no longer interrupts or clears the other."
        }
      },
      {
        kind: "new",
        text: {
          zh: "结构全景默认按作者实际的论述结构组织，不再照搬目录：一个论述单元可以横跨好几章，也可以是原文中相隔很远的部分，篇幅不再被均匀切开。",
          en: "The structure atlas now follows the author's actual line of argument instead of the table of contents: one argumentative unit can span several chapters or distant parts of the text, and length is no longer split evenly."
        }
      },
      {
        kind: "new",
        text: {
          zh: "只要两段原文之间确实存在论证、反驳、让步、限定等关系，无论它们属于哪一章、相隔多远，都会在结构全景里连出来；点一下连线，就能看到两端引用的原文并跳到原处。",
          en: "Wherever two passages genuinely stand in a relation such as support, rebuttal, concession or qualification, the atlas draws it no matter which chapter they belong to or how far apart they are; click a link to see the quoted original text and jump to it."
        }
      },
      {
        kind: "new",
        text: {
          zh: "关系新增「让步」和「限定」：前者表示承认对方某一点成立，后者表示修正或收窄先前的说法。",
          en: "Two new relation types: Concedes (granting that a point on the other side holds) and Qualifies (revising or narrowing an earlier claim)."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "右上角「视图」新增「按论述 / 按目录」切换，默认按论述；切回目录只读本地数据，不产生任何 AI 调用。目录仍然用来按章节查找内容。",
          en: "The View menu now offers By argument and By table of contents, defaulting to By argument; switching back to the table of contents reads local data only and makes no AI calls."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "新生成的导图会在结构完成后自动整理一次论述与关系；已有导图不会被自动改写，需要时在「视图」里点「重建论述结构」。",
          en: "Newly generated maps are organized by argument and checked for relations once their structure is complete; existing maps are never rewritten automatically — use Rebuild argument map in the View menu when you want it."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "为了让关系可靠：连线引用的原文必须能在书中逐字找到，方向、作者立场或引文对不上的关系不会显示。整理未完成或遇到网络问题时，原图保持不变并说明原因。",
          en: "To keep relations trustworthy, every link cites original text that must be found verbatim in the book; links whose direction, author's stance or quotation do not check out are not shown. If the analysis is interrupted or the network fails, the previous map stays and the reason is explained."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复导图生成有时失败并提示「模型把输出额度都用在了思考上」：现在框架、深挖和讲解的额度更宽裕，会思考的模型在「思考模式：自动」下也会预留思考额度，真的被思考吃光时直接以最大额度重试一次。",
          en: "Fixed map generation occasionally failing with \"the model spent its whole output budget on thinking\": budgets for framework, deepening and explanation are now more generous, thinking models get room for reasoning even in Automatic thinking mode, and a reply still starved by reasoning is retried once at the maximum budget."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复开启随文结构时，阅读工具栏的「更多」「阅读设置」菜单被结构内容盖住、菜单项点不动的问题；现在菜单始终完整显示在最上层。",
          en: "Fixed the More and Reading settings menus in the reader toolbar being covered by the inline structure panel and becoming unclickable when it was on; the menus now stay fully on top."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "AI 解释中来自 Wikimedia Commons 的配图现在优先加载原始分辨率；原图过大或暂时取不到时，自动退到次一级高清版本，不再一律显示 330 像素的小缩略图。之前缓存过的配图会在下次查看时尝试换成更清晰的版本；已经插入卡片的图片保持不变。",
          en: "Images from Wikimedia Commons in AI explanations now load at their original resolution first. If the original is too large or unavailable, the app falls back to the next-highest resolution instead of always showing a 330-pixel thumbnail. Previously cached images are upgraded the next time they are viewed; images already inserted into cards stay unchanged."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "修复了阅读主题没有正确跟随应用的问题。",
          en: "Fixed the reader theme not following the app correctly."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "AI 解释中的流程图改为从上到下排列，不再横向挤成一排；在较窄的解释面板里，节点文字会保持清晰可读。",
          en: "Flowcharts in AI explanations now run top to bottom instead of being squeezed into one horizontal row, so node labels stay readable in the narrow explanation panel."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "自测组件头部不再同时显示「自测」和「易混点自测」两个标题；现在只保留一个与其它组件样式一致的「自测」标签。",
          en: "Self-check blocks no longer show both a “Self-check” label and a separate title; only one label remains, styled like the type labels on other components."
        }
      },
      {
        kind: "improved",
        text: {
          zh: "AI 解释和 AI 制卡顶部的原文引用改为默认折叠：保留「原文」一行，点击即可展开。",
          en: "The source quote at the top of AI explanations and AI card panels is now collapsed by default: a single “Source” row remains, and clicking it expands the quote."
        }
      },
      {
        kind: "fixed",
        text: {
          zh: "「切换到通用解读」提示右侧的按钮在窄面板中保持单行，不再把文字折成两行。",
          en: "The button in the “Switch to general explanation” suggestion now stays on one line in narrow panels instead of wrapping."
        }
      }
    ]
  },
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
