"""docs/ux-audit-2026-11: assemble TEST_REPORT.md from test-results/ux-audit/*.json (Test and Prod).

usage: python3 scripts/ux-audit/build-report.py <out.md> <header.md>
The header file carries the build/commit, environment and IST times written by hand.
"""
import json, os, sys, collections, glob

R = "test-results/ux-audit"
out, header = sys.argv[1], sys.argv[2]
lines = [open(header).read().rstrip(), ""]

def table(rows):
    s = ["| Check | Result | Detail |", "|---|---|---|"]
    for r in rows:
        res = "PASS" if r.get("pass") else "FAIL"
        det = str(r.get("detail", "")).replace("|", "/")
        if r.get("seconds") is not None:
            det = f"{r['seconds']} s — {det}"
        s.append(f"| {r['check']} | {res} | {det} |")
    return s

for host, title in [("test.gokesari.com", "Test — test.gokesari.com"), ("gokesari.com", "Prod — gokesari.com")]:
    lines += [f"## {title}", ""]
    for name, label in [(f"must-pass-{host}.json", "Must-pass guest checks"), (f"seller-{host}.json", "Seller checks (signed in, Test only)"), (f"timed-checks-{host}.json", "Timed flows (Test only)")]:
        p = os.path.join(R, name)
        if os.path.exists(p):
            d = json.load(open(p))
            lines += [f"### {label} — run {d.get('at','')} (UTC)", ""] + table(d["results"]) + [""]
    p = os.path.join(R, f"{host}.json")
    if os.path.exists(p):
        d = json.load(open(p))
        lines += ["### Icon and tap-target audit (375 × 812, 768 × 1024, 1366 × 768)", "", "| Size · area | Off-scale icons | Targets < 44 px |", "|---|---|---|"]
        for k, v in d.items():
            f = v["findings"]
            lines.append(f"| {k} | {sum(x['kind']=='icon-size' for x in f)} | {sum(x['kind']=='tap-target' for x in f)} |")
        top = collections.Counter()
        for v in d.values():
            for x in v["findings"]:
                top[(x["kind"], x["page"], x["what"][:70], round(x["width"]), round(x["height"]))] += 1
        lines += ["", "Most frequent remaining findings:", ""]
        for (k, pg, w, wd, ht), n in top.most_common(10):
            lines.append(f"- {k} · `{pg}` · {w} ({wd}×{ht} px) ×{n}")
        lines.append("")
    shots = sorted(glob.glob(os.path.join(R, f"{host}-*.png")))
    if shots:
        lines += ["### Screenshots", ""] + [f"![{os.path.basename(s)}](screenshots/{os.path.basename(s)})" for s in shots] + [""]

open(out, "w").write("\n".join(lines) + "\n")
print("wrote", out)
