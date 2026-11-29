"""Build the UX audit tracker. Usage: python3 tracker.py <out.xlsx> [prod-time-text]"""
import sys
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
out = sys.argv[1]
P = sys.argv[2] if len(sys.argv) > 2 else ""
T1 = "29 Nov 2026 15.46 IST (phase 1, #707 + #710 staging-verified)"
T2 = "29 Nov 2026 16.41 IST (phase 2, #708 staging-verified)"
ST = "On Prod, switch ON (min 3 items, 21.33 IST)" if P else "On Test"
STV = "On Prod" if P else "On Test"
R = "docs/ux-audit-2026-11/TEST_REPORT.md"
rows = [
 ("A1","Shop visibility ≥ 10 items + Coming soon / Notify me",ST,T1,"uxAudit2026.shopVisibility, minVisibleItems=10","Prod switch waits for owner: 10 of 11 live Prod shops would move to Coming soon."),
 ("A2","Out-of-stock shown greyed + Notify me; stock as a switch",ST,T1,"uxAudit2026.showOutOfStock, stockSwitch","No automatic change of Prod items; owners tap 'Mark all in stock' (undo 24 h)."),
 ("A3","Checkout: pickup panel, time chips, UPI/card for pickup, no identity wall before 1st order",ST,T1,"uxAudit2026.checkoutPayments, noIdentityBeforeFirstOrder","Paid sandbox UPI order DB-20261129-85I06S on Test. D-3: Cashfree sandbox shows UPI as QR only (external)."),
 ("A4","Product page lists every nearby shop selling the item",ST,T1,"uxAudit2026.checkoutPayments",""),
 ("A5","Search: all shops near me, Hindi/Marathi words, shop types, zero-result fallback",ST,T1,"uxAudit2026.searchAllShops","5 of 5 test searches useful (was 2 of 5)."),
 ("A6","Home categories with counts; Grocery = kirana + supermarket + convenience",ST,T1,"uxAudit2026.homeCategoryCounts","Empty tiles 6 → 0."),
 ("A7","Banners hidden when their backend / supply is missing",ST,T1,"uxAudit2026.hideUnavailableBanners",""),
 ("A8","No grade badges / owner name / draft policies on customer screens",ST,T1,"uxAudit2026.hideInternalLabels","Owner kept inside Shop info (E-Commerce Rules 2020)."),
 ("A9","Header + bottom navigation with Cart tab",ST,T1,"uxAudit2026.cartInBottomNav",""),
 ("A10","Data clean-up via Admin → Fix data queue; 'Hours not set'",ST,T2,"uxAudit2026.hoursNotSet (queue always available to admins)","Prod fixes are proposals only; an operator must apply them (blocked item)."),
 ("B-record","One shop-product record and one validation for every path",STV,T2,"uxAudit2026.stockSwitch","Stock defaults + MRP optional shared by form, Excel, bulk, voice."),
 ("B-My products","One My products screen: filters, bulk price, Mark in stock, Pause",ST,T2,"uxAudit2026.oneProductsScreen","Old manage pages redirect when switch on."),
 ("B-Excel","One 12-column Excel, Set/Add stock, old→new preview, error CSV",ST,T2,"uxAudit2026.oneProductsScreen","Round-trip test: only changed rows shown."),
 ("B-onboarding","One 7-step onboarding list, step 6 Add first products",ST,T2,"uxAudit2026.onboardingSevenSteps",""),
 ("B-master","Master-data clean-up queue (1 g packs, duplicates, placeholders, brand case)",ST,T2,"(admin queue)","Nothing changes until applied; every fix reversible. No GS1/MRP source (blocked)."),
 ("C1","Customer home",ST,T1,"uxAudit2026.*",""),
 ("C2","Shops near you (compact list)",ST,T2,"uxAudit2026.compactShopList",""),
 ("C3","Shop page (Call / WhatsApp / Directions tiles)",ST,T2,"uxAudit2026.shopPageActions",""),
 ("C4","Search",ST,T1,"uxAudit2026.searchAllShops",""),
 ("C5","Checkout",ST,T1,"uxAudit2026.checkoutPayments","D-1 cart overflow fixed in #708."),
 ("C6","Seller Central home (hidden-items prompt, first products card)",ST,T2,"uxAudit2026.stockSwitch",""),
 ("C7","My products",ST,T2,"uxAudit2026.oneProductsScreen","Owner added 10 items in 74.7 s; price visible to customers in 0.7 s."),
 ("C8","Onboarding step 6",ST,T2,"uxAudit2026.onboardingSevenSteps",""),
 ("D-icons","Icon scale 16/20/24/32, 44 px targets, lint rule, Playwright audit",STV,T2,"(visual, not switched)","Phone: off-scale icons 120 → 6, small targets 25 → 14. D-6 open: desktop seller menu + wide footer."),
 ("E-Android","Android app",STV,T2,"same rule","WebView of the site: arrives with the web deploy, no store build."),
 ("E-iOS","iOS app",STV,T2,"same rule","WebView of the site: no build needed."),
]
wb = Workbook(); ws = wb.active; ws.title = "UX audit 29-Nov-2026"
head = ["ID","Feature","Status","Owner","Test date-time (IST)","Prod date-time (IST)","Feature flag","Notes","Test report"]
ws.append(head)
for i,s,st,t,f,n in rows: ws.append([i,s,st,"Claude (session)",t,P,f,n,R])
for c in ws[1]: c.font=Font(bold=True,color="FFFFFF"); c.fill=PatternFill("solid",fgColor="C2410C")
for col,w in zip("ABCDEFGHI",[14,58,20,18,40,30,44,70,36]): ws.column_dimensions[col].width=w
for row in ws.iter_rows(min_row=2):
    for c in row: c.alignment=Alignment(wrap_text=True,vertical="top")
ws.freeze_panes="B2"
wb.save(out); print("saved",out)
