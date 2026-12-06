#!/usr/bin/env python3
"""Static checks run by the test suite (tests/test_code.py) on every push.

1. Globals: the js/ files share one global scope (classic scripts, loaded in index.html order), so two files
   declaring the same top-level name silently break each other. Fails on any duplicate, and on a js/ file that
   index.html doesn't load (or the reverse).
2. Escaping: every value put into the page with innerHTML must be escaped. Fails when an innerHTML template
   inserts a text-like field (name, label, location...) without esc() or one of the number formatters.

Usage: python3 tools/check_code.py   (exit code 1 and a list of problems if anything fails)
"""
import pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
TEXTY = r"(?:n|name|full|rn|ln|ch|grp|pn|cat|why|how|corp|label|note|to|title|base|where|w|msg|text|sysName|group)"
SAFE_CALLS = ("esc(", "isk(", "int(", "short(", "pct(", "IMG(", "BPIMG(", "dur(", "ago(", "secTxt(")


def code_mask(src):
    """For each character: its bracket depth if it is code, or -1 inside a string, template text, regex or comment."""
    mask, depth, j, mode, stack = [-1] * len(src), 0, 0, None, []
    while j < len(src):
        c = src[j]
        if mode in ("'", '"', "/"):
            if c == "\\": j += 2; continue
            if c == mode or (mode == "/" and c == "\n"): mode = None
            j += 1; continue
        if mode == "`":
            if c == "\\": j += 2; continue
            if c == "`": mode = None; stack.pop()
            elif src.startswith("${", j): stack.append("${"); mode = None; depth += 1; j += 2; continue
            j += 1; continue
        if src.startswith("//", j):
            k = src.find("\n", j); j = len(src) if k < 0 else k; continue
        if src.startswith("/*", j):
            k = src.find("*/", j); j = len(src) if k < 0 else k + 2; continue
        mask[j] = depth
        if c in "'\"": mode = c
        elif c == "`": stack.append("`"); mode = "`"
        elif c == "/" and re.search(r"(?:[(,=:\[!&|?{};+\-*%<>~^]|\breturn)\s*$|^\s*$", src[max(0, j - 20):j]): mode = "/"
        elif c == "{": stack.append("{"); depth += 1
        elif c in "([": depth += 1
        elif c == "}":
            depth -= 1
            if stack and stack.pop() == "${":
                mode = "`"
        elif c in ")]": depth -= 1
        j += 1
    return mask


def statement(src, mask, i):
    """Text from i to the end of a top-level statement: ';' at the same depth, or a newline followed by code in
    column 0 (a new top-level statement in either the compact or the formatted style). Also returns the positions
    of commas at that depth."""
    d0, j, commas = mask[i] if mask[i] >= 0 else 0, i, []
    while j < len(src):
        c, dj = src[j], mask[j]
        if dj == d0:
            if c == ";": break
            if c == ",": commas.append(j - i)
        if dj != -1 and dj < d0: break
        if c == "\n" and j + 1 < len(src) and src[j + 1] not in " \t\n}])" and mask[j + 1] == d0 == 0: break
        j += 1
    return src[i:j], commas


def scan(src, i):
    return statement(src, code_mask(src), i)


def top_level_names(src):
    mask, names = code_mask(src), set()
    for m in re.finditer(r"(?<![\w$.])(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)", src):
        if mask[m.start()] == 0:
            names.add(m.group(1))
    for m in re.finditer(r"(?<![\w$.])(?:const|let|var)\s+", src):
        if mask[m.start()] != 0:
            continue
        text, commas = statement(src, mask, m.end())
        cuts = [0] + [c + 1 for c in commas] + [len(text)]
        for a, b in zip(cuts, cuts[1:]):
            mm = re.match(r"\s*([A-Za-z_$][\w$]*)\s*=", text[a:b])
            if mm:
                names.add(mm.group(1))
    return names


def check_globals():
    problems = []
    html = (ROOT / "index.html").read_text()
    loaded = re.findall(r'<script src="js/([\w-]+)\.js"></script>', html)
    files = sorted(p.stem for p in (ROOT / "js").glob("*.js"))
    for f in set(files) - set(loaded):
        problems.append(f"js/{f}.js exists but index.html doesn't load it")
    for f in set(loaded) - set(files):
        problems.append(f"index.html loads js/{f}.js, which doesn't exist")
    owner = {}
    for f in loaded:
        for n in top_level_names((ROOT / "js" / f"{f}.js").read_text()):
            if n in owner:
                problems.append(f"global name clash: '{n}' is declared in both js/{owner[n]}.js and js/{f}.js")
            else:
                owner[n] = f
    return problems


def check_escaping():
    problems = []
    for p in sorted((ROOT / "js").glob("*.js")):
        src = p.read_text()
        mask = code_mask(src)
        for m in re.finditer(r"\.innerHTML\s*=", src):
            if mask[m.start()] < 0:
                continue
            expr = statement(src, mask, m.end())[0]
            for im in re.finditer(r"\$\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}", expr):
                inner = im.group(1).strip()
                if inner.startswith(SAFE_CALLS) or inner.startswith(("`", "'", '"')):
                    continue
                if re.search(r"(?:^|[\s(?:|&])[\w$.\[\]]*\." + TEXTY + r"\s*$", inner) or re.fullmatch(r"[\w$.\[\]]*\." + TEXTY, inner):
                    line = src.count("\n", 0, m.start()) + 1
                    problems.append(f"{p.relative_to(ROOT)}:{line}: unescaped ${{{inner}}} in innerHTML — wrap it in esc()")
    return problems


if __name__ == "__main__":
    if "--globals" in sys.argv:  # for ESLint: every shared top-level name, as {name: "writable"}
        import json
        names = {}
        for f in sorted((ROOT / "js").glob("*.js")):
            names.update({n: "writable" for n in top_level_names(f.read_text())})
        print(json.dumps(names, indent=1, sort_keys=True))
        sys.exit(0)
    probs = check_globals() + check_escaping()
    for x in probs:
        print(x)
    print(f"{len(probs)} problem(s)")
    sys.exit(1 if probs else 0)
