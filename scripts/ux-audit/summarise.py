"""docs/ux-audit-2026-11: summarise test-results/ux-audit/*.json into Markdown tables (stdout)."""
import json, sys, collections
kind = sys.argv[1]
path = sys.argv[2]
d = json.load(open(path))
if kind == "audit":
    print("| Size · area | Off-scale icons | Targets < 44 px |")
    print("|---|---|---|")
    for k, v in d.items():
        f = v["findings"]
        note = " (skipped: no session)" if v.get("skipped") else ""
        print(f"| {k}{note} | {sum(x['kind']=='icon-size' for x in f)} | {sum(x['kind']=='tap-target' for x in f)} |")
    top = collections.Counter()
    for v in d.values():
        for x in v["findings"]:
            top[(x["kind"], x["page"], x["what"][:60])] += 1
    print("\nMost frequent findings:\n")
    for (k, p, w), n in top.most_common(12):
        print(f"- {k} on `{p}`: {w} ×{n}")
else:
    print("| Check | Result | Detail |")
    print("|---|---|---|")
    for r in d["results"]:
        print(f"| {r['check']} | {'PASS' if r['pass'] else 'FAIL'} | {r['detail']} |")
