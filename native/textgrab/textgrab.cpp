// 跨软件取词程序（D456）：平时阻塞在标准输入上，收到一行请求才工作一次。
// 不装钩子、不订阅事件、不联网、不写文件；日志只由主进程记元数据。
// 请求 {id, op:"grab", allowCopy, only?:"uia"|"copy"|"ocr", expectHwnd?, point?}（后三项仅测试用）
// 应答 {id, ok, via, origin, text, context, offset, rect:{x,y,w,h}, reason, ms}；坐标为物理像素，offset 为 UTF-16 下标。
#define NOMINMAX
#include <windows.h>
#include <UIAutomation.h>
#include <winrt/Windows.Data.Json.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Globalization.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Ocr.h>
#include <winrt/Windows.Storage.Streams.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <iostream>
#include <map>
#include <set>
#include <memory>
#include <thread>
#include <string>
#include <vector>
#pragma comment(lib, "windowsapp.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "advapi32.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "oleaut32.lib")
using namespace winrt;
using namespace winrt::Windows::Data::Json;
using namespace winrt::Windows::Graphics::Imaging;
using namespace winrt::Windows::Media::Ocr;
using std::wstring;

static double now() { static LARGE_INTEGER f = [] { LARGE_INTEGER x; QueryPerformanceFrequency(&x); return x; }(); LARGE_INTEGER c; QueryPerformanceCounter(&c); return c.QuadPart * 1000.0 / f.QuadPart; }

const int SPAN = 300, MAX_TEXT = 32000, LONG_TEXT = 400;

struct Result {
  bool ok = false; const wchar_t* via = L""; const wchar_t* origin = L""; const wchar_t* reason = L"";
  wstring text, context; int offset = 0; RECT rect{}; bool hasRect = false;
};

// ---------- 文字 ----------
static bool isKana(wchar_t c) { return (c >= 0x3040 && c <= 0x30ff) || (c >= 0x31f0 && c <= 0x31ff); }
static bool isCjk(wchar_t c) { return isKana(c) || (c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xac00 && c <= 0xd7af) || (c >= 0x3000 && c <= 0x303f) || (c >= 0xff00 && c <= 0xffef); }
static bool isWordy(wchar_t c) { return isCjk(c) ? !((c >= 0x3000 && c <= 0x3004) || (c >= 0x3008 && c <= 0x301f) || (c >= 0xff00 && c <= 0xff0f)) : IsCharAlphaNumericW(c) != 0; }
static bool hasWord(const wstring& s) { return std::any_of(s.begin(), s.end(), isWordy); }
static wstring squash(const wstring& s) { wstring o; for (wchar_t c : s) if (!iswspace(c)) o += (wchar_t)towlower(c); return o; }

// ---------- A 无障碍接口 ----------
static com_ptr<IUIAutomation2> uia;
static com_ptr<IUIAutomationTreeWalker> walker;
static wstring rangeText(IUIAutomationTextRange* r, int max) { BSTR s = nullptr; if (FAILED(r->GetText(max, &s)) || !s) return L""; wstring o(s, SysStringLen(s)); SysFreeString(s); return o; }

static bool rangeRect(IUIAutomationTextRange* r, const POINT* near_, RECT& out) {
  SAFEARRAY* a = nullptr;
  if (FAILED(r->GetBoundingRectangles(&a)) || !a) return false;
  double* d = nullptr; LONG ub = -1; bool ok = false;
  if (SUCCEEDED(SafeArrayGetUBound(a, 1, &ub)) && ub >= 3 && SUCCEEDED(SafeArrayAccessData(a, (void**)&d))) {
    for (LONG i = 0; i + 3 <= ub; i += 4) {
      RECT q{ (LONG)d[i], (LONG)d[i + 1], (LONG)(d[i] + d[i + 2]), (LONG)(d[i + 1] + d[i + 3]) };
      if (near_) { InflateRect(&q, 3, 3); if (PtInRect(&q, *near_)) { out = q; ok = true; break; } }
      else if (!ok) { out = q; ok = true; } else UnionRect(&out, &out, &q);
    }
    SafeArrayUnaccessData(a);
  }
  SafeArrayDestroy(a);
  return ok;
}

static void fillContext(IUIAutomationTextRange* r, Result& out) {
  com_ptr<IUIAutomationTextRange> b, a; int moved = 0; wstring before, after;
  if (SUCCEEDED(r->Clone(b.put())) && SUCCEEDED(b->MoveEndpointByRange(TextPatternRangeEndpoint_End, r, TextPatternRangeEndpoint_Start)) &&
      SUCCEEDED(b->MoveEndpointByUnit(TextPatternRangeEndpoint_Start, TextUnit_Character, -SPAN, &moved))) before = rangeText(b.get(), SPAN * 2);
  if (SUCCEEDED(r->Clone(a.put())) && SUCCEEDED(a->MoveEndpointByRange(TextPatternRangeEndpoint_Start, r, TextPatternRangeEndpoint_End)) &&
      SUCCEEDED(a->MoveEndpointByUnit(TextPatternRangeEndpoint_End, TextUnit_Character, SPAN, &moved))) after = rangeText(a.get(), SPAN * 2);
  out.context = before + out.text + after;
  out.offset = (int)before.size();
}

/** 从元素向上找文本接口 */
static com_ptr<IUIAutomationTextPattern> textPattern(com_ptr<IUIAutomationElement>& e, bool& password, int max = 10) {
  for (int up = 0; e && up < max; up++) {
    BOOL pw = FALSE;
    if (SUCCEEDED(e->get_CurrentIsPassword(&pw)) && pw) { password = true; return nullptr; }
    com_ptr<IUIAutomationTextPattern> tp;
    if (SUCCEEDED(e->GetCurrentPatternAs(UIA_TextPatternId, __uuidof(IUIAutomationTextPattern), tp.put_void())) && tp) return tp;
    com_ptr<IUIAutomationElement> p; walker->GetParentElement(e.get(), p.put()); e = p;
  }
  return nullptr;
}

static bool readSelection(IUIAutomationTextPattern* tp, Result& out) {
  com_ptr<IUIAutomationTextRangeArray> a; int n = 0;
  if (FAILED(tp->GetSelection(a.put())) || !a || FAILED(a->get_Length(&n))) return false;
  for (int i = 0; i < n; i++) {
    com_ptr<IUIAutomationTextRange> r;
    if (FAILED(a->GetElement(i, r.put())) || !r) continue;
    out.text = rangeText(r.get(), MAX_TEXT);
    if (!hasWord(out.text)) continue;
    if ((int)out.text.size() <= LONG_TEXT) fillContext(r.get(), out); else out.context = out.text;
    out.hasRect = rangeRect(r.get(), nullptr, out.rect);
    out.ok = true; out.via = L"uia"; out.origin = L"selection";
    return true;
  }
  out.text.clear();
  return false;
}

static bool readPoint(IUIAutomationTextPattern* tp, POINT p, Result& out) {
  com_ptr<IUIAutomationTextRange> at, w;
  if (FAILED(tp->RangeFromPoint(p, at.put())) || !at || FAILED(at->Clone(w.put()))) return false;
  if (FAILED(w->ExpandToEnclosingUnit(TextUnit_Word))) return false;
  RECT q; // 空白处会返回最近的词：鼠标必须真的落在词上
  if (!rangeRect(w.get(), &p, q)) return false;
  out.text = rangeText(w.get(), 200);
  if (!hasWord(out.text)) { out.text.clear(); return false; }
  fillContext(w.get(), out);
  // 有的软件把整段中日文当成一个词：偏移指到鼠标所在的字，由断词决定取哪几个字
  com_ptr<IUIAutomationTextRange> pre;
  if (SUCCEEDED(w->Clone(pre.put())) && SUCCEEDED(pre->MoveEndpointByRange(TextPatternRangeEndpoint_End, at.get(), TextPatternRangeEndpoint_Start)))
    out.offset += (int)std::min(rangeText(pre.get(), 200).size(), out.text.size() - 1);
  out.rect = q; out.hasRect = true; out.ok = true; out.via = L"uia"; out.origin = L"pointer";
  return true;
}

enum class Ui { Found, NoSelection, Unknown, Password };

/** first：第一次访问这个窗口。无障碍树可能还没建好，此时"没有选区"不可信，多等一会，仍没有就按未知处理（可再试复制） */
static Ui viaUia(HWND fg, POINT p, bool inside, Result& out, bool& first) {
  static std::map<HWND, double> seen; // 首次访问的时刻
  if (seen.size() > 500) seen.clear();
  const double t0 = now();
  first = t0 - seen.emplace(fg, t0).first->second < 5000; // 无障碍树要建一阵子：头 5 秒都按首次对待，读得到时照样立即返回
  const double end = t0 + (first ? 250 : 60);
  bool known = false; Result spot;
  do {
    bool pw = false;
    com_ptr<IUIAutomationElement> f, e;
    if (SUCCEEDED(uia->GetFocusedElement(f.put())) && f) {
      // 光标在输入框、选区在正文（聊天软件常见）：逐级向上问外层文档
      for (int level = 0; level < 4 && f; level++) {
        auto tp = textPattern(f, pw, level ? 40 : 10);
        if (pw) return Ui::Password;
        if (!tp) break;
        known = true;
        if (readSelection(tp.get(), out)) return Ui::Found;
        com_ptr<IUIAutomationElement> up; walker->GetParentElement(f.get(), up.put()); f = up;
      }
    }
    if (inside && SUCCEEDED(uia->ElementFromPoint(p, e.put())) && e) {
      if (auto tp = textPattern(e, pw)) {
        if (readSelection(tp.get(), out)) return Ui::Found;
        known = true;
        if (readPoint(tp.get(), p, spot)) { if (!first || now() - t0 > 120) { out = spot; return Ui::Found; } }
      }
      if (pw) return Ui::Password;
    }
    if (known && !first) return Ui::NoSelection;
    Sleep(15);
  } while (now() < end);
  if (spot.ok) { out = spot; return Ui::Found; }
  return Ui::Unknown;
}

// ---------- B 复制 ----------
struct Saved { UINT format; HGLOBAL data; HENHMETAFILE emf; };
struct Clip {
  std::vector<Saved> items; bool safe = true;
  ~Clip() { for (auto& s : items) { if (s.data) GlobalFree(s.data); if (s.emf) DeleteEnhMetaFile(s.emf); } }
};
static bool openClip(HWND owner) { for (int i = 0; i < 12; i++) { if (OpenClipboard(owner)) return true; Sleep(5); } return false; }

static bool backup(Clip& c) {
  if (!openClip(nullptr)) return false;
  static const UINT ole1 = RegisterClipboardFormatW(L"DataObject"), ole2 = RegisterClipboardFormatW(L"Ole Private Data");
  std::vector<UINT> all;
  for (UINT f = 0; (f = EnumClipboardFormats(f));) all.push_back(f);
  auto has = [&](UINT f) { return std::find(all.begin(), all.end(), f) != all.end(); };
  const bool dib = has(CF_DIB) || has(CF_DIBV5); size_t total = 0;
  for (UINT f : all) {
    if (f == ole1 || f == ole2) continue;                                   // 只对原进程有意义
    if ((f == CF_BITMAP || f == CF_PALETTE) && dib) continue;               // 系统会由 DIB 自动合成
    if (f == CF_METAFILEPICT && has(CF_ENHMETAFILE)) continue;
    if (f == CF_ENHMETAFILE) { HENHMETAFILE h = (HENHMETAFILE)GetClipboardData(f), k = h ? CopyEnhMetaFileW(h, nullptr) : nullptr; if (!k) { c.safe = false; break; } c.items.push_back({ f, nullptr, k }); continue; }
    if (f == CF_BITMAP || f == CF_PALETTE || f == CF_METAFILEPICT || f == CF_OWNERDISPLAY || (f >= CF_DSPTEXT && f <= CF_DSPENHMETAFILE) || (f >= CF_PRIVATEFIRST && f <= CF_GDIOBJLAST)) { c.safe = false; break; }
    HGLOBAL h = GetClipboardData(f); const SIZE_T n = h ? GlobalSize(h) : 0; void* src = n ? GlobalLock(h) : nullptr;
    if (!src || (total += n) > 64u * 1024 * 1024) { if (src) GlobalUnlock(h); c.safe = false; break; }
    HGLOBAL k = GlobalAlloc(GMEM_MOVEABLE, n); void* dst = k ? GlobalLock(k) : nullptr;
    if (dst) { memcpy(dst, src, n); GlobalUnlock(k); }
    GlobalUnlock(h);
    if (!dst) { c.safe = false; break; }
    c.items.push_back({ f, k, nullptr });
  }
  CloseClipboard();
  return c.safe;
}

/** 仅当剪贴板仍是本次复制的内容（序号未变）才恢复 */
static bool restore(Clip& c, DWORD seq) {
  // 用完即销毁的窗口作所有者：本程序平时不处理消息，不能长期持有剪贴板
  HWND w = CreateWindowExW(0, L"STATIC", L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, nullptr, nullptr);
  bool ok = false;
  if (openClip(w)) {
    if (GetClipboardSequenceNumber() == seq) {
      EmptyClipboard(); ok = true;
      for (auto& s : c.items) if (SetClipboardData(s.format, s.data ? (HANDLE)s.data : (HANDLE)s.emf)) { s.data = nullptr; s.emf = nullptr; } else ok = false;
      if (!c.items.empty()) for (const wchar_t* name : { L"CanIncludeInClipboardHistory", L"CanUploadToCloudClipboard" }) { // 恢复动作不再进入剪贴板历史
        const UINT f = RegisterClipboardFormatW(name);
        if (IsClipboardFormatAvailable(f)) continue;
        HGLOBAL h = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, sizeof(DWORD));
        if (h && !SetClipboardData(f, h)) GlobalFree(h);
      }
    }
    CloseClipboard();
  }
  if (w) DestroyWindow(w);
  return ok;
}

static wstring lower(wstring s) { for (auto& c : s) c = (wchar_t)towlower(c); return s; }
/** 终端里 Ctrl+C 是中断；编辑器无选区时会复制整行；远程桌面会发到另一台电脑 */
static bool copyBlocked(HWND fg, bool& elevated) {
  wchar_t cls[128] = L""; GetClassNameW(fg, cls, 128); const wstring k = lower(cls);
  if (k == L"consolewindowclass" || k == L"cascadia_hosting_window_class" || k == L"mintty" || k == L"putty" || k == L"virtualconsoleclass") return true;
  DWORD pid = 0; GetWindowThreadProcessId(fg, &pid);
  HANDLE p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!p) return elevated = true;
  wchar_t path[MAX_PATH * 2] = L""; DWORD n = MAX_PATH * 2; QueryFullProcessImageNameW(p, 0, path, &n);
  auto isElevated = [](HANDLE proc) { HANDLE t; TOKEN_ELEVATION e{}; DWORD m; bool r = true; if (OpenProcessToken(proc, TOKEN_QUERY, &t)) { r = GetTokenInformation(t, TokenElevation, &e, sizeof e, &m) && e.TokenIsElevated; CloseHandle(t); } return r; };
  elevated = isElevated(p) && !isElevated(GetCurrentProcess());
  CloseHandle(p);
  wstring exe = lower(path); exe = exe.substr(exe.find_last_of(L'\\') + 1);
  static const std::set<wstring> skip = { L"code.exe", L"code - insiders.exe", L"cursor.exe", L"windsurf.exe", L"zed.exe", L"wezterm-gui.exe", L"alacritty.exe", L"warp.exe", L"tabby.exe", L"hyper.exe", L"conemu64.exe", L"conemu.exe", L"idea64.exe", L"pycharm64.exe", L"webstorm64.exe", L"goland64.exe", L"clion64.exe", L"rider64.exe", L"phpstorm64.exe", L"studio64.exe", L"mstsc.exe", L"vmware.exe", L"virtualboxvm.exe" };
  return elevated || skip.count(exe) > 0;
}

static void key(std::vector<INPUT>& v, WORD vk, bool up) { INPUT i{}; i.type = INPUT_KEYBOARD; i.ki.wVk = vk; i.ki.wScan = (WORD)MapVirtualKeyW(vk, MAPVK_VK_TO_VSC); i.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0; v.push_back(i); }

struct Late { bool on = false; DWORD seq = 0; };

static bool viaCopy(HWND fg, Result& out, Clip& clip, Late& late, bool first) {
  static const WORD mods[] = { VK_LMENU, VK_RMENU, VK_LCONTROL, VK_RCONTROL, VK_LSHIFT, VK_RSHIFT, VK_LWIN, VK_RWIN };
  auto held = [] { return std::any_of(std::begin(mods), std::end(mods), [](WORD k) { return (GetAsyncKeyState(k) & 0x8000) != 0; }); };
  if (!backup(clip)) { out.reason = L"clipboard"; return false; }
  for (const double t = now(); held() && now() - t < 80;) Sleep(5);
  std::vector<INPUT> v;
  if (held()) { key(v, 0xE8, false); key(v, 0xE8, true); for (WORD k : mods) if (GetAsyncKeyState(k) & 0x8000) key(v, k, true); } // 占位键：避免单独松开 Alt 激活菜单
  key(v, VK_CONTROL, false); key(v, 'C', false); key(v, 'C', true); key(v, VK_CONTROL, true);
  const DWORD base = GetClipboardSequenceNumber();
  if (GetForegroundWindow() != fg) { out.reason = L"focus"; return false; }
  if (SendInput((UINT)v.size(), v.data(), sizeof(INPUT)) != v.size()) { out.reason = L"input"; return false; }
  const double end = now() + (first ? 500 : 180); // 首次访问会让对方建无障碍树，一时顾不上响应
  while (GetClipboardSequenceNumber() == base && now() < end) Sleep(4);
  DWORD seq = GetClipboardSequenceNumber();
  if (seq == base) { late = { true, base }; return false; }
  for (int i = 0; i < 10; i++) { Sleep(12); const DWORD s = GetClipboardSequenceNumber(); if (s == seq) break; seq = s; } // 有的软件分几次写入
  if (openClip(nullptr)) {
    if (HGLOBAL h = GetClipboardData(CF_UNICODETEXT)) if (auto s = (const wchar_t*)GlobalLock(h)) { out.text.assign(s, wcsnlen(s, std::min<size_t>(GlobalSize(h) / 2, MAX_TEXT))); GlobalUnlock(h); }
    seq = GetClipboardSequenceNumber();
    CloseClipboard();
  }
  restore(clip, seq);
  if (!hasWord(out.text)) { out.text.clear(); return false; }
  out.ok = true; out.via = L"copy"; out.origin = L"selection"; out.context = out.text; out.offset = 0;
  return true;
}

// ---------- C 本机文字识别 ----------
struct Word { wstring t; RECT r; };
struct Line { std::vector<Word> w; RECT r{}; };
using Page = std::vector<Line>;
static std::vector<OcrEngine> engines; static std::vector<wstring> engineLang;

static void loadEngines() {
  static bool done = false; if (done) return; done = true;
  bool en = false, zh = false;
  for (auto const& l : OcrEngine::AvailableRecognizerLanguages()) {
    wstring tag(l.LanguageTag()); const wstring p = lower(tag.substr(0, 2));
    if ((p == L"en" && en) || (p == L"zh" && zh)) continue;
    if (p != L"en" && p != L"zh" && p != L"ja" && p != L"ko") continue;
    if (auto e = OcrEngine::TryCreateFromLanguage(l)) { engines.push_back(e); engineLang.push_back(p); en |= p == L"en"; zh |= p == L"zh"; }
  }
  if (engines.empty()) if (auto e = OcrEngine::TryCreateFromUserProfileLanguages()) { engines.push_back(e); engineLang.push_back(L"en"); }
}

/** 选中的词带高亮底色时，引擎会把同一行拆成几段：按左右相邻接回一行（间距大的是分栏，不接） */
static void mergeRow(Page& page) {
  std::sort(page.begin(), page.end(), [](const Line& a, const Line& b) { return a.r.left < b.r.left; });
  for (size_t i = 0; i < page.size(); i++) for (size_t k = i + 1; k < page.size();) {
    RECT &a = page[i].r, &b = page[k].r; const LONG ha = a.bottom - a.top, hb = b.bottom - b.top, h = std::max(ha, hb);
    const LONG over = std::min(a.bottom, b.bottom) - std::max(a.top, b.top), gap = b.left - a.right;
    if (over * 2 < std::min(ha, hb) || gap > h || gap < -h) { k++; continue; }
    page[i].w.insert(page[i].w.end(), page[k].w.begin(), page[k].w.end()); UnionRect(&a, &a, &b);
    page.erase(page.begin() + k); k = i + 1;
  }
}

static std::vector<Page> recognize(HWND fg, POINT p) {
  loadEngines(); std::vector<Page> pages; if (engines.empty()) return pages;
  const double dpi = GetDpiForWindow(fg) / 96.0; const int zoom = dpi < 1.5 ? 2 : 1; // 小字放大后识别更准
  RECT win, area{ p.x - (LONG)(560 * dpi), p.y - (LONG)(150 * dpi), p.x + (LONG)(560 * dpi), p.y + (LONG)(150 * dpi) };
  GetWindowRect(fg, &win); if (!IntersectRect(&area, &area, &win)) return pages;
  const int w = area.right - area.left, h = area.bottom - area.top, W = w * zoom, H = h * zoom;
  if (w < 40 || h < 20) return pages;
  HDC scr = GetDC(nullptr), mem = CreateCompatibleDC(scr); BITMAPINFO bi{}; bi.bmiHeader = { sizeof(BITMAPINFOHEADER), W, -H, 1, 32, BI_RGB };
  void* bits = nullptr; HBITMAP bmp = CreateDIBSection(scr, &bi, DIB_RGB_COLORS, &bits, nullptr, 0); HGDIOBJ old = SelectObject(mem, bmp);
  SetStretchBltMode(mem, HALFTONE); StretchBlt(mem, 0, 0, W, H, scr, area.left, area.top, w, h, SRCCOPY | CAPTUREBLT); GdiFlush();
  for (int i = 3; i < W * H * 4; i += 4) ((BYTE*)bits)[i] = 255;
  winrt::Windows::Storage::Streams::Buffer buf(W * H * 4); memcpy(buf.data(), bits, W * H * 4); buf.Length(W * H * 4);
  SelectObject(mem, old); DeleteObject(bmp); DeleteDC(mem); ReleaseDC(nullptr, scr);
  std::vector<winrt::Windows::Foundation::IAsyncOperation<OcrResult>> jobs; std::vector<SoftwareBitmap> keep;
  for (auto& e : engines) { keep.push_back(SoftwareBitmap::CreateCopyFromBuffer(buf, BitmapPixelFormat::Bgra8, W, H, BitmapAlphaMode::Premultiplied)); jobs.push_back(e.RecognizeAsync(keep.back())); }
  for (auto& j : jobs) {
    Page page;
    try {
      for (auto const& l : j.get().Lines()) {
        Line line;
        for (auto const& x : l.Words()) { auto b = x.BoundingRect(); RECT r{ area.left + (LONG)(b.X / zoom), area.top + (LONG)(b.Y / zoom), area.left + (LONG)((b.X + b.Width) / zoom), area.top + (LONG)((b.Y + b.Height) / zoom) }; line.w.push_back({ wstring(x.Text()), r }); if (line.w.size() == 1) line.r = r; else UnionRect(&line.r, &line.r, &r); }
        if (!line.w.empty()) page.push_back(std::move(line));
      }
    } catch (hresult_error const&) {}
    mergeRow(page);
    pages.push_back(std::move(page));
  }
  return pages;
}

static void join(wstring& o, const wstring& t) {
  if (o.empty() || t.empty()) { o += t; return; }
  if (!isCjk(o.back()) && !isCjk(t.front())) o += L' ';
  o += t;
}
static wstring lineText(const Line& l) { wstring o; for (auto& w : l.w) join(o, w.t); return o; }

/** 以 at 行为中心，把同一段的上下行接起来；wordAt＝该行第几个识别块，返回它在全文中的位置 */
static int paragraph(const Page& page, size_t at, size_t wordAt, wstring& ctx) {
  std::vector<size_t> pick{ at };
  auto grow = [&](int dir) {
    for (size_t cur = at;;) {
      const RECT& c = page[cur].r; const LONG ch = c.bottom - c.top; size_t best = page.size(); LONG gapBest = 0;
      for (size_t i = 0; i < page.size(); i++) {
        const RECT& r = page[i].r; const LONG rh = r.bottom - r.top, gap = dir > 0 ? r.top - c.bottom : c.top - r.bottom;
        const LONG over = std::min(r.right, c.right) - std::max(r.left, c.left);
        if (i == cur || (dir > 0 ? r.top <= c.top : r.top >= c.top) || gap > ch * 1.1 || gap < -ch * 0.5 || rh > ch * 1.6 || ch > rh * 1.6 || over * 2 < std::min(r.right - r.left, c.right - c.left)) continue;
        if (best == page.size() || gap < gapBest) { best = i; gapBest = gap; }
      }
      if (best == page.size() || std::find(pick.begin(), pick.end(), best) != pick.end()) return;
      if (dir > 0) pick.push_back(best); else pick.insert(pick.begin(), best);
      cur = best;
    }
  };
  grow(-1); grow(1);
  int pos = 0;
  for (size_t i : pick) {
    const bool hyphen = ctx.size() > 1 && ctx.back() == L'-' && iswalpha(ctx[ctx.size() - 2]);
    if (hyphen) ctx.pop_back();
    for (size_t k = 0; k < page[i].w.size(); k++) {
      const wstring& t = page[i].w[k].t;
      if (k == 0 && hyphen) ctx += t; else join(ctx, t);
      if (i == at && k == wordAt) pos = (int)(ctx.size() - t.size());
    }
  }
  return pos;
}

static bool viaOcr(HWND fg, POINT p, bool inside, Result& out) {
  if (!inside) return false;
  const auto pages = recognize(fg, p);
  auto dist = [&](const RECT& r) { const double x = std::max<LONG>({ r.left - p.x, p.x - r.right, 0 }), y = std::max<LONG>({ r.top - p.y, p.y - r.bottom, 0 }); return std::hypot(x, y); };
  if (out.ok) { // 已有词，只补原句
    const wstring want = squash(out.text); double best = 1e9; if (want.empty() || want.size() > 60) return false;
    wstring ctx; int off = 0; RECT rc{};
    for (auto& page : pages) for (size_t i = 0; i < page.size(); i++) {
      const double d = dist(page[i].r); if (d >= best || squash(lineText(page[i])).find(want) == wstring::npos) continue;
      wstring c; const int start = paragraph(page, i, 0, c); wstring lc = lower(c), lt = lower(out.text); size_t f = lc.find(lt, start);
      if (f == wstring::npos) continue;
      best = d; ctx = c; off = (int)f; rc = page[i].r;
    }
    if (ctx.empty()) return false;
    out.context = ctx; out.offset = off; out.rect = rc; out.hasRect = true; return true;
  }
  struct Hit { size_t page, line, word; }; std::vector<Hit> hits;
  for (size_t g = 0; g < pages.size(); g++) for (size_t i = 0; i < pages[g].size(); i++) for (size_t k = 0; k < pages[g][i].w.size(); k++) { RECT r = pages[g][i].w[k].r; InflateRect(&r, 3, 4); if (PtInRect(&r, p)) hits.push_back({ g, i, k }); }
  if (hits.empty()) return false;
  // 英文引擎会把中日文读成乱码，中日引擎会拆碎英文：用中日引擎判断这一行是什么文字
  int score = -1; Hit use = hits[0];
  bool cjkLine = false, kana = false, hangul = false;
  for (auto& h : hits) if (engineLang[h.page] != L"en") { const wstring t = lineText(pages[h.page][h.line]); int c = 0, k = 0, ko = 0; for (wchar_t x : t) { c += isCjk(x); k += isKana(x); ko += x >= 0xac00 && x <= 0xd7af; } if (c * 3 > (int)squash(t).size()) cjkLine = true; if (engineLang[h.page] == L"ja" && k > 1) kana = true; if (engineLang[h.page] == L"ko" && ko > 1) hangul = true; }
  for (auto& h : hits) { const wstring& l = engineLang[h.page]; const int s = !cjkLine ? (l == L"en" ? 3 : 1) : l == L"en" ? 0 : hangul ? (l == L"ko" ? 3 : 1) : kana ? (l == L"ja" ? 3 : 1) : (l == L"zh" ? 3 : 2); if (s > score) { score = s; use = h; } }
  const Word& w = pages[use.page][use.line].w[use.word]; if (!hasWord(w.t)) return false;
  out.offset = paragraph(pages[use.page], use.line, use.word, out.context);
  if (w.t.size() > 1 && isCjk(w.t[0])) out.offset += std::clamp((int)((p.x - w.r.left) * (LONG)w.t.size() / std::max<LONG>(1, w.r.right - w.r.left)), 0, (int)w.t.size() - 1);
  out.text = w.t; out.rect = w.r; out.hasRect = true; out.ok = true; out.via = L"ocr"; out.origin = L"pointer";
  return true;
}

// ---------- 主循环 ----------
static void emit(JsonObject const& o) { const std::string s = to_string(o.Stringify()) + "\n"; fwrite(s.data(), 1, s.size(), stdout); fflush(stdout); }

static std::thread lateJob; // 晚到的复制在后台还原，不挡住随后的 activate

static void grab(JsonObject const& q) {
  if (lateJob.joinable()) lateJob.join();
  const double t0 = now(); Result out; auto clip = std::make_shared<Clip>(); Late late; bool elevated = false, contextByOcr = false, first = false;
  const wstring only(q.GetNamedString(L"only", L"")); const HWND expect = (HWND)(INT_PTR)q.GetNamedNumber(L"expectHwnd", 0);
  const HWND fg = GetForegroundWindow(); POINT p{}; GetCursorPos(&p);
  if (q.HasKey(L"point")) { auto t = q.GetNamedObject(L"point"); p = { (LONG)t.GetNamedNumber(L"x"), (LONG)t.GetNamedNumber(L"y") }; }
  if (!fg) out.reason = L"no-window";
  else if (expect && expect != fg) out.reason = L"focus";
  else {
    const HWND under = WindowFromPoint(p); const bool inside = under && GetAncestor(under, GA_ROOTOWNER) == GetAncestor(fg, GA_ROOTOWNER);
    const Ui ui = only.empty() || only == L"uia" ? viaUia(fg, p, inside, out, first) : Ui::Unknown;
    if (ui == Ui::Password) { out = Result{}; out.reason = L"password"; }
    else if (!out.ok && only != L"uia") {
      const bool blocked = copyBlocked(fg, elevated);
      if (ui == Ui::Unknown && !blocked && only != L"ocr" && q.GetNamedBoolean(L"allowCopy", true)) {
        viaCopy(fg, out, *clip, late, first);
        bool again; if (!out.ok && first && viaUia(fg, p, inside, out, again) == Ui::Password) { out = Result{}; out.reason = L"password"; }
      }
      if (only != L"copy" && !(out.ok && wstring(out.via) == L"uia") && wstring(out.reason) != L"password") { const bool had = out.ok; if (viaOcr(fg, p, inside, out)) contextByOcr = had; }
      if (!out.ok && elevated) out.reason = L"elevated";
    }
    if (!out.ok && !*out.reason) out.reason = L"no-text";
  }
  JsonObject o;
  o.Insert(L"id", JsonValue::CreateNumberValue(q.GetNamedNumber(L"id", 0))); o.Insert(L"ok", JsonValue::CreateBooleanValue(out.ok));
  o.Insert(L"via", JsonValue::CreateStringValue(out.via)); o.Insert(L"origin", JsonValue::CreateStringValue(out.origin)); o.Insert(L"reason", JsonValue::CreateStringValue(out.ok ? L"" : out.reason));
  o.Insert(L"text", JsonValue::CreateStringValue(out.text)); o.Insert(L"context", JsonValue::CreateStringValue(out.context)); o.Insert(L"offset", JsonValue::CreateNumberValue(out.offset));
  o.Insert(L"ocrContext", JsonValue::CreateBooleanValue(contextByOcr || wstring(out.via) == L"ocr")); o.Insert(L"ms", JsonValue::CreateNumberValue(std::round((now() - t0) * 10) / 10));
  if (!out.hasRect) out.rect = { p.x, p.y, p.x, p.y };
  JsonObject r; r.Insert(L"x", JsonValue::CreateNumberValue(out.rect.left)); r.Insert(L"y", JsonValue::CreateNumberValue(out.rect.top)); r.Insert(L"w", JsonValue::CreateNumberValue(out.rect.right - out.rect.left)); r.Insert(L"h", JsonValue::CreateNumberValue(out.rect.bottom - out.rect.top)); o.Insert(L"rect", r);
  emit(o);
  // 目标软件响应慢，复制结果晚到：应答之后再把用户的剪贴板换回来
  if (late.on) lateJob = std::thread([clip, late, fg] { for (const double t = now(); now() - t < 600; Sleep(10)) if (GetClipboardSequenceNumber() != late.seq) { Sleep(30); const DWORD s = GetClipboardSequenceNumber(); DWORD a = 0, b = 0; GetWindowThreadProcessId(GetClipboardOwner(), &a); GetWindowThreadProcessId(fg, &b); if (a == b) restore(*clip, s); break; } });
}

/** 让查词小窗真正成为系统前台。Electron 自己申请常被系统拒绝，却仍以为有焦点；刚发送过输入的进程才有权切换前台 */
static void activate(JsonObject const& q) {
  const HWND h = (HWND)(INT_PTR)q.GetNamedNumber(L"hwnd", 0);
  auto front = [h](double ms) { for (const double t = now(); GetForegroundWindow() != h; Sleep(2)) if (now() - t > ms) return false; return true; };
  bool ok = false;
  if (IsWindow(h) && !(ok = GetForegroundWindow() == h)) {
    INPUT none{}; none.type = INPUT_MOUSE; SendInput(1, &none, sizeof none); // 空输入：不移动鼠标、不按键
    SetForegroundWindow(h);
    if (!(ok = front(40))) {
      const DWORD me = GetCurrentThreadId(), other = GetWindowThreadProcessId(GetForegroundWindow(), nullptr);
      const bool tied = other && other != me && AttachThreadInput(me, other, TRUE);
      BringWindowToTop(h); SetForegroundWindow(h);
      if (tied) AttachThreadInput(me, other, FALSE);
      ok = front(40);
    }
  }
  JsonObject o; o.Insert(L"id", JsonValue::CreateNumberValue(q.GetNamedNumber(L"id", 0))); o.Insert(L"ok", JsonValue::CreateBooleanValue(ok)); emit(o);
}

/** 窗口是否真的在系统前台（Electron 的焦点报告不可靠） */
static void front(JsonObject const& q) {
  JsonObject o; o.Insert(L"id", JsonValue::CreateNumberValue(q.GetNamedNumber(L"id", 0))); o.Insert(L"ok", JsonValue::CreateBooleanValue(GetForegroundWindow() == (HWND)(INT_PTR)q.GetNamedNumber(L"hwnd", 0))); emit(o);
}

int wmain() {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  init_apartment();
  if (FAILED(CoCreateInstance(__uuidof(CUIAutomation8), nullptr, CLSCTX_INPROC_SERVER, __uuidof(IUIAutomation2), uia.put_void()))) return 2;
  uia->put_ConnectionTimeout(400); uia->put_TransactionTimeout(400); uia->put_AutoSetFocus(FALSE); uia->get_RawViewWalker(walker.put());
  JsonObject ready; ready.Insert(L"ready", JsonValue::CreateBooleanValue(true)); emit(ready);
  std::string line;
  while (std::getline(std::cin, line)) { // 主进程退出即 EOF，随之退出
    JsonObject q{ nullptr };
    if (!JsonObject::TryParse(to_hstring(line), q)) continue;
    try { const auto op = q.GetNamedString(L"op", L""); if (op == L"grab") grab(q); else if (op == L"activate") activate(q); else if (op == L"front") front(q); }
    catch (hresult_error const& e) { JsonObject o; o.Insert(L"id", JsonValue::CreateNumberValue(q.GetNamedNumber(L"id", 0))); o.Insert(L"ok", JsonValue::CreateBooleanValue(false)); wchar_t c[32]; swprintf_s(c, L"error-%08x", (unsigned)e.code().value); o.Insert(L"reason", JsonValue::CreateStringValue(c)); emit(o); }
  }
  if (lateJob.joinable()) lateJob.join();
  return 0;
}
