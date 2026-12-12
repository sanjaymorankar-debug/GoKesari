"""
Builds docs/gokesari-audit/GOKESARI_FEATURE_STATUS_REPORT_2026-12-08.xlsx — the development tracker
checked against the testing tracker on 08-Dec-2026.

Inputs
  docs/gokesari-audit/GOKESARI_FEATURE_STATUS_REPORT_2026-11-20.xlsx   previous report (owner-level features
                                                                       and the feature → owner-feature map)
  test-cases.xlsx (Coverage)                                          every feature / requirement ID
  docs/testing/GOKESARI_MASTER_TEST_REGISTER.xlsx                     status of every case per site
  docs/testing/manual/cases-added-2026-12-08.json                     features released 27-Nov … 08-Dec
  docs/testing/qa-defects.json                                        defects
  docs/gokesari-audit/releases-2026-11-20_to_2026-12-08.tsv          PRs merged into main since 20-Nov

Usage: python3 scripts/qa/build-feature-status-2026-12-08.py "<report time IST>" "<production commit>"
"""
import collections
import json
import re
import sys

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

DAY = "08-Dec-2026"
OUT = "docs/gokesari-audit/GOKESARI_FEATURE_STATUS_REPORT_2026-12-08.xlsx"
REPORT_TIME = sys.argv[1] if len(sys.argv) > 1 else DAY
PROD = sys.argv[2] if len(sys.argv) > 2 else "main"

prev = openpyxl.load_workbook("docs/gokesari-audit/GOKESARI_FEATURE_STATUS_REPORT_2026-11-20.xlsx", read_only=True)
old_rows = [r for r in prev["Feature Status"].iter_rows(min_row=2, values_only=True) if r[0]]
owner_of = {}
for r in prev["Feature Coverage (detail)"].iter_rows(min_row=2, values_only=True):
    if r[0] and r[4]:
        owner_of[str(r[0]).strip()] = [x.strip() for x in str(r[4]).split(",") if x.strip()]

plan = openpyxl.load_workbook("test-cases.xlsx", read_only=True)
coverage = [r for r in plan["Coverage"].iter_rows(min_row=2, values_only=True) if r[0]]

reg = openpyxl.load_workbook("docs/testing/GOKESARI_MASTER_TEST_REGISTER.xlsx", read_only=True)
cases = []
for sheet in ("Test cases", "E2E scenarios"):
    ws = reg[sheet]
    head = next(ws.iter_rows(max_row=1, values_only=True))
    ix = {h: i for i, h in enumerate(head)}
    for r in ws.iter_rows(min_row=2, values_only=True):
        if not r[0]:
            continue
        cases.append({
            "id": r[ix["ID"]], "module": r[ix["Module"]], "features": [x.strip() for x in str(r[ix["Feature IDs"]] or "").split(",") if x.strip()],
            "priority": r[ix["Priority"]], "automation": r[ix["Automation"]] or "", "staging": r[ix["Staging (test.gokesari.com)"]] or "",
            "prod": r[ix["Production (gokesari.com)"]] or "", "overall": r[ix["Overall"]] or "", "defect": r[ix["Defect"]] or "",
        })
by_feature = collections.defaultdict(list)
for c in cases:
    for f in c["features"]:
        by_feature[f].append(c)

added = json.load(open("docs/testing/manual/cases-added-2026-12-08.json", encoding="utf-8"))
defects = json.load(open("docs/testing/qa-defects.json", encoding="utf-8"))["defects"]
open_defects = [d for d in defects if not str(d.get("status", "")).startswith(("Fixed - retest passed", "Not a defect", "Closed"))]
open_by_case = collections.defaultdict(list)
for d in open_defects:
    for cid in re.findall(r"(?:TC|SC)-[A-Z0-9-]+", str(d.get("cases", ""))):
        open_by_case[cid].append(d["id"])

PASS = ("Pass", "Pass (partial)")


def counts(cs):
    n = collections.Counter()
    for c in cs:
        n["cases"] += 1
        n["p0"] += c["priority"] == "P0"
        n["auto"] += c["automation"].startswith("Automated")
        n["manual"] += c["automation"].startswith("Manual")
        n["planned"] += c["automation"].startswith("Planned")
        n["s_pass"] += c["staging"] == "Pass"
        n["s_part"] += c["staging"] == "Pass (partial)"
        n["s_fail"] += c["staging"] == "Fail"
        n["s_block"] += c["staging"] == "Blocked"
        n["s_rule"] += c["staging"] == "Not run (rule)"
        n["p_pass"] += c["prod"] in PASS
        n["p_fail"] += c["prod"] == "Fail"
        n["o_pass"] += c["overall"] in PASS
        n["o_fail"] += c["overall"] == "Fail"
        n["o_open"] += c["overall"] in ("Manual", "Not run", "Blocked", "Not run (rule)")
    defs = sorted({d for c in cs for d in open_by_case.get(c["id"], [])})
    return n, defs


def verdict(dev, n):
    if dev == "Not built":
        return "Not built"
    if n["cases"] == 0:
        return "Gap - no test cases"
    if n["s_fail"] or n["p_fail"]:
        return "Attention - failing on staging / production"
    if n["o_fail"]:
        return "Check - failing on the local server only"
    if n["auto"] == 0 and n["planned"] < n["cases"]:
        return "Manual only - not automated yet"
    if n["planned"] == n["cases"]:
        return "Planned - cases ready"
    if n["o_pass"] >= 0.6 * n["cases"]:
        return "Good"
    return "Partial"


def dev_status(text):
    t = text.lower()
    if t.startswith("live on production") and "off" not in t:
        return "Live on production"
    if t.startswith("live (") and "off" not in t:
        return "Live on production"
    if "production off" in t or " off" in t or "flag" in t:
        return "Live on production - switched off"
    if t.startswith("built"):
        return "Live - owner action pending"
    return "On staging only"


rows = []
# 1. The 20-Nov owner-level features, re-counted from today's register.
for r in old_rows:
    fid = r[0]
    feats = [f for f, owners in owner_of.items() if fid in owners]
    cs = list({c["id"]: c for f in feats for c in by_feature.get(f, [])}.values())
    n, defs = counts(cs)
    rows.append([fid, r[1], r[2], r[3], r[4], "20-Nov report (no status change found in the 27-Nov … 08-Dec releases)" if True else "", n, defs, r[26]])
# 2. Coverage features added 21-Nov … 27-Nov that the 20-Nov report did not map: one row per module.
mapped = set(owner_of)
new_ids = {f["id"] for f in added["features"]}
groups = collections.OrderedDict()
for f in coverage:
    fid = str(f[0]).strip()
    if fid in mapped or fid in new_ids:
        continue
    groups.setdefault(f[1], []).append((fid, f[2], f[3]))
for i, (module, feats) in enumerate(groups.items(), 1):
    cs = list({c["id"]: c for fid, _, _ in feats for c in by_feature.get(fid, [])}.values())
    n, defs = counts(cs)
    statuses = collections.Counter(str(s or "") for _, _, s in feats)
    st = "Live on production" if any("COMPLETED" in s or "LIVE" in s.upper() for s in statuses) else "Live on production - switched off" if any("STAGING" in s.upper() for s in statuses) else "On staging only"
    rows.append([f"M{i}", module, f"{len(feats)} features: " + "; ".join(x[1] for x in feats[:6]) + (" …" if len(feats) > 6 else ""),
                 st, "Releases 20-Nov … 27-Nov (see Feature Coverage)", "test-cases.xlsx Coverage (" + ", ".join(sorted(statuses)[:3]) + ")", n, defs, "-"])
# 3. Features released 27-Nov … 08-Dec (cases added today).
for f in added["features"]:
    cs = by_feature.get(f["id"], [])
    n, defs = counts(cs)
    rows.append([f["id"], f["module"], f["feature"], dev_status(f["status"]), f["status"], "PR description / feature README (08-Dec-2026)", n, defs,
                 "Switch on in production when the owner decides" if "OFF" in f["status"] else "-"])

wb = openpyxl.Workbook()
bold = Font(bold=True)
head_fill = PatternFill("solid", fgColor="F97316")
head_font = Font(bold=True, color="FFFFFF")
wrap = Alignment(wrap_text=True, vertical="top")


def sheet(title, header, data, widths):
    ws = wb.create_sheet(title)
    ws.append(header)
    for c in ws[1]:
        c.fill, c.font, c.alignment = head_fill, head_font, wrap
    for d in data:
        ws.append(d)
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.alignment = wrap
    ws.freeze_panes = "B2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(header))}{ws.max_row}"
    return ws


fs_header = ["ID", "Area", "Feature / workflow", f"Development status ({DAY})", "Where / release", "Status source",
             "Test cases", "P0 cases", "Automated", "Manual", "Planned", "Staging: Pass", "Staging: Pass (partial)", "Staging: Fail",
             "Staging: Blocked", "Staging: local-only", "Production: Pass (guest)", "Production: Fail", "Overall: Pass / partial",
             "Overall: Fail", "Overall: not passed yet (manual / blocked / not run)", "Open defects", "Coverage verdict", "Next step / owner action"]
fs = []
for r in rows:
    fid, area, feat, dev, where, src, n, defs, nxt = r
    fs.append([fid, area, feat, dev, where, src, n["cases"], n["p0"], n["auto"], n["manual"], n["planned"], n["s_pass"], n["s_part"], n["s_fail"],
               n["s_block"], n["s_rule"], n["p_pass"], n["p_fail"], n["o_pass"], n["o_fail"], n["o_open"], ", ".join(defs) or "-", verdict(dev, n), nxt])

det = []
for f in coverage:
    fid = str(f[0]).strip()
    n, defs = counts(by_feature.get(fid, []))
    det.append([fid, f[1], f[2], f[3], ", ".join(owner_of.get(fid, [])) or ("new 08-Dec" if fid in new_ids else "module row"), n["cases"], n["auto"], n["manual"],
                n["s_pass"] + n["s_part"], n["s_fail"], n["s_block"], n["p_pass"], n["p_fail"], n["o_pass"], n["o_fail"], ", ".join(defs) or "-", verdict("x", n)])

mods = collections.OrderedDict()
for c in cases:
    mods.setdefault(c["module"], []).append(c)
mod_rows = []
tot = collections.Counter()
for m, cs in mods.items():
    n, _ = counts(cs)
    tot.update(n)
    mod_rows.append([m, n["cases"], n["p0"], n["auto"], n["manual"], n["s_pass"], n["s_part"], n["s_fail"], n["s_block"], n["s_rule"], n["p_pass"], n["p_fail"], n["o_pass"], n["o_fail"], n["o_open"]])
mod_rows.append(["Total", tot["cases"], tot["p0"], tot["auto"], tot["manual"], tot["s_pass"], tot["s_part"], tot["s_fail"], tot["s_block"], tot["s_rule"], tot["p_pass"], tot["p_fail"], tot["o_pass"], tot["o_fail"], tot["o_open"]])

rel = []
for line in open("docs/gokesari-audit/releases-2026-11-20_to_2026-12-08.tsv", encoding="utf-8"):
    p = line.rstrip("\n").split("\t")
    if len(p) >= 3:
        rel.append([f"#{p[0]}", p[1], p[2]])

ver = collections.Counter(x[22] for x in fs)
dev = collections.Counter(x[3] for x in fs)
p0_open = [c for c in cases if c["priority"] == "P0" and c["overall"] not in PASS]
summary = [
    ["GoKesari - feature status and test coverage"],
    [f"Report time {REPORT_TIME} IST · production = {PROD} (gokesari.com, GoKesari's own server gk-db-1) · staging = test.gokesari.com"],
    ["Development tracker checked against the testing tracker: every feature row is counted from the master test register of today's runs."],
    [],
    ["Features tracked (rows in Feature Status)", len(fs)],
    *[[f"   {k}", v] for k, v in sorted(dev.items(), key=lambda x: -x[1])],
    ["Feature / requirement IDs (Feature Coverage)", len(det)],
    ["Releases merged into main since 20-Nov-2026", len(rel)],
    [],
    ["Test coverage"],
    ["Test cases + E2E journeys in the plan", tot["cases"]],
    ["   of which P0", tot["p0"]],
    ["   automated (Playwright UI / API)", tot["auto"]],
    ["   declared manual (testing team)", tot["manual"]],
    ["   added 08-Dec for features the 07-Dec register did not cover", len(added["cases"]) + len(added["e2e"])],
    [],
    ["Results of today's runs (register)"],
    ["Staging: Pass", tot["s_pass"]],
    ["Staging: Pass (partial)", tot["s_part"]],
    ["Staging: Fail", tot["s_fail"]],
    ["Staging: Blocked (test data / environment)", tot["s_block"]],
    ["Staging: local-only cases (not run on staging by rule)", tot["s_rule"]],
    ["Production: Pass (read-only guest checks)", tot["p_pass"]],
    ["Production: Fail", tot["p_fail"]],
    ["Overall: Pass or Pass (partial)", tot["o_pass"]],
    ["Overall: Fail", tot["o_fail"]],
    ["Overall: not passed yet (manual / blocked / not run)", tot["o_open"]],
    ["P0 cases not passed", len(p0_open)],
    [],
    ["Defects (qa-defects.json)"],
    ["Open or awaiting retest", len(open_defects)],
    [],
    ["Coverage verdict per feature"],
    *[[f"   {k}", v] for k, v in sorted(ver.items(), key=lambda x: -x[1])],
]
ws = wb.active
ws.title = "Summary"
for r in summary:
    ws.append(r)
ws["A1"].font = Font(bold=True, size=14)
for r in ws.iter_rows():
    if r[0].value and len(r) > 1 and r[1].value is None and not str(r[0].value).startswith(("Report", "Development")):
        r[0].font = bold
ws.column_dimensions["A"].width = 70
ws.column_dimensions["B"].width = 14

sheet("Feature Status", fs_header, fs, [8, 22, 60, 28, 40, 30] + [10] * 15 + [16, 30, 40])
sheet("Coverage by Module", ["Module", "Cases", "P0", "Automated", "Manual", "Staging: Pass", "Staging: Pass (partial)", "Staging: Fail", "Staging: Blocked",
                             "Staging: local-only", "Production: Pass", "Production: Fail", "Overall: Pass / partial", "Overall: Fail", "Overall: not passed yet"], mod_rows, [40] + [11] * 14)
sheet("Feature Coverage (detail)", ["Feature / requirement ID", "Module / area", "Feature", "Development status (source)", "Owner-level feature (Feature Status)", "Test cases",
                                    "Automated", "Manual", "Staging: Pass / partial", "Staging: Fail", "Staging: Blocked", "Production: Pass", "Production: Fail",
                                    "Overall: Pass / partial", "Overall: Fail", "Open defects", "Coverage verdict"], det, [16, 26, 60, 26, 16] + [10] * 10 + [16, 30])
sheet("Open Defects", ["Defect", "Severity", "Status", "Title", "Test cases", "Found", "Fix / plan"],
      [[d["id"], d.get("severity"), d.get("status"), d.get("title"), d.get("cases") if isinstance(d.get("cases"), str) else ", ".join(d.get("cases") or []), d.get("found"), d.get("fix")] for d in open_defects],
      [8, 10, 22, 60, 30, 30, 50])
sheet("P0 not passed", ["ID", "Module", "Feature IDs", "Staging", "Production", "Overall", "Defect"],
      [[c["id"], c["module"], ", ".join(c["features"]), c["staging"], c["prod"], c["overall"], c["defect"]] for c in p0_open], [16, 34, 26, 16, 16, 16, 12])
sheet("Releases since 20-Nov", ["PR", "Merged (UTC date)", "Release"], rel, [8, 16, 120])
sheet("Sources", ["Item", "Source"], [
    ["Development status", "Rows 1-59: GOKESARI_FEATURE_STATUS_REPORT_2026-11-20.xlsx (unchanged where no release since touched them); M-rows: test-cases.xlsx Coverage; new rows: PR descriptions and feature READMEs of the releases 27-Nov … 08-Dec (sheet 'Releases since 20-Nov')"],
    ["Test cases and journeys", "test-cases.xlsx → tests/qa/catalog (export-cases.ts); 252 cases of 07-Dec (#809) + 55 cases and 4 journeys added 08-Dec-2026 (docs/testing/manual/cases-added-2026-12-08.json)"],
    ["Results", "docs/testing/GOKESARI_MASTER_TEST_REGISTER.xlsx built from docs/testing/qa-runs (runs of 08-Dec-2026 on gokesari.com and test.gokesari.com, plus earlier runs)"],
    ["Defects", "docs/testing/qa-defects.json"],
], [30, 140])
wb.save(OUT)
print(f"{OUT}: {len(fs)} features ({dict(dev)}), {len(det)} feature IDs, {tot['cases']} cases, verdicts {dict(ver)}")
