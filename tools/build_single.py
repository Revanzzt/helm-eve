#!/usr/bin/env python3
"""Bundle the site into one self-contained HTML file for offline use.

Usage:  python3 tools/build_single.py [output.html]
Default output: dist/helm.html

It inlines css/app.css, the js/*.js files (in the order index.html loads them)
and the images in assets/ as data URIs. No dependencies beyond Python 3.
"""
import base64, mimetypes, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else root / "dist" / "helm.html"
html = (root / "index.html").read_text(encoding="utf-8")

def data_uri(rel):
    p = root / rel
    mime = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
    return f"data:{mime};base64," + base64.b64encode(p.read_bytes()).decode()

# the hosted site's CSP allows only script files; the single-file copy inlines them, so drop it here
html = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>\n?', '', html)
# the offline copy counts nothing: drop the visit counter and its comment
html = re.sub(r'<!-- Anonymous visit counter.*?-->\n?<script data-goatcounter[^>]*></script>\n?', '', html, flags=re.S)
# stylesheets -> <style>, with fonts referenced from them (../assets/...) as data URIs
def css_inline(rel):
    css = (root / rel).read_text(encoding="utf-8")
    return re.sub(r"url\(\.\./(assets/[^)]+)\)", lambda m: f"url({data_uri(m.group(1))})" if (root / m.group(1)).exists() else m.group(0), css)
html = re.sub(r'<link rel="stylesheet" href="(css/[^"]+)">', lambda m: "<style>\n" + css_inline(m.group(1)) + "</style>", html)
# scripts -> inline, same order
html = re.sub(r'<script src="(js/[^"]+)"></script>',
              lambda m: "<script>\n" + (root / m.group(1)).read_text(encoding="utf-8").replace("</script", "<\\/script") + "</script>", html)
# images (src= and href=) -> data URIs
html = re.sub(r'(src|href)="(assets/[^"]+)"', lambda m: f'{m.group(1)}="{data_uri(m.group(2))}"', html)

out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(html, encoding="utf-8")
print(f"Wrote {out} ({out.stat().st_size // 1024} KB)")
