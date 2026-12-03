/**
 * docs/shop-order-board-2026-12 (flag shop_order_board_enabled): the board's tabs and its one big button
 * are a view over the existing order statuses — every status lands on exactly one tab (or none, before
 * payment), and every button is a transition the existing state machine already allows.
 */
import { describe, expect, it } from "vitest";

import {
  BOARD_STAGES,
  boardActionFor,
  boardStageOf,
  countByStage,
  defaultStage,
  dialableIndianPhone,
  isScheduledForLater,
  matchesOrderQuery,
  normaliseOrderQuery,
  type BoardActionInput,
} from "@/lib/board/order-board";
import { canMove, ORDER_TRANSITIONS } from "@/lib/state-machines";

const NOW = new Date("2026-12-02T10:00:00.000Z"); // 15.30 IST

const base: BoardActionInput = {
  status: "CONFIRMED",
  deliveryAvailable: true,
  plannerEnabled: false,
  planOption: null,
  packFromAccepted: false,
  waitingOnCustomer: false,
  riderStatus: null,
  riderSearchState: null,
  courierLive: false,
};

describe("stage tabs", () => {
  it("puts every order status on one tab, and unpaid orders on none", () => {
    const expected: Record<string, string | null> = {
      PENDING: null,
      PAYMENT_FAILED: null,
      WALLET_INSUFFICIENT: null,
      CONFIRMED: "new",
      ACCEPTED: "preparing",
      PREPARING: "preparing",
      READY: "ready",
      ASSIGNED: "ready",
      PICKED_UP: "out",
      OUT_FOR_DELIVERY: "out",
      FAILED: "out",
      RETURNED: "out",
      DELIVERED: "completed",
      DISPUTED: "completed",
      CANCELLED: "completed",
      REFUND_PENDING: "completed",
      REFUNDED: "completed",
    };
    expect(Object.keys(expected).sort()).toEqual(Object.keys(ORDER_TRANSITIONS).sort());
    for (const [status, stage] of Object.entries(expected)) expect(boardStageOf({ status }, NOW), status).toBe(stage);
  });

  it("moves an accepted order for later to Scheduled, and back once its slot is within 2 hours", () => {
    const later = { status: "PREPARING", scheduledSlotStart: "2026-12-02T13:00:00.000Z" };
    expect(boardStageOf(later, NOW)).toBe("scheduled");
    expect(boardStageOf(later, new Date("2026-12-02T11:30:00.000Z"))).toBe("preparing");
    expect(boardStageOf({ status: "READY", deliveryDate: "2026-12-03" }, NOW)).toBe("scheduled");
    expect(boardStageOf({ status: "READY", deliveryDate: "2026-12-02" }, NOW)).toBe("ready");
  });

  it("keeps a new order for later in New: it must still be accepted in time", () => {
    expect(boardStageOf({ status: "CONFIRMED", deliveryDate: "2026-12-05" }, NOW)).toBe("new");
  });

  it("reads the delivery day in India time (just after midnight IST is already the next day)", () => {
    const justAfterMidnightIst = new Date("2026-12-02T18:40:00.000Z"); // 03-Dec 00.10 IST
    expect(isScheduledForLater({ status: "READY", deliveryDate: "2026-12-03" }, justAfterMidnightIst)).toBe(false);
  });

  it("counts per tab and opens the first tab with work, else Preparing", () => {
    const counts = countByStage([{ status: "READY" }, { status: "READY" }, { status: "DELIVERED" }, { status: "PENDING" }], NOW);
    expect(counts).toMatchObject({ new: 0, preparing: 0, ready: 2, completed: 1 });
    expect(defaultStage(counts)).toBe("ready");
    expect(defaultStage(countByStage([], NOW))).toBe("preparing");
    expect(BOARD_STAGES).toEqual(["new", "preparing", "ready", "out", "scheduled", "completed"]);
  });
});

describe("order search", () => {
  it("ignores #, spaces and case", () => {
    const q = normaliseOrderQuery(" #gk-2612 ");
    expect(q).toBe("GK2612");
    expect(matchesOrderQuery("GK-261202-0042", normaliseOrderQuery("261202"))).toBe(true);
    expect(matchesOrderQuery("GK-261202-0042", normaliseOrderQuery("9999"))).toBe(false);
    expect(matchesOrderQuery("GK-1", "")).toBe(true);
    expect(normaliseOrderQuery(["7", "8"])).toBe("7");
    expect(normaliseOrderQuery(undefined)).toBe("");
  });
});

describe("call the customer", () => {
  it("turns any stored Indian mobile into a +91 number, and refuses anything else", () => {
    expect(dialableIndianPhone("+919876543210")).toBe("+919876543210");
    expect(dialableIndianPhone("98765 43210")).toBe("+919876543210");
    expect(dialableIndianPhone("09876543210")).toBe("+919876543210");
    expect(dialableIndianPhone("12345")).toBeNull();
    expect(dialableIndianPhone("+15551234567")).toBeNull();
    expect(dialableIndianPhone(null)).toBeNull();
  });
});

describe("the one big button", () => {
  /** Each button that changes status must be a transition the state machine allows from that status. */
  const FULFIL_TARGET: Record<string, string> = { accept: "ACCEPTED", start: "PREPARING", ready: "READY" };
  function allowed(status: string, a: ReturnType<typeof boardActionFor>) {
    if (a.kind === "fulfil") {
      const to = FULFIL_TARGET[a.body.action];
      // "ready" from ACCEPTED goes through PREPARING on the server (flow_f3).
      if (status === "ACCEPTED" && to === "READY") return canMove("order", "ACCEPTED", "PREPARING") && canMove("order", "PREPARING", "READY");
      return canMove("order", status as never, to as never);
    }
    if (a.kind === "status") return canMove("order", status as never, a.to);
    return true;
  }

  it("walks Accept → Start preparing → Ready → Find rider for a delivering shop", () => {
    expect(boardActionFor({ ...base, status: "CONFIRMED" })).toMatchObject({ kind: "fulfil", key: "accept" });
    expect(boardActionFor({ ...base, status: "ACCEPTED" })).toMatchObject({ kind: "fulfil", key: "startPreparing" });
    expect(boardActionFor({ ...base, status: "PREPARING" })).toMatchObject({ kind: "fulfil", key: "markReady" });
    expect(boardActionFor({ ...base, status: "READY" })).toMatchObject({ kind: "assign", key: "findRider" });
  });

  it("lets a shop that delivers itself mark Dispatched, then Delivered", () => {
    const own = { ...base, deliveryAvailable: false };
    expect(boardActionFor({ ...own, status: "READY" })).toMatchObject({ kind: "status", to: "OUT_FOR_DELIVERY" });
    expect(boardActionFor({ ...own, status: "OUT_FOR_DELIVERY" })).toMatchObject({ kind: "status", to: "DELIVERED" });
  });

  it("only shows the state while a rider or courier holds the order (they complete it, not the shop)", () => {
    expect(boardActionFor({ ...base, status: "READY", riderStatus: "OFFERED" })).toMatchObject({ kind: "state", key: "riderComing" });
    expect(boardActionFor({ ...base, status: "READY", courierLive: true })).toMatchObject({ kind: "state", key: "riderComing" });
    expect(boardActionFor({ ...base, status: "READY", riderSearchState: "SEARCHING" })).toMatchObject({ kind: "state", key: "findingRider" });
    expect(boardActionFor({ ...base, status: "ASSIGNED", riderStatus: "ACCEPTED" })).toMatchObject({ kind: "state", key: "riderComing" });
    expect(boardActionFor({ ...base, status: "PICKED_UP", riderStatus: "PICKED_UP" })).toMatchObject({ kind: "state", key: "withRider" });
    expect(boardActionFor({ ...base, status: "OUT_FOR_DELIVERY", riderStatus: "PICKED_UP" })).toMatchObject({ kind: "state", key: "withRider" });
    expect(boardActionFor({ ...base, status: "OUT_FOR_DELIVERY", courierLive: true })).toMatchObject({ kind: "state", key: "withRider" });
  });

  it("sends planner, substitute and failed-delivery cases to More actions or waits", () => {
    expect(boardActionFor({ ...base, status: "PREPARING", waitingOnCustomer: true })).toMatchObject({ kind: "state", key: "waitingCustomer" });
    expect(boardActionFor({ ...base, status: "PREPARING", plannerEnabled: true })).toMatchObject({ kind: "details", key: "choosePlan" });
    expect(boardActionFor({ ...base, status: "READY", planOption: "PICKUP" })).toMatchObject({ kind: "details", key: "chooseDelivery" });
    expect(boardActionFor({ ...base, status: "FAILED" })).toMatchObject({ kind: "details", key: "needsAttention" });
    expect(boardActionFor({ ...base, status: "RETURNED" })).toMatchObject({ kind: "details", key: "needsAttention" });
  });

  it("offers Ready straight from Accepted only with flow_f3 and no planner", () => {
    expect(boardActionFor({ ...base, status: "ACCEPTED", packFromAccepted: true })).toMatchObject({ key: "markReady" });
    expect(boardActionFor({ ...base, status: "ACCEPTED", packFromAccepted: true, plannerEnabled: true })).toMatchObject({ key: "startPreparing" });
  });

  it("never offers a status change the state machine refuses, for any status and setting", () => {
    const flags = [true, false];
    for (const status of Object.keys(ORDER_TRANSITIONS)) {
      for (const deliveryAvailable of flags)
        for (const plannerEnabled of flags)
          for (const packFromAccepted of flags)
            for (const planOption of [null, "GOKESARI_PARTNER", "PICKUP", "SHOP_STAFF"])
              for (const riderStatus of [null, "OFFERED", "ACCEPTED", "PICKED_UP", "CANCELLED"]) {
                const a = boardActionFor({ ...base, status, deliveryAvailable, plannerEnabled, packFromAccepted, planOption, riderStatus });
                expect(allowed(status, a), `${status} ${JSON.stringify(a)}`).toBe(true);
              }
    }
  });

  it("shows finished orders as a state, never as a button", () => {
    for (const status of ["DELIVERED", "DISPUTED", "CANCELLED", "REFUND_PENDING", "REFUNDED"]) {
      expect(boardActionFor({ ...base, status }).kind).toBe("state");
    }
  });
});
