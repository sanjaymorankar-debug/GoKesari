/** Notification event types — a dependency-free module so templates and services can both import it. */

export const NOTIFICATION_TYPES = {
  SHOP_APPROVED: "shop.approved",
  SHOP_REJECTED: "shop.rejected",
  /** To the shop owner, sent by operations: upload the seller documents still missing. */
  SHOP_DOCUMENTS_REMINDER: "shop.documents_reminder",
  /**
   * To a live shop's owner on the 1st and 15th (owner decision 29 Oct 2026): documents still
   * missing, reminder N of 3, then automatic suspension. Sent even when shop e-mails are off.
   */
  SHOP_DOCUMENTS_FOLLOW_UP: "shop.documents_follow_up",
  /** 0189: to the shop owner — the yearly membership ends soon / ended / its grace ends (rule shopMembership.remindersEnabled). */
  SHOP_MEMBERSHIP_RENEWAL_DUE: "shop.membership_renewal_due",
  /** 0189: to the shop owner — the renewal was paid and the membership extended. */
  SHOP_MEMBERSHIP_RENEWED: "shop.membership_renewed",
  /** 0210 (registration subscription): reminder to pay the registration fee / renew the registration (English + Marathi). */
  SHOP_REGISTRATION_REMINDER: "shop.registration_reminder",
  /** 0210: a payment link for the registration / renewal fee was created for the shop. */
  SHOP_REGISTRATION_PAYMENT_LINK: "shop.registration_payment_link",
  /** 0210: an admin changed the shop's registration expiry. */
  SHOP_REGISTRATION_EXPIRY_CHANGED: "shop.registration_expiry_changed",
  /** 0210: registration / renewal received (online or recorded offline) — valid until the new date. */
  SHOP_REGISTRATION_CONFIRMED: "shop.registration_confirmed",
  /** docs/fee-pay-later-2026-11 (0229): to the owner — the pay-later request was approved / rejected, or a fee deduction was taken from a payout. */
  SHOP_FEE_PAY_LATER: "shop.fee_pay_later",
  /** docs/fee-pay-later-2026-11 (0229): to administrators — an owner asked to pay the registration fee later. */
  SUPPORT_SHOP_FEE_PAY_LATER_REQUESTED: "support.shop_fee_pay_later_requested",
  /** docs/fee-pay-later-2026-11 (0229): to the dealer / franchise whose referral code the shop used — approve or reject. */
  DEALER_SHOP_FEE_PAY_LATER_REQUESTED: "dealer.shop_fee_pay_later_requested",
  /** 0232 (owner, 28-Nov-2026): to whoever now has a support escalation (franchisee, operators, admins) — act on it. */
  SUPPORT_ESCALATION_ASSIGNED: "support.escalation_assigned",
  /** 0232: to the shop owner — a reminder at each step of the escalation ladder (held shop, pay later, no products / sales). */
  SHOP_SUPPORT_REMINDER: "shop.support_reminder",
  /** DEF-02 (docs/gokesari-audit/GOKESARI_AUDIT_FINDINGS.md): a shop previously learned about a new order only by refreshing /shop/orders. */
  SHOP_NEW_ORDER: "shop.new_order",
  /** To the shop: a customer subscribed (one product, or several newspapers together) — docs/newspaper-subscriptions-2026-11. */
  SHOP_NEW_SUBSCRIPTION: "shop.new_subscription",
  /** To the shop: an order arrived while the shop is closed (customer confirmed they want to wait). */
  SHOP_ORDER_WHILE_CLOSED: "shop.order_while_closed",
  /** To the shop, once: it is open again and these queued orders are waiting for acceptance. */
  SHOP_OPENED_ORDERS_WAITING: "shop.opened_orders_waiting",
  /** To the shop, once per order: a delivery the customer booked in advance is due in about two hours. */
  SHOP_SCHEDULED_DELIVERY_DUE: "shop.scheduled_delivery_due",
  /** To the customer: order placed, shop closed, it will be processed when the shop opens. */
  ORDER_QUEUED_SHOP_CLOSED: "order.queued_shop_closed",
  /** To the customer, once: the shop has opened and can now accept the order. */
  ORDER_SHOP_NOW_OPEN: "order.shop_now_open",
  ORDER_CONFIRMED: "order.confirmed",
  ORDER_ACCEPTED: "order.accepted",
  ORDER_ASSIGNED: "order.assigned",
  ORDER_DELIVERY_FAILED: "order.delivery_failed",
  /** To the customer and the shop: after a failed delivery the order went back to the shop (RTO). */
  ORDER_RETURNED_TO_SHOP: "order.returned_to_shop",
  /** Shop proposed a replacement for an unavailable item; customer must decide. */
  ORDER_SUBSTITUTION_PROPOSED: "order.substitution_proposed",
  ORDER_ITEM_REMOVED: "order.item_removed",
  /** To the shop: no rider accepted yet — the system keeps retrying. */
  DELIVERY_UNASSIGNED: "delivery.unassigned",
  /** To the shop: the automatic rider search gave up (limit, time or delivery window). */
  DELIVERY_SEARCH_STOPPED: "delivery.search_stopped",
  /* --------------------------------------------------- disputes (GS-058) */
  DISPUTE_OPENED: "dispute.opened",
  DISPUTE_RESOLUTION_PROPOSED: "dispute.resolution_proposed",
  DISPUTE_RESOLVED: "dispute.resolved",
  DISPUTE_REJECTED: "dispute.rejected",
  /* ---------------------------------------------------- returns */
  RETURN_REQUESTED: "return.requested",
  RETURN_APPROVED: "return.approved",
  RETURN_REJECTED: "return.rejected",
  RETURN_CANCELLED: "return.cancelled",
  RETURN_PICKUP_OFFERED: "return.pickup_offered",
  RETURN_PICKUP_ASSIGNED: "return.pickup_assigned",
  RETURN_PICKUP_UNASSIGNED: "return.pickup_unassigned",
  RETURN_RIDER_EN_ROUTE: "return.rider_en_route",
  RETURN_PICKED_UP: "return.picked_up",
  RETURN_PICKUP_FAILED: "return.pickup_failed",
  RETURN_INSPECTION_PENDING: "return.inspection_pending",
  RETURN_REFUND_INITIATED: "return.refund_initiated",
  RETURN_REFUND_COMPLETED: "return.refund_completed",
  /** To the shop: the rider is at the counter. */
  DELIVERY_RIDER_AT_SHOP: "delivery.rider_at_shop",
  /** To the customer: the rider has reached the door / gate. */
  ORDER_RIDER_ARRIVING: "order.rider_arriving",
  /* ---------------------------------------------------- Phase 2 */
  SOCIETY_VERIFIED: "society.verified",
  SOCIETY_REJECTED: "society.rejected",
  SOCIETY_MEMBERSHIP_REQUESTED: "society.membership_requested",
  SOCIETY_MEMBERSHIP_DECIDED: "society.membership_decided",
  /** To society admins/operators: a rider is on the way to a society home (GS-046). */
  SOCIETY_SECURITY_ALERT: "society.security_alert",
  /** To the customer after delivery: rate the shop and rider. */
  RATING_REQUESTED: "rating.requested",
  SUBSCRIPTION_RESUMED: "subscription.resumed",
  SUBSCRIPTION_CANCELLED: "subscription.cancelled",
  // Phase 3
  MARKETING_CAMPAIGN: "marketing.campaign",
  CAMPAIGN_DECIDED: "marketing.campaign_decided",
  CAMPAIGN_SUBMITTED: "marketing.campaign_submitted",
  RISK_FLAG_RAISED: "risk.flag_raised",
  ORDER_READY: "order.ready",
  ORDER_OUT_FOR_DELIVERY: "order.out_for_delivery",
  ORDER_DELIVERED: "order.delivered",
  ORDER_CANCELLED: "order.cancelled",
  WALLET_TOPUP_SUCCESS: "wallet.topup_success",
  WALLET_LOW_BALANCE: "wallet.low_balance",
  SUBSCRIPTION_CREATED: "subscription.created",
  SUBSCRIPTION_MODIFIED: "subscription.modified",
  SUBSCRIPTION_SKIPPED: "subscription.skipped",
  SUBSCRIPTION_PAUSED: "subscription.paused",
  SUBSCRIPTION_ORDER_CREATED: "subscription.order_created",
  SUBSCRIPTION_PAYMENT_FAILED: "subscription.payment_failed",
  SUBSCRIPTION_UPCOMING_REMINDER: "subscription.upcoming_reminder",
  /** SM-004: the term ends soon, or the wallet will not cover the next delivery. */
  SUBSCRIPTION_RENEWAL_DUE: "subscription.renewal_due",
  SUBSCRIPTION_RENEWED: "subscription.renewed",
  /** SM-004: the end date passed; no further deliveries. */
  SUBSCRIPTION_COMPLETED: "subscription.completed",
  /** NEW-007: to the shop — accept this order soon or it is cancelled. */
  SHOP_ACCEPT_REMINDER: "shop.accept_reminder",
  /** NEW-007: to the shop — an order was cancelled because it was not accepted in time. */
  SHOP_ORDER_TIMED_OUT: "shop.order_timed_out",
  /** NEW-007: the order's tax invoice can be downloaded. */
  ORDER_INVOICE_READY: "order.invoice_ready",
  PRICE_CHANGED: "product.price_changed",
  GRIEVANCE_ACKNOWLEDGED: "grievance.acknowledged",
  GRIEVANCE_RESOLVED: "grievance.resolved",
  DELIVERY_PARTNER_APPROVED: "delivery_partner.approved",
  DELIVERY_PARTNER_REJECTED: "delivery_partner.rejected",
  DELIVERY_PARTNER_SUSPENDED: "delivery_partner.suspended",
  /** TC-DEL-015: the rider is told of a reactivation and a deactivation too. */
  DELIVERY_PARTNER_REACTIVATED: "delivery_partner.reactivated",
  DELIVERY_PARTNER_DEACTIVATED: "delivery_partner.deactivated",
  DELIVERY_PARTNER_CHANGE_DECIDED: "delivery_partner.change_decided",
  /* Gig worker flow (docs/gig-worker-2026-10). */
  /** To the partner: an admin decided their PAN or Aadhaar check by hand. */
  DELIVERY_PARTNER_KYC_DECIDED: "delivery_partner.kyc_decided",
  /** docs/identity-verification-2026-11: to the customer / shop owner — their identity check finished or was decided by an admin. */
  IDENTITY_VERIFICATION_DECIDED: "identity.verification_decided",
  /** To the partner: their police verification form or character certificate was approved or rejected. */
  DELIVERY_PARTNER_BACKGROUND_DOC_DECIDED: "delivery_partner.background_doc_decided",
  /** To the customer and the shop: the delivered order is complete (push + SMS + in-app). */
  ORDER_COMPLETED: "order.completed",
  SHOP_ORDER_COMPLETED: "shop.order_completed",
  SHOP_PRODUCT_IMAGE_DECIDED: "shop.product_image_decided",
  /* -------------------- Module 1: shop staff and bulk photo upload */
  /** To the person added: they may now edit a shop's product photos and descriptions. */
  SHOP_STAFF_ADDED: "shop.staff_added",
  SHOP_STAFF_REMOVED: "shop.staff_removed",
  /** Module 10 (docs/shop-staff-roles-2026-11): an invitation to join a shop's staff with a role; accept on /shop/staff-access (or /staff-invite from the e-mailed link). */
  SHOP_STAFF_INVITED: "shop.staff_invited",
  /** To the person: their role in a shop changed, or their access was suspended / restored. */
  SHOP_STAFF_ROLE_CHANGED: "shop.staff_role_changed",
  SHOP_STAFF_SUSPENDED: "shop.staff_suspended",
  SHOP_STAFF_REACTIVATED: "shop.staff_reactivated",
  /** To the owner: a person accepted their invitation. */
  SHOP_STAFF_INVITE_ACCEPTED: "shop.staff_invite_accepted",
  /** To the uploader: a bulk photo/description upload finished applying. */
  SHOP_MEDIA_IMPORT_FINISHED: "shop.media_import_finished",
  /** To the shop owner, and to the operator/admin who ran it: a bulk product upload finished (docs/product-import-2026-10). */
  SHOP_PRODUCT_IMPORT_FINISHED: "shop.product_import_finished",
  /** To the shop owner: an Excel / CSV upload of the product setup flow finished applying. */
  SHOP_BULK_UPLOAD_FINISHED: "shop.bulk_upload_finished",
  /* ------------------------------- Module 2: accounting integration */
  /** To the owner: an invoice / credit note / sync could not be sent to their accounting software. */
  INTEGRATION_SYNC_FAILED: "shop.integration_sync_failed",
  /** To the owner: items from their software have no usable selling price; GoKesari does not set one (30-Nov-2026). */
  INTEGRATION_PRICE_NEEDED: "shop.integration_price_needed",
  /** Module 3: a self-registered shop is approved (to the owner: SMS, WhatsApp, email when there is one). */
  SHOP_SELF_REGISTERED: "shop.self_registered",
  REFERRAL_REWARDED: "referral.rewarded",
  /** D-25: a referral reward was taken back after a fraud review. */
  REFERRAL_REVERSED: "referral.reversed",
  DELIVERY_OFFERED: "delivery.offered",
  SHOP_GST_VERIFIED: "shop.gst_verified",
  SHOP_GST_REJECTED: "shop.gst_rejected",
  SHOP_PAN_VERIFIED: "shop.pan_verified",
  SHOP_PAN_REJECTED: "shop.pan_rejected",
  /** Seller verification: a document checked out. */
  SHOP_DOCUMENT_VERIFIED: "shop.document_verified",
  /** Seller verification: a document failed, needs re-upload, or was rejected by an admin. */
  SHOP_DOCUMENT_ATTENTION: "shop.document_attention",
  /** Seller verification: an FSSAI or Shop Act document expires soon. */
  SHOP_DOCUMENT_EXPIRING: "shop.document_expiring",
  STOCK_LOW: "inventory.stock_low",
  /* ------------------------------------------------ framework additions */
  ORDER_PICKED_UP: "order.picked_up",
  SHOP_SUSPENDED: "shop.suspended",
  SHOP_REACTIVATED: "shop.reactivated",
  SECURITY_SIGN_IN: "security.sign_in",
  SECURITY_PHONE_CHANGED: "security.phone_changed",
  /** docs/dual-auth-2026-11: to an account with one verified factor (e.g. a shop registered by mobile only) — verify the missing one; in-app + SMS. */
  SECURITY_SECOND_FACTOR_NEEDED: "security.second_factor_needed",
  SECURITY_ROLE_CHANGED: "security.role_changed",
  SECURITY_ACCOUNT_STATUS: "security.account_status",
  /* ------------------------------------- event layer (docs/event-driven-2026-10) */
  /** To the customer, once per order: the rider search has started. */
  ORDER_RIDER_SEARCH: "order.rider_search",
  /** To the shop, once per order: the rider search has started. */
  SHOP_RIDER_SEARCH_STARTED: "shop.rider_search_started",
  /** To the shop: a rider declined or let an offer lapse; the next rider is being asked. */
  SHOP_RIDER_DECLINED: "shop.rider_declined",
  /** To the shop: a rider accepted and is coming for the pickup. */
  SHOP_RIDER_ASSIGNED: "shop.rider_assigned",
  SHOP_ORDER_PICKED_UP: "shop.order_picked_up",
  SHOP_ORDER_OUT_FOR_DELIVERY: "shop.order_out_for_delivery",
  SHOP_ORDER_DELIVERED: "shop.order_delivered",
  /** To the shop: the accept-by time passed and support has been asked to step in. */
  SHOP_ACCEPT_ESCALATED: "shop.accept_escalated",
  /** To the rider: an accepted delivery was cancelled or reassigned. */
  DELIVERY_CANCELLED: "delivery.cancelled",
  /** To the seller: a document is waiting for a person to review it. */
  SHOP_DOCUMENT_IN_REVIEW: "shop.document_in_review",
  /** To the shop: a customer opened a dispute on one of its orders. */
  SHOP_DISPUTE_OPENED: "shop.dispute_opened",
  /** To the customer and the shop: a dispute moved on (status, escalation). */
  DISPUTE_UPDATED: "dispute.updated",
  /** To the parties of a dispute: someone wrote on the case. */
  DISPUTE_COMMENT: "dispute.comment",
  /* Support (operators; administrators for SUPPORT_LEAD alerts). */
  SUPPORT_ACCEPT_OVERDUE: "support.accept_overdue",
  SUPPORT_RIDER_UNASSIGNED: "support.rider_unassigned",
  SUPPORT_NOTIFICATION_DEAD: "support.notification_dead",
  SUPPORT_SELLER_REVIEW: "support.seller_review",
  SUPPORT_SELLER_REVIEW_REMINDER: "support.seller_review_reminder",
  SUPPORT_SELLER_DECIDED: "support.seller_decided",
  SUPPORT_SHOP_AUTO_APPROVED: "support.shop_auto_approved",
  SUPPORT_SHOP_SELF_REGISTERED: "support.shop_self_registered",
  SUPPORT_REGISTRATION_PAYMENT_MISMATCH: "support.registration_payment_mismatch",
  SUPPORT_DISPUTE_OPENED: "support.dispute_opened",
  SUPPORT_DISPUTE_UPDATED: "support.dispute_updated",
  SUPPORT_DISPUTE_ESCALATED: "support.dispute_escalated",
  /* ------------------------- shop wallet & delivery code (docs/shop-wallet-delivery-otp-2026-10) */
  SHOP_WALLET_TOPUP_SUCCESS: "shop.wallet_topup_success",
  SHOP_WALLET_LOW_BALANCE: "shop.wallet_low_balance",
  SHOP_WALLET_ADJUSTED: "shop.wallet_adjusted",
  /** To the rider: the order they dropped is confirmed delivered. */
  DELIVERY_CONFIRMED: "delivery.confirmed",
  /** To the customer: too many wrong delivery codes; support is checking. */
  ORDER_DELIVERY_CODE_LOCKED: "order.delivery_code_locked",
  SHOP_DELIVERY_CODE_LOCKED: "shop.delivery_code_locked",
  SUPPORT_DELIVERY_CODE_LOCKED: "support.delivery_code_locked",
  /* ------------------------------------------------- docs/four-features-2026-10 */
  /** To the customer: the shop chose pickup / own delivery / GoKesari partner and a time. */
  ORDER_FULFILMENT_SET: "order.fulfilment_set",
  /** To the customer: the option, the delivery person or the time changed. */
  ORDER_FULFILMENT_CHANGED: "order.fulfilment_changed",
  /** To the shop: support changed how one of its orders is fulfilled. */
  SHOP_FULFILMENT_CHANGED: "shop.fulfilment_changed",
  /** To the customer and the shop: too many wrong pickup / delivery codes. */
  ORDER_FULFILMENT_CODE_LOCKED: "order.fulfilment_code_locked",
  SHOP_FULFILMENT_CODE_LOCKED: "shop.fulfilment_code_locked",
  SUPPORT_FULFILMENT_CODE_LOCKED: "support.fulfilment_code_locked",
  /** To the shop owner: a licence is required (grace period started) / decided / expiring. */
  SHOP_LEGAL_DOCUMENT_REQUIRED: "shop.legal_document_required",
  SHOP_LEGAL_DOCUMENT_DECIDED: "shop.legal_document_decided",
  SHOP_LEGAL_DOCUMENT_EXPIRING: "shop.legal_document_expiring",
  SUPPORT_LEGAL_DOCUMENT_SUBMITTED: "support.legal_document_submitted",
  /** To the owner when a shop of a licensed type goes live: the licence is due within the grace period. */
  SHOP_LICENCE_GRACE_NOTICE: "shop.licence_grace_notice",
  /** To admins and operators: a shop was suspended automatically for missing documents. */
  SUPPORT_SHOP_SUSPENDED_DOCUMENTS: "support.shop_suspended_documents",
  /** To the account holder: the ₹1 verification of a bank account succeeded / failed. */
  BANK_ACCOUNT_VERIFIED: "wallet.bank_account_verified",
  BANK_ACCOUNT_VERIFICATION_FAILED: "wallet.bank_account_verification_failed",
  /** To the customer: a refund is on its way to their bank / was paid / failed and is back in the wallet / was cancelled. */
  BANK_REFUND_REQUESTED: "wallet.bank_refund_requested",
  BANK_REFUND_PAID: "wallet.bank_refund_paid",
  BANK_REFUND_RETURNED: "wallet.bank_refund_returned",
  /** To finance (admins): a customer asked for a refund to their bank. */
  SUPPORT_BANK_REFUND_REQUESTED: "support.bank_refund_requested",
  /** To operations: a customer asked for a referral code. To the customer: a code was issued, or the request declined. */
  SUPPORT_CUSTOMER_REFERRAL_REQUEST: "support.customer_referral_request",
  CUSTOMER_REFERRAL_REQUEST_DECIDED: "customer.referral_request_decided",
  /** To support: someone asked for a shop referral code. */
  SUPPORT_REFERRAL_REQUEST: "support.referral_request",
  /** To the requester (when signed in): a referral code was issued, or the request declined. */
  SHOP_REFERRAL_REQUEST_DECIDED: "shop.referral_request_decided",
  /* ------------------------------------------- docs/inventory-accounting-2026-10 */
  /** To the shop owner: a supplier bill was read and waits for their review. */
  SHOP_BILL_READY: "shop.bill_ready",
  /** To the shop owner: a GST return is due soon (estimate of tax payable). */
  SHOP_GST_DUE_REMINDER: "shop.gst_due_reminder",
  /* >>> batch-2026-10 WS-A (payments, OTP, reference prices) — add entries below this line only */
  /** To the customer: an online payment was received (F1.7.3). */
  ORDER_PAYMENT_CAPTURED: "order.payment_captured",
  /** To the customer: an online payment failed; the order can be paid again. */
  ORDER_PAYMENT_FAILED: "order.payment_failed",
  /** To the customer: an online payment was not completed in time. */
  ORDER_PAYMENT_EXPIRED: "order.payment_expired",
  /** To the customer: money went back to the original payment method. */
  ORDER_PAYMENT_REFUNDED: "order.payment_refunded",
  /** To support: a payment needs a person (amount mismatch, late capture, stuck refund). */
  SUPPORT_PAYMENT_ATTENTION: "support.payment_attention",
  /** PAY-SM, to admins: a payment was disputed / charged back, or the dispute's outcome changed. */
  ADMIN_PAYMENT_CHARGEBACK: "support.payment_chargeback",
  /* <<< end WS-A */
  //
  /* >>> batch-2026-10 WS-B (dispatch, QR pickup, navigation) — add entries below this line only */
  /** To a rider: an order nearby was broadcast to every rider in range — first to accept gets it (F3.3.2). */
  DELIVERY_BROADCAST_OFFERED: "delivery.broadcast_offered",
  /** To a rider who had a broadcast offer: another rider accepted it first. */
  DELIVERY_OFFER_TAKEN: "delivery.offer_taken",
  /* Rider App v2 (0212) */
  RIDER_JOB_NEARBY: "delivery.rider_job_nearby",
  RIDER_SURGE_STARTED: "delivery.rider_surge_started",
  RIDER_SURGE_ENDED: "delivery.rider_surge_ended",
  RIDER_MILESTONE_UNLOCKED: "delivery.rider_milestone_unlocked",
  RIDER_SLOT_REMINDER: "delivery.rider_slot_reminder",
  RIDER_SOS_RAISED: "delivery.rider_sos_raised",
  RIDER_SOS_ACKNOWLEDGED: "delivery.rider_sos_acknowledged",
  RIDER_INSURANCE_STATUS: "delivery.rider_insurance_status",
  RIDER_REFERRAL_QUALIFIED: "delivery.rider_referral_qualified",
  /** To the shop: no rider took the single offer, so it went to all riders nearby. */
  SHOP_RIDER_OFFER_BROADCAST: "shop.rider_offer_broadcast",
  /* <<< end WS-B */
  //
  /* >>> batch-2026-10 WS-C (cancellation fee, refunds, help desk) — add entries below this line only */
  /** To the customer: a refund was requested / is processing / succeeded / failed (email + push). */
  ORDER_REFUND_UPDATED: "order.refund_updated",
  /** To the shop owner: the customer cancelled a packed order; the after-packing fee kept for the shop. */
  SHOP_ORDER_CANCELLED_AFTER_PACKING: "shop.order_cancelled_after_packing",
  /** To the requester: their ticket was received (number + SLA). */
  TICKET_RECEIVED: "ticket.received",
  /** To the requester / assignee: the ticket's status changed. */
  TICKET_STATUS_CHANGED: "ticket.status_changed",
  /** To the other side of the conversation: a new public reply. */
  TICKET_REPLY: "ticket.reply",
  /** To the requester: the ticket is closed — rate the help you got. */
  TICKET_CSAT_REQUESTED: "ticket.csat_requested",
  /** To the shop owner: support needs the shop's input on a ticket about its order. */
  SHOP_TICKET_AWAITING: "shop.ticket_awaiting",
  /** To support (operators + admins): a new ticket. */
  SUPPORT_TICKET_NEW: "support.ticket_new",
  /** To the assignee: a ticket was assigned to them. */
  SUPPORT_TICKET_ASSIGNED: "support.ticket_assigned",
  /** To administrators (and the assignee): a ticket was escalated (manually or on an SLA breach). */
  SUPPORT_TICKET_ESCALATED: "support.ticket_escalated",
  /** To the assignee or support: the requester or shop replied. */
  SUPPORT_TICKET_REPLY: "support.ticket_reply",
  /* <<< end WS-C */
  //
  /* >>> batch-2026-10 WS-D (operator-limited, product master data) — add entries below this line only */
  /** To the owner: an operator registered your shop for you (after you confirmed the emailed code). */
  SHOP_ONBOARDED_BY_OPERATOR: "shop.onboarded_by_operator",
  /** To the owner (email): pay the registration fee with this link. */
  SHOP_REGISTRATION_FEE_LINK: "shop.registration_fee_link",
  /** To the owner and the onboarding operator: the registration fee was paid online. */
  SHOP_REGISTRATION_FEE_PAID: "shop.registration_fee_paid",
  /** To the onboarding operator: the fee did not go through — the shop waits for an administrator. */
  SHOP_REGISTRATION_FEE_FAILED: "shop.registration_fee_failed",
  /** To administrators: an operator-onboarded shop's fee failed or expired; it is pending their approval. */
  SUPPORT_SHOP_FEE_FAILED: "support.shop_registration_fee_failed",
  /** To administrators (onboarding Phase B, G14): a shop paid its fee but was not approved automatically — review it. */
  SUPPORT_SHOP_PAID_PENDING: "support.shop_paid_pending_review",
  /** To whoever started it: a product-master import finished (counts, error file). */
  PMD_IMPORT_FINISHED: "product.master_import_finished",
  /* <<< end WS-D */
  //
  /* >>> batch-2026-10 WS-E (invoicing, payouts, statutory) — add entries below this line only */
  /** To the shop owner: a copy of the customer's invoice for an order (PDF attached by email). */
  SHOP_INVOICE_COPY: "shop.invoice_copy",
  /** To the shop owner: a payout was paid (UTR) — statement PDF/CSV attached by email. */
  SHOP_PAYOUT_PAID: "shop.payout_paid",
  /** To the shop owner: this cycle's payout is held (no verified bank account, below the minimum, nothing owed). */
  SHOP_PAYOUT_HELD: "shop.payout_held",
  /** To the shop owner: the bank transfer failed (it is retried / handled by finance). */
  SHOP_PAYOUT_FAILED: "shop.payout_failed",
  /** To the shop owner: GoKesari's tax invoice for its fees this cycle. */
  SHOP_PLATFORM_INVOICE: "shop.platform_invoice",
  /** To administrators: a payout batch was drafted and waits for approval. */
  SUPPORT_PAYOUT_BATCH_DRAFTED: "support.payout_batch_drafted",
  /** To administrators: a payout transfer failed for good (retries used up). */
  SUPPORT_PAYOUT_FAILED: "support.payout_failed",
  /** To administrators: the payout provider says GoKesari's payouts account balance is low (23-Nov-2026). */
  SUPPORT_PAYOUT_LOW_BALANCE: "support.payout_low_balance",
  /* <<< end WS-E */
  //
  /* >>> batch-2026-10 WS-F (notifications, push, broadcasts, mobile) — add entries below this line only */
  /** F3.3.2: an announcement from GoKesari (admin / operator broadcast) — category ANNOUNCEMENTS. */
  BROADCAST: "broadcast.announcement",
  /** F3.3.2: to the admin / operator who sent it — a broadcast finished sending. */
  SUPPORT_BROADCAST_FINISHED: "support.broadcast_finished",
  /* <<< end WS-F */
  //
  /* >>> purchase lists (docs/purchase-lists-2026-10) */
  /** To the customer: a weekly / monthly list is due again — update the quantities and order. */
  PURCHASE_LIST_DUE: "list.due",
  /** docs/ux-audit-2026-11: a shop the customer asked about now has products to order. */
  NOTIFY_SHOP_READY: "list.shop_ready",
  /** docs/ux-audit-2026-11: an item the customer asked about is back in stock. */
  NOTIFY_ITEM_BACK: "list.item_back",
  /* <<< end purchase lists */
  //
  /* >>> dealer programme (docs/dealer-programme) */
  /** To the applicant: the dealer application was received and waits for approval. */
  DEALER_APPLICATION_RECEIVED: "dealer.application_received",
  /** To the dealer: approved (with the code), rejected, suspended, reactivated or terminated, with the reason. */
  DEALER_STATUS_CHANGED: "dealer.status_changed",
  /** To the dealer: a document was rejected; upload it again. */
  DEALER_DOCUMENT_REJECTED: "dealer.document_rejected",
  /** To the dealer: a shop was attributed to them (code, dealer-assisted or lead). */
  DEALER_SHOP_ATTRIBUTED: "dealer.shop_attributed",
  /** To the dealer: their lead was closed because the shop registered with another dealer. */
  DEALER_LEAD_CLOSED: "dealer.lead_closed",
  /** To the dealer: an attribution claim was decided. */
  DEALER_DISPUTE_DECIDED: "dealer.dispute_decided",
  /** To the shop owner: a dealer registered the shop for them; pay the registration fee to finish. */
  DEALER_ASSISTED_SHOP_REGISTERED: "dealer.assisted_shop_registered",
  /** To the dealer: a shop counted for them was approved. */
  DEALER_SHOP_APPROVED: "dealer.shop_approved",
  /** Onboarding Phase B (B2): the shop's first products are live — to the owner and the dealer it is counted for. */
  SHOP_FIRST_PRODUCTS_LIVE: "shop.first_products_live",
  DEALER_SHOP_FIRST_PRODUCTS: "dealer.shop_first_products",
  /**
   * Onboarding Phase 2 (WP4): a shop registration has had no step for 24 h (stage 1) or 72 h
   * (stage 2) — to the owner with a resume link; at stage 2 also to the dealer whose code it used.
   */
  SHOP_REGISTRATION_IDLE: "shop.registration_idle",
  DEALER_REGISTRATION_IDLE: "dealer.registration_idle",
  /** To the dealer: a payout was made, with the bank reference. */
  DEALER_PAYOUT_PAID: "dealer.payout_paid",
  /** docs/dealer-programme: the month closed — registrations, commission earned, the payout drafted. */
  DEALER_COMMISSION_STATEMENT: "dealer.commission_statement",
  /** To the dealer: an admin lowered the rating, with the reason. */
  DEALER_RATING_CHANGED: "dealer.rating_changed",
  /** TIERED (0136): to a payee — commission earned on a shop (part 1, part 2, override, renewal, bonus); push too. */
  DEALER_COMMISSION_EARNED: "dealer.commission_earned",
  /** TIERED (0136): to every payee on a shop — its commission was reversed (refund, waiver, fraud, duplicate); push too. */
  DEALER_COMMISSION_REVERSED: "dealer.commission_reversed",
  /** TIERED (0136): to a team member — promoted, moved, or a sub-agent request decided. */
  DEALER_TEAM_CHANGED: "dealer.team_changed",
  /** Onboarding v2 (docs/onboarding-v2-2026-11): to a customer — a dealer or team lead asks them to join "My team"; e-mail + SMS too. */
  DEALER_TEAM_INVITATION: "dealer.team_invitation",
  /** Owner, 5 Nov 2026: the daily / weekly team report — to the main dealer, each team lead (own team) and admins; e-mail too. */
  DEALER_TEAM_REPORT: "dealer.team_report",
  /** Gap report C2: to a payee — the month's commission is held until the PAN / bank / agreement is added; push too. */
  DEALER_PAYOUT_HELD: "dealer.payout_held",
  /** Gap report C7: to a payee — the bank transfer failed (it is retried, or finance follows up); push too. */
  DEALER_PAYOUT_FAILED: "dealer.payout_failed",
  /** 0151 territory dealers: to the dealer — a territory given, paid, renewal due, expired, released or cancelled; push too. */
  DEALER_TERRITORY_CHANGED: "dealer.territory_changed",
  /** 0157 franchise (docs/franchise): to the franchise owner — booking, activation, payment failed, renewal, expiry reminders, area expired; push / SMS / WhatsApp on request. */
  FRANCHISE_NOTICE: "dealer.franchise_notice",
  /** Shop-refers-shop (0137): to the shop owner — a referral reward was credited; push too. */
  SHOP_REFERRAL_REWARDED: "shop.referral_rewarded",
  /** Shop-refers-shop (0137): to the shop owner — a referral reward was taken back after a review; push too. */
  SHOP_REFERRAL_REVERSED: "shop.referral_reversed",
  /** Owner 23-Dec-2026 (rule deliveryFees.shopDailyEmail): to the shop owner — yesterday's delivered orders with delivery and platform charges and the amount to receive; none on a day without orders. */
  SHOP_DAILY_STATEMENT: "shop.daily_statement",
  /** To the shop owner: approved instantly on GST/PAN verification + payment — ready for product upload (email). */
  SHOP_READY_FOR_PRODUCT_UPLOAD: "shop.ready_for_product_upload",
  /* <<< end dealer programme */
  /* >>> Puja Samagri (docs/puja-samagri-2026-11) */
  /** To the shop owner: staff approved, rejected or merged a product type or product the owner created; push too. */
  SHOP_CATALOGUE_SUBMISSION_DECIDED: "shop.catalogue_submission_decided",
  /** To the shop owner: a customer asks the price of a loose / perishable item with no price yet; push too. */
  SHOP_PRICE_REQUESTED: "shop.price_requested",
  /** To the customer: the shop set the price they asked for — the item can go in the cart now; push too. */
  CUSTOMER_PRICE_CONFIRMED: "order.price_confirmed",
  /* <<< Puja Samagri */
  /* >>> rider bank payouts (docs/gig-bank-payouts-2026-10) — "delivery" prefix: the Deliveries category */
  /** To the rider: a withdrawal was sent to the bank. */
  RIDER_WITHDRAWAL_SENT: "delivery.rider_withdrawal_sent",
  /** To the rider: money reached the bank (withdrawal or monthly payout), with UTR and the summary. */
  RIDER_PAYOUT_PAID: "delivery.rider_payout_paid",
  /** To the rider: a transfer failed; the amount is back in their balance (or with finance for a retry). */
  RIDER_PAYOUT_FAILED: "delivery.rider_payout_failed",
  /** To the rider: the monthly run carried their earnings forward (below the minimum, no verified account…). */
  RIDER_PAYOUT_CARRIED: "delivery.rider_payout_carried",
  /* <<< rider bank payouts */
  /* >>> billing v2 (docs/billing) */
  /** To admins: one of GoKesari's own returns (GSTR-8, GSTR-1, GSTR-3B, TDS) is due soon and not marked filed. */
  ADMIN_COMPLIANCE_DUE: "compliance.due_reminder",
  /** To the shop owner: the monthly TCS / TDS statement from GoKesari is ready. */
  SHOP_TAX_STATEMENT_READY: "shop.tax_statement_ready",
  /* <<< billing v2 */
  /* >>> consultant appointments (docs/consult-booking-2026-11) — to the customer and to the consultant / firm */
  CONSULT_BOOKED: "consult.booked",
  CONSULT_CONFIRMED: "consult.confirmed",
  CONSULT_PENDING_APPROVAL: "consult.pending_approval",
  CONSULT_RESCHEDULED: "consult.rescheduled",
  CONSULT_CANCELLED: "consult.cancelled",
  CONSULT_PAYMENT: "consult.payment",
  CONSULT_REFUND: "consult.refund",
  CONSULT_REMINDER: "consult.reminder",
  CONSULT_COMPLETED: "consult.completed",
  CONSULT_DISPUTE: "consult.dispute",
  CONSULT_VERIFICATION: "consult.verification",
  /* <<< consultant appointments */
  //
  /* >>> GoKesari Health (docs/health/) — patients, doctors, clinics, medical stores, home care, equipment, Prime */
  HEALTH_PRESCRIPTION_ISSUED: "health.prescription_issued",
  HEALTH_PRESCRIPTION_AMENDED: "health.prescription_amended",
  HEALTH_SUGGESTION: "health.suggestion",
  HEALTH_REFERRAL_RECEIVED: "health.referral_received",
  HEALTH_CONSENT: "health.consent",
  HEALTH_FAMILY_LINK: "health.family_link",
  HEALTH_RECORD_ADDED: "health.record_added",
  HEALTH_RX_REQUEST: "health.rx_request",
  HEALTH_RX_QUOTED: "health.rx_quoted",
  HEALTH_RX_DECLINED: "health.rx_declined",
  HEALTH_RX_EXPIRED: "health.rx_expired",
  HEALTH_RX_APPROVED: "health.rx_approved",
  HEALTH_RX_READY: "health.rx_ready",
  HEALTH_RX_OUT_FOR_DELIVERY: "health.rx_out_for_delivery",
  HEALTH_RX_COMPLETED: "health.rx_completed",
  HEALTH_CARE_BOOKING: "health.care_booking",
  HEALTH_CARE_VISIT: "health.care_visit",
  HEALTH_CARE_SOS: "health.care_sos",
  HEALTH_RENTAL: "health.rental",
  HEALTH_RENTAL_DUE: "health.rental_due",
  HEALTH_PRIME: "health.prime",
  HEALTH_PRIME_RENEWAL: "health.prime_renewal",
  HEALTH_CALL_MISSED: "health.call_missed",
  HEALTH_VERIFICATION: "health.verification",
  HEALTH_BREAK_GLASS: "health.break_glass",
  /* <<< GoKesari Health */
  //
  /* >>> WhatsApp shop orders (docs/smart-shopping-2026-11/FEATURE3_WHATSAPP_ORDERS.md) */
  /** To the shop owner: a WhatsApp order alert could not be delivered — in-app, SMS and e-mail instead. */
  SHOP_WHATSAPP_FAILED: "shop.whatsapp_failed",
  /* <<< WhatsApp shop orders */
  //
  /* >>> docs/flows-v3/wave2.md (flags flow_f2 … flow_f13) */
  /** To the customer: the shop did not accept in time — a nearby shop lists the same items (F19). */
  ORDER_ALTERNATIVE_SHOP: "order.alternative_shop",
  /** To the shop owner: no rider was found and the order was cancelled with a full refund (F19). */
  SHOP_ORDER_NO_RIDER_CANCELLED: "shop.order_no_rider_cancelled",
  /** To the shop owner: a pickup order was not collected in time — it may be cancelled (F19). */
  SHOP_PICKUP_NOT_COLLECTED: "shop.pickup_not_collected",
  /** To the shop owner: the customer asks to cancel a packed order (F16). */
  SHOP_CANCEL_REQUESTED: "shop.cancel_requested",
  /** To the customer: the shop agreed to / declined the cancellation of a packed order (F16). */
  ORDER_CANCEL_REQUEST_DECIDED: "order.cancel_request_decided",
  /** To the shop owner: a return on their order was refunded and the shop's share reversed (F16). */
  SHOP_RETURN_REFUNDED: "shop.return_refunded",
  /** To the customer: one shop of a multi-shop order declined — the other parts may be cancelled (F20). */
  ORDER_GROUP_PART_CANCELLED: "order.group_part_cancelled",
  /* <<< docs/flows-v3/wave2.md */
  //
  /* >>> RBAC v2 (docs/rbac) */
  /** To the shop owner: Support proposed changes to the shop or its products, waiting for approval. */
  SHOP_CHANGE_REQUESTED: "shop.change_requested",
  /** To the shop owner: reminder (24 h, 72 h) of a change request still waiting. */
  SHOP_CHANGE_REMINDER: "shop.change_reminder",
  /** To staff: an approval request waits for you (CA, admin). */
  STAFF_APPROVAL_PENDING: "staff.approval_pending",
  /** To the Support User: the owner decided (approved, partly approved, rejected), or it expired / was superseded. */
  STAFF_CHANGE_DECIDED: "staff.change_decided",
  /** To staff: a ticket was assigned to you, or a ticket you raised moved on. */
  STAFF_TICKET_UPDATE: "staff.ticket_update",
  /** To an Operations User: a task was assigned to you. */
  STAFF_TASK_ASSIGNED: "staff.task_assigned",
  /* <<< RBAC v2 */
  //
  /* >>> Seller agreements (docs/seller-agreements-2026-11) — text built in English / Marathi / Hindi by the service. */
  /** To the shop owner: a new agreement version takes effect on a date (30-day change notice), or a signature is due. */
  SHOP_AGREEMENT_NOTICE: "shop.agreement_notice",
  /** To the shop owner: staff or a dealer registered the shop — review and sign your agreements (link). */
  SHOP_AGREEMENT_SIGN_REQUEST: "shop.agreement_sign_request",
  /** To the shop owner: your signed agreements are in My Agreements (SMS / WhatsApp notice beside the e-mail). */
  SHOP_AGREEMENT_SIGNED: "shop.agreement_signed",
  /** To admins: a signed-agreement e-mail could not be delivered after its retries. */
  STAFF_AGREEMENT_EMAIL_FAILED: "staff.agreement_email_failed",
  /* <<< Seller agreements */
} as const;

export type NotificationType =
  (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];
