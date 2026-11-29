"""Minimal Markdown → HTML for the UX audit report (headings, tables, lists, images, bold, code, links)."""
import sys, re, html, os
src, out = sys.argv[1], sys.argv[2]
base = os.path.dirname(os.path.abspath(src))
def inline(t):
    t = html.escape(t, quote=False)
    t = re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", lambda m: f'<img alt="{m[1]}" src="file://{os.path.join(base, m[2])}">', t)
    t = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', t)
    t = re.sub(r"`([^`]+)`", r"<code>\1</code>", t)
    t = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", t)
    return t
lines = open(src, encoding="utf-8").read().splitlines()
o, i = [], 0
while i < len(lines):
    l = lines[i]
    if l.startswith("|"):
        rows = []
        while i < len(lines) and lines[i].startswith("|"):
            rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")]); i += 1
        o.append("<table><tr>" + "".join(f"<th>{inline(c)}</th>" for c in rows[0]) + "</tr>")
        for r in rows[2:]: o.append("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>")
        o.append("</table>"); continue
    m = re.match(r"(#{1,4}) (.*)", l)
    if m: o.append(f"<h{len(m[1])}>{inline(m[2])}</h{len(m[1])}>")
    elif re.match(r"\s*[-*] ", l):
        o.append("<ul>")
        while i < len(lines) and re.match(r"\s*[-*] ", lines[i]):
            o.append(f"<li>{inline(re.sub(r'^\s*[-*] ', '', lines[i]))}</li>"); i += 1
        o.append("</ul>"); continue
    elif l.strip(): o.append(f"<p>{inline(l)}</p>")
    i += 1
css = "body{font:11px -apple-system,Helvetica,Arial,sans-serif;color:#222;margin:24px}h1{color:#C2410C}h2{border-bottom:2px solid #C2410C;padding-bottom:2px;margin-top:20px}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #ccc;padding:4px 6px;vertical-align:top;text-align:left}th{background:#FFF1E6}img{max-width:46%;margin:4px;border:1px solid #ddd}code{background:#f3f3f3;padding:0 3px}"
open(out, "w", encoding="utf-8").write(f"<!doctype html><meta charset=utf-8><style>{css}</style>" + "\n".join(o))
