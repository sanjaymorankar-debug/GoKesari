/**
 * NEW-007 tax invoice per order (rule invoicing).
 *
 * The shop is the supplier, so the invoice is the shop's: a TAX_INVOICE when
 * the shop has a GSTIN on record that is registered or verified, otherwise a
 * BILL_OF_SUPPLY (no tax charged — composition dealers and unregistered
 * shops). It is issued when the order is delivered (the point of supply),
 * inside the delivery's transaction under a savepoint, and also on first
 * request for an order delivered before invoicing was switched on.
 *
 * Prices on GoKesari are tax-inclusive, so tax is worked out of each line:
 * taxable = round(line × 10000 / (10000 + rate)); tax = line − taxable —
 * the parts always add up to exactly what was charged. Intra-state supplies
 * split tax into CGST + SGST; a delivery to another state (known from the
 * address's state) is IGST. A product with no GST rate on record uses
 * invoicing.defaultGstRateBp and the line says "rate not set". The delivery
 * fee is GoKesari's charge, not the shop's (the platform keeps it and pays
 * the rider — see the shop finance page), so it is not on the shop's invoice;
 * it is shown under the totals with the payment. A coupon is paid by
 * GoKesari (F7), so it does not reduce the shop's invoice value either.
 *
 * Numbering: "<shop registration no.>/<FY>/<000001>", one sequence per shop
 * per financial year (April–March, IST), incremented under a row lock in the
 * issuing transaction — a rolled-back issue gives its number back, so there
 * are no gaps and never two invoices for one order.
 */
import { getOrderPlatformFee } from "@/server/services/delivery-groups";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { conflict, notFound } from "@/lib/errors";
import { formatPaise, formatQuantity } from "@/lib/money";
import { PDF_LINE_WIDTH, textPdf, type PdfLine } from "@/lib/pdf";
import { stateLabel } from "@/lib/gst-states";
import { db, type DbClient } from "@/server/db";
import {
  addresses,
  einvoiceRecords,
  invoiceCounters,
  orderItems,
  orders,
  products,
  sellerVerifications,
  shopProducts,
  shops,
  taxInvoices,
  users,
  type TaxInvoice,
  type UserRole,
} from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { NOTIFICATION_TYPES, notify } from "./notifications";
import { toStateCode } from "./seller-verification-checks";
import { invoiceGstinFor } from "./shop-gst-registrations";
import { getRule } from "./settings";
import { documentNumbering, formatDocumentNumber, hsnFallbackRate } from "@/server/gst/rules";
import { uqcFor } from "@/server/integrations/canonical";
import { istDay, sec95RestaurantOn, statutoryResolver } from "@/server/statutory/rates";
import { effectiveRegistrationType } from "@/server/tax/engine";
import { isFeatureEnabledForShop } from "./feature-flags";
import {
  PLACE_OF_SUPPLY_NOTE,
  resolvePlaceOfSupply,
  sellerRegistrationNotes,
  sellerRegistrationOf,
  type PlaceOfSupplySource,
} from "@/server/invoicing/place-of-supply";

export interface InvoiceLine {
  description: string;
  hsn: string | null;
  quantity: string;
  rateBp: number;
  rateAssumed: boolean;
  grossPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  /** Module 2 (invoices issued from this release on): the listing, numeric quantity, unit and GST unit code. */
  shopProductId?: string | null;
  qty?: number;
  unit?: string;
  uqc?: string;
  /** D-91 (invoices issued from this release on): the MRP the line was sold under, per pack; null when none. */
  mrpPaise?: number | null;
  /** Compensation cess (ad valorem), only on lines that carry one (rule invoicing.applyCess). */
  cessBp?: number;
  cessPaise?: number;
}

export interface InvoiceSnapshot {
  invoiceNumber: string;
  kind: "TAX_INVOICE" | "BILL_OF_SUPPLY";
  issuedAt: string;
  financialYear: string;
  supplyType: "INTRA" | "INTER";
  orderNumber: string;
  orderDate: string;
  seller: {
    name: string;
    legalName: string;
    address: string;
    gstin: string | null;
    panMasked: string | null;
    fssai: string | null;
    stateCode: string | null;
    registrationNumber: string;
  };
  buyer: { name: string; address: string; gstin: string | null };
  placeOfSupply: string;
  /** Module 2: Rule 46 — tax payable on reverse charge (never, for these supplies). */
  reverseCharge?: boolean;
  lines: InvoiceLine[];
  totals: { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number; cessPaise?: number };
  payment: {
    method: string;
    /** GoKesari's delivery fee — not part of the shop's supply. */
    deliveryFeePaise: number;
    /** docs/delivery-groups-2026-12: GoKesari's platform fee — not part of the shop's supply; absent when none. */
    platformFeePaise?: number;
    couponPaise: number;
    couponCode: string | null;
    paidByCustomerPaise: number;
  };
  notes: string[];
  /** Module 2: shown when an e-invoice (IRN) exists — added at render time, not stored. */
  einvoice?: { irn: string; ackNo: string | null; ackDate: string | null };
  /** batch-2026-10 WS-E (rule invoiceDelivery): how the place of supply was found, and the supplier's GST registration. */
  placeOfSupplySource?: PlaceOfSupplySource;
  sellerRegistration?: "REGISTERED" | "COMPOSITION" | "UNREGISTERED";
  /** Billing v2 (docs/billing §4.3): issued while billing_v2 was on — prints the GST unit codes. */
  billingV2?: boolean;
  /**
   * Billing v2 §5.3: a restaurant's food on which GoKesari pays GST under
   * s.9(5) — this is a bill of supply at the value without that GST; GoKesari's
   * own invoice (kind RESTAURANT) is the customer's tax invoice.
   */
  sec95?: { rateBp: number; gstPaise: number };
  /** Billing v2: the e-commerce operator the supply was made through (GoKesari), for GSTR-1 Table 14. */
  eco?: { legalName: string; gstin: string };
  /** Billing v2: an Enrolment-ID supplier's enrolment id (Notification 34/2023-CT). */
  sellerEnrolmentId?: string | null;
}

/** Financial year (April–March) of a moment, in IST: "2026-27". */
export function financialYearOf(at: Date): string {
  const ist = new Date(at.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

// Billing v2: the inclusive-tax split lives in tax/split.ts (shared with the tax engine, no import cycle).
export { splitInclusive, splitInclusiveWithCess } from "@/server/tax/split";
import { splitInclusive, splitInclusiveWithCess } from "@/server/tax/split";

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function belowThousand(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ""}`;
  return [h ? `${ONES[h]} Hundred` : "", rest].filter(Boolean).join(" ");
}
/** Indian-system words for a rupee amount: 125050 paise → "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only". */
export function amountInWords(paise: number): string {
  let rupees = Math.floor(paise / 100);
  const p = paise % 100;
  const parts: string[] = [];
  const crore = Math.floor(rupees / 10_000_000);
  rupees %= 10_000_000;
  const lakh = Math.floor(rupees / 100_000);
  rupees %= 100_000;
  const thousand = Math.floor(rupees / 1000);
  rupees %= 1000;
  if (crore) parts.push(`${belowThousand(crore)} Crore`);
  if (lakh) parts.push(`${belowThousand(lakh)} Lakh`);
  if (thousand) parts.push(`${belowThousand(thousand)} Thousand`);
  if (rupees) parts.push(belowThousand(rupees));
  const words = parts.join(" ") || "Zero";
  return `Rupees ${words}${p ? ` and ${belowThousand(p)} Paise` : ""} Only`;
}

/** The shop's GSTIN when it counts as GST-registered for invoicing; null → bill of supply. Also checkout's tax snapshot. */
export async function registeredGstin(shop: typeof shops.$inferSelect, client: DbClient): Promise<string | null> {
  if (!shop.gstin || !/^\d{2}[A-Z0-9]{13}$/.test(shop.gstin) || shop.gstStatus === "COMPOSITION") return null;
  if (shop.gstStatus === "REGISTERED") return shop.gstin;
  const [verified] = await client
    .select({ id: sellerVerifications.id })
    .from(sellerVerifications)
    .where(
      and(
        eq(sellerVerifications.shopId, shop.id),
        eq(sellerVerifications.docType, "GSTIN"),
        eq(sellerVerifications.status, "VERIFIED"),
        sql`${sellerVerifications.numberMasked} IS NOT NULL`,
      ),
    )
    .limit(1);
  return verified ? shop.gstin : null;
}

async function buildSnapshot(orderId: string, client: DbClient, issuedAt: Date) {
  const rule = await getRule("invoicing");
  const [row] = await client
    .select({ order: orders, shop: shops, customer: users })
    .from(orders)
    .innerJoin(shops, eq(shops.id, orders.shopId))
    .innerJoin(users, eq(users.id, orders.userId))
    .where(eq(orders.id, orderId));
  if (!row) throw notFound("Order");
  const { order, shop, customer } = row;
  if (order.status !== "DELIVERED") throw conflict("An invoice is issued once the order is delivered.");

  const gstin = await registeredGstin(shop, client);
  // Billing v2 (docs/billing §4.3, §4.4): buyer GSTIN from checkout, the ECO's GSTIN, UQC. Off: as before.
  const billingV2 = await isFeatureEnabledForShop("billing_v2", shop);
  // §5.3: GoKesari pays the GST on a listed restaurant type's food (s.9(5)), so the shop charges none.
  const sec95 = billingV2 ? await sec95RestaurantOn(istDay(issuedAt), shop.shopType, statutoryResolver(client)) : null;
  const kind: InvoiceSnapshot["kind"] = gstin && !sec95 ? "TAX_INVOICE" : "BILL_OF_SUPPLY";
  // A composition dealer issues a bill of supply but is still GST-registered:
  // its GSTIN goes on the bill (Rule 46/49 CGST Rules).
  const compositionGstin =
    !gstin && shop.gstStatus === "COMPOSITION" && shop.gstin && /^\d{2}[A-Z0-9]{13}$/.test(shop.gstin) ? shop.gstin : null;
  let printedGstin = gstin ?? compositionGstin;
  let sellerState = printedGstin ? toStateCode(printedGstin.slice(0, 2)) : toStateCode(shop.state);
  const address = order.addressId
    ? await client.query.addresses.findFirst({ where: eq(addresses.id, order.addressId) })
    : undefined;
  let buyerState = toStateCode(address?.state ?? null);
  // batch-2026-10 WS-E (rule invoiceDelivery): place of supply = the delivery
  // address's state, else its PIN code's; the shop's state for a pickup or
  // when truly unknown (said on the invoice). Off: exactly as before.
  const extras = await getRule("invoiceDelivery");
  let placeOfSupplySource: PlaceOfSupplySource | undefined;
  if (extras.enabled) {
    const pos = resolvePlaceOfSupply({
      sellerState,
      hasDeliveryAddress: Boolean(order.addressId || order.deliveryAddressSnapshot),
      addressState: address?.state ?? null,
      addressPincode: address?.pincode ?? order.deliveryAddressSnapshot?.pincode ?? null,
      usePincode: extras.pincodeStateLookup,
    });
    buyerState = pos.state;
    placeOfSupplySource = pos.source;
  }
  // Owner, 25-Nov-2026 (many GSTINs per shop): a GST-registered shop with a VERIFIED GSTIN for the
  // delivery state invoices under it, with that outlet's name and address; otherwise the main GSTIN.
  const hasDelivery = Boolean(order.addressId || order.deliveryAddressSnapshot);
  const outlet = gstin && hasDelivery && buyerState && buyerState !== sellerState ? await invoiceGstinFor(shop.id, buyerState, client) : null;
  if (outlet) {
    printedGstin = outlet.gstin;
    sellerState = toStateCode(outlet.stateCode);
  }
  const supplyType: InvoiceSnapshot["supplyType"] =
    sellerState && buyerState && sellerState !== buyerState ? "INTER" : "INTRA";

  const items = await client
    .select({
      item: orderItems,
      hsn: products.hsnCode,
      gstRateBp: products.gstRateBp,
      // Module 2: the shop's own classification (from its accounting software) wins.
      shopHsn: shopProducts.hsnCode,
      shopGstRateBp: shopProducts.gstRateBp,
      shopCessBp: shopProducts.cessBp,
    })
    .from(orderItems)
    .leftJoin(shopProducts, eq(shopProducts.id, orderItems.shopProductId))
    .leftJoin(products, eq(products.id, shopProducts.productId))
    .where(eq(orderItems.orderId, orderId));

  const lines: InvoiceLine[] = [];
  const hsnRates = new Map<string, Awaited<ReturnType<typeof hsnFallbackRate>>>();
  const hsnRate = async (code: string | null) => {
    if (!code) return null;
    if (!hsnRates.has(code)) hsnRates.set(code, await hsnFallbackRate(code, issuedAt, client));
    return hsnRates.get(code) ?? null;
  };
  for (const { item, hsn: masterHsn, gstRateBp: masterRate, shopHsn, shopGstRateBp, shopCessBp } of items) {
    if (item.fulfilmentStatus === "REMOVED") continue;
    // The checkout snapshot first (migration 0185: the classification when the order was placed),
    // then today's: the shop's, the product's, the dated HSN table, then the rule default (marked).
    const snapshotRated = item.gstRateBp != null;
    const hsn = item.hsnCode ?? shopHsn ?? masterHsn;
    const gstRateBp = item.gstRateBp ?? shopGstRateBp ?? masterRate ?? (await hsnRate(hsn))?.rateBp ?? null;
    // Cess: the snapshot, the shop's listing, then the dated HSN table; never on a bill of supply.
    const cessBp =
      kind === "TAX_INVOICE" && rule.applyCess ? ((snapshotRated ? item.cessBp : null) ?? shopCessBp ?? (await hsnRate(hsn))?.cessBp ?? 0) : 0;
    const substituted = item.fulfilmentStatus === "SUBSTITUTED" && item.substituteLineTotalPaise != null;
    const gross = substituted ? item.substituteLineTotalPaise! : item.lineTotalPaise;
    const name = substituted ? (item.substituteNameSnapshot ?? item.productNameSnapshot) : item.productNameSnapshot;
    const qtyMilli = substituted ? (item.substituteQuantityMilli ?? item.quantityMilli) : item.quantityMilli;
    const unit = substituted ? (item.substituteUnitSnapshot ?? item.unitSnapshot) : item.unitSnapshot;
    const qty = formatQuantity(qtyMilli, unit);
    const rateAssumed = gstRateBp == null;
    const rate = kind === "TAX_INVOICE" ? (gstRateBp ?? rule.defaultGstRateBp) : 0;
    lines.push({
      description: name,
      hsn: hsn ?? null,
      quantity: qty,
      rateBp: rate,
      rateAssumed: kind === "TAX_INVOICE" && rateAssumed,
      grossPaise: gross,
      ...lineTax(gross, rate, cessBp, supplyType),
      shopProductId: item.shopProductId,
      qty: qtyMilli / 1000,
      unit,
      uqc: uqcFor(unit),
      mrpPaise: (substituted ? item.substituteMrpPaise : item.mrpPaise) ?? null,
    });
  }
  let sec95GstPaise = 0;
  if (sec95) {
    // The restaurant's supply is the food's value without the GST GoKesari charges and pays on it.
    for (const l of lines) {
      const net = splitInclusiveWithCess(l.grossPaise, sec95.rateBp, 0, "INTRA").taxablePaise;
      sec95GstPaise += l.grossPaise - net;
      l.grossPaise = net;
      l.taxablePaise = net;
    }
  }
  const sum = (k: keyof Pick<InvoiceLine, "taxablePaise" | "cgstPaise" | "sgstPaise" | "igstPaise" | "grossPaise">) =>
    lines.reduce((s, l) => s + l[k], 0);
  const buyerShop = order.buyerShopId ? await client.query.shops.findFirst({ where: eq(shops.id, order.buyerShopId) }) : undefined;
  const snap = order.deliveryAddressSnapshot;
  const notes: string[] = [];
  const profile = billingV2 ? await getRule("platformTaxProfile") : null;
  const eco = profile?.gstin ? { legalName: profile.legalName, gstin: profile.gstin } : undefined;
  const enrolmentId = billingV2 && effectiveRegistrationType(shop) === "ENROLMENT_ID" ? shop.gstEnrolmentId : null;
  const buyerGstin = buyerShop?.gstin ?? (billingV2 ? order.buyerGstin : null) ?? null;
  const sellerRegistration = sellerRegistrationOf(gstin, shop.gstStatus);
  const panMasked = shop.panLast4 ? `XXXXXX${shop.panLast4}` : null;
  if (sec95) {
    notes.push(
      `Restaurant service supplied through the electronic commerce operator ${eco?.legalName ?? "GoKesari"}${eco ? ` (GSTIN ${eco.gstin})` : ""}, which pays GST at ${(sec95.rateBp / 100).toFixed(2)}% (${formatPaise(sec95GstPaise)}) on it under section 9(5) of the CGST Act and issues the customer's tax invoice. Amounts here are the value of the supply without that GST.`,
    );
  } else if (kind === "BILL_OF_SUPPLY") {
    // WS-E: precise wording (PAN-only / unregistered, or composition) when invoiceDelivery is on.
    if (extras.enabled) notes.push(...sellerRegistrationNotes(sellerRegistration, panMasked));
    else notes.push("Supplier not registered under GST (or under the composition scheme): no tax is charged on this bill of supply.");
  }
  if (placeOfSupplySource && PLACE_OF_SUPPLY_NOTE[placeOfSupplySource]) notes.push(PLACE_OF_SUPPLY_NOTE[placeOfSupplySource]!);
  if (enrolmentId) notes.push(`Supplier holds GST Enrolment ID ${enrolmentId} (Notification 34/2023-Central Tax): intra-state supplies only.`);
  // QA D-116: TCS under s.52 is collected only on a GST-registered supplier's taxable supply.
  if (eco && !sec95) {
    notes.push(
      kind === "TAX_INVOICE"
        ? `Supplied through the electronic commerce operator ${eco.legalName} (GSTIN ${eco.gstin}), which collects tax at source under section 52 of the CGST Act.`
        : `Supplied through the electronic commerce operator ${eco.legalName} (GSTIN ${eco.gstin}).`,
    );
  }
  if (lines.some((l) => l.rateAssumed)) notes.push("Lines marked * have no GST rate on record for the product; the default rate was applied.");
  if (!sec95 && kind === "TAX_INVOICE") notes.push("Prices are inclusive of GST. Tax is shown as included in each line.");

  const platformFeePaise = await getOrderPlatformFee(orderId, client);
  const snapshot: Omit<InvoiceSnapshot, "invoiceNumber" | "financialYear"> = {
    kind,
    issuedAt: issuedAt.toISOString(),
    supplyType,
    orderNumber: order.orderNumber,
    orderDate: order.createdAt.toISOString(),
    seller: {
      name: shop.name,
      legalName: outlet?.legalName ?? shop.legalBusinessName ?? shop.name,
      address: outlet?.outletAddress ?? [shop.addressLine1, shop.addressLine2, shop.area, shop.city, shop.state, shop.pincode].filter(Boolean).join(", "),
      gstin: printedGstin,
      // An outlet's GSTIN may be on another PAN (a chain of companies): its own PAN is printed.
      panMasked: outlet ? `XXXXXX${outlet.gstin.slice(8, 12)}` : shop.panLast4 ? `XXXXXX${shop.panLast4}` : null,
      fssai: shop.fssaiLicenseNumber,
      stateCode: sellerState,
      registrationNumber: shop.registrationNumber,
    },
    buyer: {
      name: buyerShop?.legalBusinessName ?? buyerShop?.name ?? (billingV2 ? order.buyerLegalName : null) ?? customer.name ?? "Customer",
      address: snap ? [snap.line1, snap.line2, snap.area, snap.city, snap.pincode].filter(Boolean).join(", ") : "Collected from the shop",
      gstin: kind === "TAX_INVOICE" ? buyerGstin : (buyerShop?.gstin ?? null),
    },
    placeOfSupply: buyerState ?? sellerState ?? "Local",
    reverseCharge: false,
    lines,
    totals: {
      taxablePaise: sum("taxablePaise"),
      cgstPaise: sum("cgstPaise"),
      sgstPaise: sum("sgstPaise"),
      igstPaise: sum("igstPaise"),
      totalPaise: sum("grossPaise"),
      ...(lines.some((l) => l.cessPaise) ? { cessPaise: lines.reduce((s, l) => s + (l.cessPaise ?? 0), 0) } : {}),
    },
    payment: {
      method: order.paymentMethod,
      deliveryFeePaise: order.deliveryFeePaise,
      ...(platformFeePaise > 0 ? { platformFeePaise } : {}),
      couponPaise: order.discountPaise,
      couponCode: order.couponCode,
      paidByCustomerPaise: order.totalPaise,
    },
    notes,
    ...(extras.enabled ? { placeOfSupplySource, sellerRegistration } : {}),
    ...(billingV2 ? { billingV2: true, ...(eco ? { eco } : {}), ...(enrolmentId ? { sellerEnrolmentId: enrolmentId } : {}), ...(sec95 ? { sec95: { rateBp: sec95.rateBp, gstPaise: sec95GstPaise } } : {}) } : {}),
  };
  return { order, shop, snapshot };
}

/** A line's tax split; the cess fields are added only when the line carries a cess, so other invoices keep their shape. */
export function lineTax(grossPaise: number, rateBp: number, cessBp: number, supply: "INTRA" | "INTER") {
  if (cessBp <= 0) return splitInclusive(grossPaise, rateBp, supply);
  return { ...splitInclusiveWithCess(grossPaise, rateBp, cessBp, supply), cessBp };
}

const isUniqueViolation = (error: unknown) =>
  ((error as { cause?: { code?: string } })?.cause?.code ?? (error as { code?: string })?.code) === "23505";

/**
 * Issues the order's invoice, or returns the one already issued. Null while
 * the rule is off — unless `force` (Module 2: the shop has an accounting
 * connection, which needs a numbered invoice to send). `client` lets the
 * DELIVERED transition issue it in its own transaction.
 */
export async function issueInvoiceForOrder(
  orderId: string,
  client: DbClient = db,
  options: { force?: boolean } = {},
): Promise<TaxInvoice | null> {
  const existing = await client.query.taxInvoices.findFirst({ where: eq(taxInvoices.orderId, orderId) });
  if (existing) return existing;
  if (!options.force && !(await getRule("invoicing")).enabled) return null;

  const issuedAt = new Date();
  const run = async (tx: DbClient) => {
    const { order, shop, snapshot } = await buildSnapshot(orderId, tx, issuedAt);
    const financialYear = financialYearOf(issuedAt);
    const [counter] = await tx
      .insert(invoiceCounters)
      .values({ shopId: shop.id, financialYear, lastNumber: 1 })
      .onConflictDoUpdate({
        target: [invoiceCounters.shopId, invoiceCounters.financialYear],
        set: { lastNumber: sql`${invoiceCounters.lastNumber} + 1` },
      })
      .returning();
    // Module 2: LEGACY (as before) or the 16-character GST format, by dated rule.
    const invoiceNumber = formatDocumentNumber(
      await documentNumbering(issuedAt, tx),
      "INVOICE",
      shop.registrationNumber,
      financialYear,
      counter.lastNumber,
    );
    const full: InvoiceSnapshot = { ...snapshot, invoiceNumber, financialYear };
    const [invoice] = await tx
      .insert(taxInvoices)
      .values({
        orderId,
        shopId: shop.id,
        invoiceNumber,
        financialYear,
        sequence: counter.lastNumber,
        kind: full.kind,
        supplyType: full.supplyType,
        taxablePaise: full.totals.taxablePaise,
        cgstPaise: full.totals.cgstPaise,
        sgstPaise: full.totals.sgstPaise,
        igstPaise: full.totals.igstPaise,
        totalPaise: full.totals.totalPaise,
        snapshot: full as unknown as Record<string, unknown>,
        issuedAt,
      })
      .returning();
    await recordAudit(
      {
        actorId: null,
        action: AUDIT_ACTIONS.INVOICE_ISSUED,
        entityType: "order",
        entityId: orderId,
        newValue: { invoiceNumber, kind: full.kind, totalPaise: full.totals.totalPaise },
      },
      tx,
    );
    await notify(
      {
        userId: order.userId,
        type: NOTIFICATION_TYPES.ORDER_INVOICE_READY,
        title: "Your invoice is ready",
        body: `Invoice ${invoiceNumber} for order ${order.orderNumber} can be downloaded from your orders.`,
        actionUrl: `/invoices/${invoice.id}`,
        dedupeKey: `invoice:${orderId}`,
      },
      tx,
    );
    // batch-2026-10 WS-E (rule invoiceDelivery): PDF by email to the customer, copy to the shop owner. No-op while off.
    const { onInvoiceIssued } = await import("@/server/invoicing/delivery");
    // Own savepoint: a problem here never blocks the invoice (or the delivery).
    await tx
      .transaction((sp) => onInvoiceIssued(invoice, order, sp))
      .catch((error) => {
        console.error("[invoices] delivery of invoice failed", invoice.id, error);
      });
    return invoice;
  };
  try {
    // A savepoint when called inside the delivery's transaction.
    return await client.transaction(run);
  } catch (error) {
    // Issued concurrently (another request or the delivery itself): use that one.
    if (isUniqueViolation(error)) return (await db.query.taxInvoices.findFirst({ where: eq(taxInvoices.orderId, orderId) })) ?? null;
    throw error;
  }
}

export async function getInvoice(id: string): Promise<TaxInvoice> {
  const invoice = await db.query.taxInvoices.findFirst({ where: eq(taxInvoices.id, id) });
  if (!invoice) throw notFound("Invoice");
  return invoice;
}

/** Invoice ids of these orders (for order lists). */
export async function invoicesForOrders(orderIds: string[]): Promise<Map<string, string>> {
  if (orderIds.length === 0) return new Map();
  const rows = await db
    .select({ id: taxInvoices.id, orderId: taxInvoices.orderId })
    .from(taxInvoices)
    .where(sql`${taxInvoices.orderId} IN (${sql.join(orderIds.map((id) => sql`${id}`), sql`, `)})`);
  return new Map(rows.map((r) => [r.orderId, r.id]));
}

export async function listInvoicesForShop(shopId: string, limit = 100): Promise<TaxInvoice[]> {
  return db.select().from(taxInvoices).where(eq(taxInvoices.shopId, shopId)).orderBy(desc(taxInvoices.issuedAt)).limit(limit);
}

/** The order's customer, its shop's owner, and operations may see an invoice. */
/**
 * The kind of the invoice already issued for each of these orders, so a link can say "Tax invoice"
 * or "Bill of supply" (QA D-113); an order without one yet is absent.
 */
export async function invoiceKindsForOrders(orderIds: string[]): Promise<Map<string, TaxInvoice["kind"]>> {
  if (!orderIds.length) return new Map();
  const rows = await db.select({ orderId: taxInvoices.orderId, kind: taxInvoices.kind }).from(taxInvoices).where(inArray(taxInvoices.orderId, orderIds));
  return new Map(rows.map((r) => [r.orderId, r.kind]));
}

/** Link text for an order's own invoice: its kind once issued, else neutral. */
export const orderInvoiceLabel = (kind: TaxInvoice["kind"] | undefined) => (kind === "TAX_INVOICE" ? "Tax invoice" : kind === "BILL_OF_SUPPLY" ? "Bill of supply" : "Invoice");

export async function canViewInvoice(invoice: TaxInvoice, user: { id: string; role: UserRole }): Promise<boolean> {
  if (user.role === "ADMIN" || user.role === "OPERATOR") return true;
  const [row] = await db
    .select({ customerId: orders.userId, ownerId: shops.ownerId })
    .from(orders)
    .innerJoin(shops, eq(shops.id, orders.shopId))
    .where(eq(orders.id, invoice.orderId));
  return Boolean(row && (row.customerId === user.id || row.ownerId === user.id));
}

/* ------------------------------------------------------------------- PDF */

const money = (paise: number) => formatPaise(paise).replace("₹", "Rs. ");
const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 ? 2 : 0)}%`;
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** The invoice as fixed-width lines (PDF and plain-text use). */
export function invoiceTextLines(s: InvoiceSnapshot): PdfLine[] {
  const W = PDF_LINE_WIDTH;
  const rule = "-".repeat(W);
  const out: PdfLine[] = [];
  const add = (text = "", bold = false) => out.push({ text, bold });
  const pair = (left: string, right: string) => add(left + right.padStart(Math.max(1, W - left.length)));
  const wrap = (text: string, indent = "") => {
    let rest = text;
    while (rest.length > W - indent.length) {
      const cut = rest.lastIndexOf(" ", W - indent.length);
      const at = cut > 0 ? cut : W - indent.length;
      add(indent + rest.slice(0, at));
      rest = rest.slice(at).trimStart();
    }
    add(indent + rest);
  };

  add(s.kind === "TAX_INVOICE" ? "TAX INVOICE" : "BILL OF SUPPLY", true);
  pair(`Invoice no: ${s.invoiceNumber}`, `Date: ${fmtDate(s.issuedAt)}`);
  pair(`Order no: ${s.orderNumber}`, `Order date: ${fmtDate(s.orderDate)}`);
  add(rule);
  add("SOLD BY", true);
  wrap(`${s.seller.legalName}${s.seller.legalName !== s.seller.name ? ` (${s.seller.name})` : ""}`);
  wrap(s.seller.address);
  add(
    [s.seller.gstin ? `GSTIN: ${s.seller.gstin}` : "Not GST-registered", s.seller.panMasked ? `PAN: ${s.seller.panMasked}` : null, s.seller.fssai ? `FSSAI: ${s.seller.fssai}` : null]
      .filter(Boolean)
      .join("   "),
  );
  add(`GoKesari shop no: ${s.seller.registrationNumber}`);
  if (s.sellerEnrolmentId) add(`GST Enrolment ID: ${s.sellerEnrolmentId}`);
  if (s.eco) wrap(`Supplied through e-commerce operator ${s.eco.legalName}, GSTIN ${s.eco.gstin}`);
  add();
  if (s.seller.stateCode) add(`State: ${stateLabel(s.seller.stateCode) ?? s.seller.stateCode}`);
  add();
  add("BILL TO / SHIP TO", true);
  wrap(s.buyer.name);
  wrap(s.buyer.address);
  if (s.buyer.gstin) add(`GSTIN: ${s.buyer.gstin}`);
  // QA D-119: a bill of supply charges no GST, so it names no tax split, tax column or tax total.
  const bos = s.kind === "BILL_OF_SUPPLY";
  wrap(
    bos
      ? `Place of supply: ${stateLabel(s.placeOfSupply) ?? s.placeOfSupply}`
      : `Place of supply: ${stateLabel(s.placeOfSupply) ?? s.placeOfSupply}   Supply: ${s.supplyType === "INTRA" ? "Intra-state (CGST + SGST)" : "Inter-state (IGST)"}   Reverse charge: No`,
  );
  if (s.einvoice) {
    add(`IRN: ${s.einvoice.irn}`);
    add(`Ack no: ${s.einvoice.ackNo ?? "-"}   Ack date: ${s.einvoice.ackDate ? fmtDate(s.einvoice.ackDate) : "-"}`);
  }
  add(rule);

  const intra = s.supplyType === "INTRA";
  const head = bos
    ? `${"#".padEnd(3)}${"Item".padEnd(30)}${"HSN".padEnd(8)}${"Qty".padEnd(10)}${"Amount".padStart(43)}`
    : `${"#".padEnd(3)}${"Item".padEnd(30)}${"HSN".padEnd(8)}${"Qty".padEnd(10)}${"GST".padStart(6)}${"Taxable".padStart(13)}${(intra ? "CGST+SGST" : "IGST").padStart(12)}${"Amount".padStart(12)}`;
  add(head.slice(0, W), true);
  s.lines.forEach((l, i) => {
    const tax = l.cgstPaise + l.sgstPaise + l.igstPaise;
    const name = `${l.description}${l.rateAssumed ? " *" : ""}`;
    const row =
      `${String(i + 1).padEnd(3)}${name.slice(0, 29).padEnd(30)}${(l.hsn ?? "-").slice(0, 7).padEnd(8)}${l.quantity.slice(0, 9).padEnd(10)}` +
      (bos
        ? money(l.grossPaise).padStart(43)
        : `${pct(l.rateBp).padStart(6)}${money(l.taxablePaise).padStart(13)}${money(tax).padStart(12)}${money(l.grossPaise).padStart(12)}`);
    add(row.slice(0, W));
    if (name.length > 29) add(`   ${name.slice(29, 29 + W - 3)}`);
    const extra = [l.mrpPaise != null ? `MRP ${money(l.mrpPaise)}` : null, s.billingV2 && l.uqc ? `UQC ${l.uqc}` : null].filter(Boolean);
    if (extra.length) add(`   ${extra.join("   ")}`);
  });
  add(rule);
  if (bos) {
    pair("Total", money(s.totals.totalPaise));
  } else {
    pair("Taxable value", money(s.totals.taxablePaise));
    if (intra) {
      pair("CGST", money(s.totals.cgstPaise));
      pair("SGST", money(s.totals.sgstPaise));
    } else {
      pair("IGST", money(s.totals.igstPaise));
    }
    if (s.totals.cessPaise) pair("Cess", money(s.totals.cessPaise));
    pair("Invoice total (inclusive of tax)", money(s.totals.totalPaise));
  }
  wrap(amountInWords(s.totals.totalPaise));
  add(rule);
  add("PAYMENT", true);
  if (s.payment.deliveryFeePaise > 0) {
    pair("Delivery fee (charged by GoKesari, not part of this invoice)", money(s.payment.deliveryFeePaise));
  }
  if (s.payment.platformFeePaise) {
    pair("Platform fee (charged by GoKesari, not part of this invoice)", money(s.payment.platformFeePaise));
  }
  if (s.payment.couponPaise > 0) {
    pair(`Coupon ${s.payment.couponCode ?? ""} (paid by GoKesari)`, money(s.payment.couponPaise));
  }
  pair(`Paid by customer (${paidHow(s.payment.method)})`, money(s.payment.paidByCustomerPaise));
  add();
  for (const note of s.notes) wrap(`Note: ${note}`);
  add();
  add(`For ${s.seller.legalName}`);
  add("Authorised signatory (electronically issued)");
  add("This is a computer-generated document issued through GoKesari on behalf of the seller.");
  return out;
}

/** How the customer paid, as the invoice says it (QA D-117: an online payment is not the wallet). */
export function paidHow(method: string): string {
  return method === "COD" ? "cash on delivery" : method === "ONLINE" ? "online payment" : "GoKesari wallet";
}

export function renderInvoicePdf(invoice: TaxInvoice, einvoice?: { irn: string; ackNo: string | null; ackDate: string | null } | null): Buffer {
  const s = { ...(invoice.snapshot as unknown as InvoiceSnapshot), einvoice: einvoice ?? undefined };
  return textPdf(invoiceTextLines(s), { title: `Invoice ${s.invoiceNumber}` });
}

/** Module 2: the invoice's e-invoice (IRN) when one was generated. */
export async function einvoiceFor(invoiceId: string) {
  const [row] = await db
    .select({ irn: einvoiceRecords.irn, ackNo: einvoiceRecords.ackNo, ackDate: einvoiceRecords.ackDate, signedQr: einvoiceRecords.signedQr, status: einvoiceRecords.status })
    .from(einvoiceRecords)
    .where(eq(einvoiceRecords.taxInvoiceId, invoiceId));
  if (!row || row.status !== "GENERATED" || !row.irn) return null;
  return { irn: row.irn, ackNo: row.ackNo, ackDate: row.ackDate?.toISOString() ?? null, signedQr: row.signedQr };
}
