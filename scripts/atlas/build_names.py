#!/usr/bin/env python3
"""D424: choose each person's native name from raw Wikidata statements. Deterministic, offline, no AI.

  python build_names.py build <atlas.sqlite> <side.sqlite>     side.person_raw -> side.person_name / side.person_lang
  python build_names.py merge <atlas.sqlite> <side.sqlite>     copy both tables into the atlas (other tables untouched)
  python build_names.py report <atlas.sqlite> <side.sqlite> [--top N] [--list]

person_name(node, ord, text, lang, role, kana, src): ord 0 = main name. role: native | birth | other. src: p1559 | label | p1477 | manual
person_lang(node, langs, accent): langs = "de:m,la:u,fr:c" (m mother tongue, u used, c country); accent = id in src/lib/tts/accents.ts
"""
import argparse
from collections import Counter
from contextlib import closing
from difflib import SequenceMatcher
import json
from pathlib import Path
import re
import sqlite3
import time
import unicodedata
import zlib

LANG_Q = {k: v for v, ks in {
    "en": "Q1860 Q7976 Q7979 Q44676", "fr": "Q150 Q1450506", "de": "Q188 Q387066 Q306626", "es": "Q1321 Q616620", "it": "Q652",
    "ru": "Q7737", "ja": "Q5287", "pt": "Q5146 Q750553", "tr": "Q256", "ar": "Q13955 Q29919 Q56467", "pl": "Q809", "nl": "Q7411 Q34147",
    "ko": "Q9176", "sv": "Q9027", "la": "Q397 Q1163234", "nb": "Q9043 Q25167", "nn": "Q25164", "fi": "Q1412", "hu": "Q9067", "cs": "Q9056",
    "ro": "Q7913", "zh": "Q7850 Q727694 Q9192 Q262828 Q24841726", "yue": "Q7033959 Q9186", "lzh": "Q37041", "da": "Q9035", "he": "Q9288",
    "el": "Q36510 Q9129", "sr": "Q9299", "ca": "Q7026", "grc": "Q35497 Q36387 Q107358", "hr": "Q6654", "fa": "Q9168", "uk": "Q8798", "bn": "Q9610",
    "id": "Q9240", "et": "Q9072", "sk": "Q9058", "lt": "Q9083", "bg": "Q7918", "sl": "Q9063", "ur": "Q1617", "hi": "Q1568", "lv": "Q9078",
    "ta": "Q5885", "hy": "Q8785", "te": "Q8097", "ml": "Q36236", "ms": "Q9237", "be": "Q9091", "sw": "Q7838", "is": "Q294", "ga": "Q9142",
    "vi": "Q9199", "yi": "Q8641", "sq": "Q8748", "ka": "Q8108", "az": "Q9292", "th": "Q9217", "tl": "Q34057", "cy": "Q9309", "or": "Q33810",
    "eu": "Q8752", "gl": "Q9307", "mr": "Q1571", "bs": "Q9303", "gu": "Q5137", "bo": "Q34271", "ne": "Q33823", "pa": "Q58635", "ku": "Q36368",
    "mn": "Q9246", "af": "Q14196", "kn": "Q33673", "mk": "Q9296", "kk": "Q9252", "uz": "Q9264", "km": "Q9205", "my": "Q9228", "lo": "Q9211", "si": "Q13267",
}.items() for k in ks.split()}

# Only countries where one language is a safe default for a person's name. Multilingual states and empires are left out on purpose.
COUNTRY_Q = {k: v for v, ks in {
    "en": "Q30 Q145 Q174193 Q408 Q664 Q161885 Q179876 Q27 Q766", "fr": "Q142 Q70972", "de": "Q183 Q40 Q16957 Q1206012 Q27306 Q43287 Q7318 Q41304",
    "it": "Q38 Q172579 Q4948", "ja": "Q17 Q188712", "es": "Q29 Q414 Q96 Q298 Q739 Q241 Q77 Q717 Q419 Q786 Q733 Q750 Q736 Q800", "sv": "Q34",
    "nl": "Q29999 Q55 Q170072", "nb": "Q20", "pt": "Q155 Q45 Q45670", "pl": "Q36", "hu": "Q28", "da": "Q756617 Q35", "zh": "Q148 Q29520 Q865 Q13426199 Q8733 Q9903 Q9683 Q7462",
    "tr": "Q43", "ro": "Q218", "ko": "Q884 Q28179 Q423", "fa": "Q794", "cs": "Q213", "el": "Q41", "uk": "Q212", "sr": "Q403", "bg": "Q219", "hr": "Q224",
    "id": "Q252", "sk": "Q214", "lt": "Q37", "lv": "Q211", "sl": "Q215", "th": "Q869", "vi": "Q881", "is": "Q189", "sq": "Q222", "ka": "Q230",
    "hy": "Q399", "bn": "Q902", "ar": "Q79 Q851 Q858 Q796", "he": "Q801", "et": "Q191", "mn": "Q711", "fi": "Q33",
}.items() for k in ks.split()}

ACCENT_Q = {k: v for v, ks in {
    "en-us": "Q30", "en-gb": "Q145 Q174193 Q161885 Q179876", "en-au": "Q408", "de-at": "Q40 Q131964 Q28513 Q533534", "de-ch": "Q39",
    "pt-br": "Q155", "pt-pt": "Q45 Q45670", "es-es": "Q29", "es-mx": "Q96 Q414 Q298 Q739 Q241 Q77 Q717 Q419 Q786 Q733 Q750 Q736 Q800",
    "fr-fr": "Q142 Q70972", "nl-nl": "Q29999 Q55 Q170072", "nl-be": "Q31", "zh-tw": "Q865",
}.items() for k in ks.split()}

LANG_ALIAS = {"no": "nb", "zh-classical": "lzh", "sr-cyrl": "sr", "sr-latn": "sr-el", "zh-yue": "yue", "arz": "ar", "iw": "he"}
ZH = ("zh", "yue", "lzh")
CYRILLIC, ARABIC = {"ru", "uk", "be", "bg", "mk", "kk", "mn", "sr"}, {"ar", "fa", "ur", "ckb"}
SCRIPT = {**{l: "CYRILLIC" for l in CYRILLIC}, **{l: "ARABIC" for l in ARABIC}, "el": "GREEK", "grc": "GREEK", "he": "HEBREW", "yi": "HEBREW",
          "ko": "HANGUL", "hi": "DEVANAGARI", "mr": "DEVANAGARI", "ne": "DEVANAGARI", "bn": "BENGALI", "ta": "TAMIL", "te": "TELUGU", "ml": "MALAYALAM",
          "gu": "GUJARATI", "pa": "GURMUKHI", "kn": "KANNADA", "or": "ORIYA", "si": "SINHALA", "th": "THAI", "ka": "GEORGIAN", "hy": "ARMENIAN",
          "bo": "TIBETAN", "km": "KHMER", "my": "MYANMAR", "lo": "LAO", "zh": "CJK", "yue": "CJK", "lzh": "CJK"}
OPEN_SCRIPT = {"ja", "ku", "sr-el", "uz", "az", "mis", "mul", "und", "ota", "sa", "tt", "arc", "syc", "cop"}   # several scripts, or not checked
PATRONYMIC = re.compile(r"(вич|вна|ична|ич|івна|ївна)$")
OLD_RUSSIAN = re.compile(r"ъ(\s|-|$)|[іѣѳѡ]")
RUSSIAN_STATES = {"Q159", "Q34266", "Q15180", "Q2184", "Q186096"}   # multilingual, so not in COUNTRY_Q
HONORIFIC = re.compile(r"\b(highness|majesty|prince|princess|prinz|prinzessin|duke|duchess|duc|duchesse|herzog|herzogin)\b", re.I)
SUFFIX = {"jr", "sr", "ii", "iii", "iv"}

def base(lang):
    """Wikidata language code -> the code used by the app (regional variants collapse, Yue and Classical Chinese stay apart)."""
    lang = LANG_ALIAS.get(lang.lower(), lang.lower())
    return lang if lang in ("sr-el", "yue", "lzh") else lang.split("-")[0]

def script_ok(text, lang):
    if lang in OPEN_SCRIPT:
        return True
    want = SCRIPT.get(lang, "LATIN")
    names = [unicodedata.name(c, "") for c in text if c.isalpha()]
    hits = sum(n.startswith(want) for n in names)
    return bool(names) and hits * 2 > len(names)

def tidy(text, lang):
    text = re.sub(r"\s*[(（][^)）]*[)）]\s*$", "", unicodedata.normalize("NFC", text)).strip()
    text = re.sub("[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]", "", text)   # invisible marks; ZWNJ / ZWJ belong to the spelling
    if lang in CYRILLIC:   # stress marks are a dictionary aid; й / ё / ї keep their own marks
        text = unicodedata.normalize("NFC", re.sub("[\u0300\u0301]", "", unicodedata.normalize("NFD", text)))
        if text.count(",") == 1:   # "Толстой, Лев Николаевич"
            last, first = text.split(",")
            text = f"{first.strip()} {last.strip()}"
    if lang in ARABIC:   # optional vowel marks
        text = re.sub("[\u064b-\u0652\u0670]", "", text)
    if lang in ("ja", "zh", "yue", "lzh"):
        text = re.sub(r"(?<=[\u3040-\u30ff\u3400-\u9fff])\s+(?=[\u3040-\u30ff\u3400-\u9fff])", "", text)
    return re.sub(r"\s+", " ", text)

def fold(text):
    text = unicodedata.normalize("NFKD", text).casefold()
    return "".join(c for c in text if not unicodedata.combining(c))

def tokens(text):
    return re.findall(r"[^\W_]+", fold(text))

def shorten(text, lang, label):
    """Prefer the everyday form when it only drops words of the full form; drop the East Slavic patronymic."""
    words, short = tokens(text), tokens(label or "")
    if 2 <= len(short) < len(words) and short[-1] == words[-1]:
        rest = iter(words)
        if all(word in rest for word in short):
            text = label
    elif len(short) == 1 and len(words) > 1 and short[0] == words[0] and lang in ("grc", "ar", "la"):
        text = label   # mononym + epithet or lineage
    if lang == "ru" and label and OLD_RUSSIAN.search(text.lower()):
        text = label   # pre-1918 spelling
    parts = text.split(" ")
    if lang in ("ru", "uk", "be", "bg") and len(parts) == 3 and PATRONYMIC.search(parts[1].lower()):
        text = f"{parts[0]} {parts[2]}"
    elif lang in ("ru", "uk") and len(parts) == 3 and re.search(r"(ович|евич|йович|овна|евна|івна|ївна)$", parts[2].lower()):
        text = f"{parts[1]} {parts[0]}"   # "Шевченко Тарас Григорович"
    return text

def alike(word, words):
    return any(SequenceMatcher(None, word, w).ratio() >= 0.65 for w in words)

def renamed(known, text):
    """True when the name in use and the stated name share no surname (David Bowie / David Robert Jones, Edward VIII / Edward ... Windsor)."""
    a, b = ([w for w in tokens(t) if w not in ("jr", "sr")] for t in (known, text))
    return bool(a and b) and not alike(a[-1], b) and not alike(b[-1], a)

def label_in(raw, lang, own=False):
    """The person's label in `lang`; own=True ignores the shared "mul" label (except for English, its usual source)."""
    by_lang = {code: text for text, codes in (raw.get("labels") or {}).items() for code in codes}
    order = {"zh": ("zh-hant", "zh-tw", "zh", "zh-hans", "zh-cn"), "yue": ("yue", "zh-hk", "zh-hant"), "nb": ("nb", "no"), "ar": ("ar", "arz")}.get(lang, (lang,))
    # Identical Latin labels are being merged into "mul" on Wikidata, so a missing Latin label means "same as mul".
    for code in (*order, *(("mul",) if lang not in SCRIPT and lang not in OPEN_SCRIPT and (not own or lang == "en") else ())):
        if code in by_lang:
            text = tidy(by_lang[code], lang)
            if script_ok(text, lang):
                return text
    return None

def languages(raw):
    """-> ordered {lang: 'm' | 'u' | 'c'}"""
    out = {}
    for prop, mark, table in (("P103", "m", LANG_Q), ("P1412", "u", LANG_Q), ("P27", "c", COUNTRY_Q)):
        for value, *_ in raw.get(prop, ()):
            if value in table:
                out.setdefault(table[value], mark)
    return out

def native_language(raw):
    """The one language that is certain enough to read the native name from a label, else None."""
    mother = {LANG_Q[v] for v, *_ in raw.get("P103", ()) if v in LANG_Q}
    if len(mother) == 1:
        return mother.pop()
    if mother:
        return None
    used = {LANG_Q.get(v) for v, *_ in raw.get("P1412", ())}
    lands = {COUNTRY_Q.get(v) for v, *_ in raw.get("P27", ())}
    home = lands.pop() if len(lands) == 1 else None
    if home and (not used or home in used):
        return home
    if used - {"en", "de", "fr", "la"} == {"ru"} and RUSSIAN_STATES & {v for v, *_ in raw.get("P27", ())}:
        return "ru"
    if "grc" in used and used <= {"grc", "el", "la"}:
        return "grc"
    return used.pop() if len(used) == 1 and not (home or lands) else None

def accent(raw, lang):
    found = {ACCENT_Q.get(v) for v, *_ in raw.get("P27", ())}
    found = {a for a in found if a and a.split("-")[0] == lang} if None not in found else set()
    return found.pop() if len(found) == 1 else "zh-yue" if lang == "yue" else None

def choose(raw, override=None):
    """-> [(text, lang, role, kana, src)], main name first; [] when no native form is certain."""
    if override:
        return [(override["main"][1], override["main"][0], "native", None, "manual")] + [
            (text, lang, role, None, "manual") for role, lang, text in override.get("other", ())]
    langs = languages(raw)
    mother = {l for l, mark in langs.items() if mark == "m"}
    # English beside another native name is usually the adopted one, unless English is all the evidence points to (T. E. Lawrence).
    anglophone = "en" in mother or (not mother and any(COUNTRY_Q.get(v) == "en" for v, *_ in raw.get("P27", ())))
    given = []
    for i, (value, preferred, *kana) in enumerate(raw.get("P1559", ())):
        if not isinstance(value, list):
            continue
        lang = base(value[0])
        if lang in ("mul", "mis", "und") and len(mother) == 1:
            lang = next(iter(mother))
        text = tidy(value[1], lang)
        if text and script_ok(text, lang):
            # preferred > mother tongue > not English beside another name > another language of this person > order
            score = (not preferred, lang not in mother, lang == "en" if not anglophone else lang != "en", lang not in langs, i)
            given.append((score, text, lang, kana[0] if kana else None))
    given.sort()
    out = []
    if given:
        _, text, lang, kana = given[0]
        known = label_in(raw, lang, own=True)
        if known and lang not in (*ZH, "ja", "ko") and renamed(known, text):
            # "David Robert Jones" for David Bowie: the statement holds the legal name, the label the name in use.
            out.append((shorten(known, lang, None), lang, "native", None, "label"))
            if len(tokens(text)) <= 8 and not (lang == "ru" and OLD_RUSSIAN.search(text.lower())):
                out.append((text, lang, "birth", None, "p1559"))
        else:
            if text.islower() and lang not in SCRIPT:
                known = known or label_in(raw, lang)
            if known and len(tokens(known)) <= len(tokens(text)) and lang not in (*ZH, "ja", "ko"):
                text = known   # same name in the form in use: "Humphry", not "Humphrey", Davy; "Steve", not "Stephen Kevin", Bannon
            out.append((shorten(text, lang, label_in(raw, lang)), lang, "native", kana if lang == "ja" else None, "p1559"))
    else:
        lang = native_language(raw)
        text = label_in(raw, lang) if lang else None
        if not text:
            return []
        out.append((shorten(text, lang, None), lang, "native", None, "label"))
    main, lang, *_ = out[0]
    if lang == "ja" and not out[0][3]:
        kana = next((v for v, *_ in raw.get("P1814", ()) if isinstance(v, str)), None)
        out[0] = (*out[0][:3], kana, out[0][4])
    second = next(((text, l) for _, text, l, _ in given[1:] if l == "en" and lang != "en"), None)
    if second:
        out.append((shorten(second[0], "en", label_in(raw, "en")), "en", "other", None, "p1559"))
    for value, _, *_ in raw.get("P1477", ()):
        if not isinstance(value, list) or any(o[2] == "birth" for o in out) or HONORIFIC.search(value[1]):
            continue
        birth_lang = base(value[0])
        text = tidy(value[1], birth_lang)
        if not text or birth_lang in ("mul", "mis", "und") or not script_ok(text, birth_lang) or any(fold(text) == fold(o[0]) for o in out):
            continue
        words, names = [w for w in tokens(text) if w not in SUFFIX], tokens(main)
        if birth_lang in (*ZH, "ja", "ko"):
            distinct = birth_lang == lang or (birth_lang in ZH and lang in ZH)
        elif SCRIPT.get(birth_lang) != SCRIPT.get(lang) or len(words) < 2:
            distinct = False   # another spelling of the same name, not another name
        else:
            surname = words[0 if birth_lang in ("vi", "hu") else -1]
            expanded = len(names) > 1 and set(names) <= set(words)   # "Claudia Sheinbaum" + second surname
            distinct = not alike(surname, names) and not expanded and len(words) <= 8
        if distinct:
            out.append((text, birth_lang, "birth", None, "p1477"))
            break
    return out

def load_overrides():
    data = json.loads(Path(__file__).with_name("person_name_overrides.json").read_text(encoding="utf-8"))
    return {int(k[1:]): v for k, v in data.items() if k.startswith("Q")}

def ro(path):
    return Path(path).resolve().as_uri() + "?mode=ro"

DDL = """
CREATE TABLE {0}person_name(node INTEGER, ord INTEGER, text TEXT, lang TEXT, role TEXT, kana TEXT, src TEXT, PRIMARY KEY(node, ord)) WITHOUT ROWID;
CREATE TABLE {0}person_lang(node INTEGER PRIMARY KEY, langs TEXT, accent TEXT);
"""

def recreate(db, prefix=""):
    for table in ("person_name", "person_lang"):
        db.execute(f"DROP TABLE IF EXISTS {prefix}{table}")
    for statement in DDL.format(prefix).split(";"):
        if statement.strip():
            db.execute(statement)

def build(a):
    overrides = load_overrides()
    with closing(sqlite3.connect(a.side)) as db:
        if not db.execute("SELECT 1 FROM meta WHERE k='scan:done'").fetchone() and not a.partial:
            raise SystemExit("finish the Wikidata scan first (or pass --partial for a preview)")
        names, langs, count = [], [], Counter()
        db.execute("BEGIN")
        recreate(db)
        read = db.cursor().execute("SELECT node, data FROM person_raw ORDER BY node")
        def flush():
            db.executemany("INSERT INTO person_name VALUES (?,?,?,?,?,?,?)", names)
            db.executemany("INSERT INTO person_lang VALUES (?,?,?)", langs)
            names.clear(); langs.clear()
        for node, blob in read:
            raw = json.loads(zlib.decompress(blob))
            chosen = choose(raw, overrides.get(node))
            names += [(node, i, *row) for i, row in enumerate(chosen)]
            spoken = ",".join(f"{l}:{m}" for l, m in languages(raw).items())
            tone = accent(raw, chosen[0][1]) if chosen else None
            if spoken or tone:
                langs.append((node, spoken, tone))
            count[chosen[0][4] if chosen else "none"] += 1
            if len(names) > 20000: flush()
        flush()
        db.commit()
        print(json.dumps(count))

def merge(a):
    with closing(sqlite3.connect(Path(a.atlas).resolve().as_uri() + "?mode=rw", uri=True)) as db:
        db.execute("ATTACH DATABASE ? AS src", (ro(a.side),))
        db.execute("BEGIN IMMEDIATE")
        recreate(db, "main.")
        for table in ("person_name", "person_lang"):
            db.execute(f"INSERT INTO main.{table} SELECT * FROM src.{table} WHERE node IN (SELECT id FROM main.node) ORDER BY node")
        db.execute("INSERT OR REPLACE INTO meta VALUES ('names_built_at', ?)", (str(int(time.time() * 1000)),))
        db.commit()
        print(db.execute("SELECT count(*), count(DISTINCT node) FROM main.person_name").fetchone())

def report(a):
    with closing(sqlite3.connect(ro(a.atlas), uri=True)) as db:
        db.execute("ATTACH DATABASE ? AS s", (ro(a.side),))
        rows = db.execute("""SELECT n.id, n.zh, n.en, p.text, p.lang, p.src, (SELECT group_concat(role || ' ' || lang || ' ' || text, ' | ') FROM s.person_name o
            WHERE o.node = n.id AND o.ord > 0), l.accent, l.langs FROM node n JOIN s.person_raw r ON r.node = n.id
            LEFT JOIN s.person_name p ON p.node = n.id AND p.ord = 0 LEFT JOIN s.person_lang l ON l.node = n.id
            WHERE n.kind = 'person' AND n.redirect IS NULL AND n.zh IS NOT NULL ORDER BY n.rank DESC LIMIT ?""", (a.top,)).fetchall()
        if a.list:
            for row in rows: print("\t".join("" if v is None else str(v) for v in row))
        for lo, hi in ((0, 2000), (2000, 15000), (15000, 60000)):
            part = rows[lo:hi]
            if part: print(f"rank {lo}-{lo + len(part)}: {sum(bool(r[3]) for r in part) * 100 / len(part):.1f}% named", dict(Counter(r[5] or "none" for r in part)))

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("build", "merge", "report"):
        p = sub.add_parser(name)
        p.add_argument("atlas"); p.add_argument("side")
        if name == "build": p.add_argument("--partial", action="store_true")
        if name == "report":
            p.add_argument("--top", type=int, default=60000); p.add_argument("--list", action="store_true")
    a = ap.parse_args()
    {"build": build, "merge": merge, "report": report}[a.cmd](a)

if __name__ == "__main__": main()
