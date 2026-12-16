import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { cookies } from "next/headers";
import { getCurrentMember, SESSION_COOKIE } from "./auth/server";
import { json, sameOrigin } from "./auth/http";
import { generatePromptPayPayload } from "./promptpay";
import { MAX_SLIP_BYTES, paymentReadiness, validateSlip, validImageSignature, type Receiver, type PaymentQuote } from "./payment-policy";
import { z } from "zod";
import { onlineCancellationReads } from "./online-cancellation-rollout-server";

const uuid = z.string().uuid();
const checkoutCouponsEnabled = () => process.env.R6_CHECKOUT_COUPONS_ENABLED === "true";
const createInput = z.object({ packageId: z.number().int().positive(), promoCode: z.string().trim().max(40).default(""),
  checkoutCouponId: z.number().int().positive().max(2147483647).optional(), requestKey: uuid, catalogVersion: z.number().int().positive() }).strict()
  .refine(input => !input.promoCode || input.checkoutCouponId === undefined);
const sqlClient = () => {
  if (!process.env.DATABASE_URL) throw Error("Database unavailable");
  return neon(process.env.DATABASE_URL);
};
export type PaymentOrder = {
  id: string; member_id: number; package_snapshot: PaymentQuote["package"];
  receiver_snapshot: Receiver; amount_satang: number; subtotal_satang: number; discount_satang: number;
  created_at: string; expires_at: string; upload_deadline: string; status: "PENDING" | "PAID" | "REJECTED"; paid_at: string | null;
    rejection_reason: string | null; confirmed_at: string | null;
  membership_expires_at: string | null; points_earned: number;
  checkout_coupon_snapshot?: { title: string; kind: "DISCOUNT" | "POINTS" } | null;
  checkout_coupon_points?: number;
  promo_snapshot?: { code?: string; discountType?: string; discountValue?: number } | null;
};

function receiverConfig(): Receiver {
  const receiver = { promptpay: process.env.PAYMENT_PROMPTPAY_MOBILE ?? "", bankCode: process.env.PAYMENT_RECEIVER_BANK_CODE ?? "", bankAccount: process.env.PAYMENT_RECEIVER_BANK_ACCOUNT ?? "", name: process.env.PAYMENT_RECEIVER_NAME ?? "" };
  if (!/^0[689]\d{8}$/.test(receiver.promptpay) || !/^\d{3}$/.test(receiver.bankCode) || !/^\d{10}$/.test(receiver.bankAccount) || !receiver.name.trim() || !process.env.EASYSLIP_PAYMENT_V2_API_KEY) throw Error("Payment configuration unavailable");
  return receiver;
}
async function identity() {
  const member = await getCurrentMember();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return member && token && /^[a-f0-9]{64}$/.test(token) ? { member, digest: createHash("sha256").update(token).digest("hex") } : null;
}
export function publicOrder(order: PaymentOrder) {
  return { id: order.id, package: order.package_snapshot, receiver: order.receiver_snapshot,
    amountSatang: order.amount_satang, subtotalSatang: order.subtotal_satang, discountSatang: order.discount_satang,
    createdAt: order.created_at, expiresAt: order.expires_at, uploadDeadline: order.upload_deadline, status: order.status, paidAt: order.paid_at,
        confirmedAt: order.confirmed_at, rejectionReason: order.rejection_reason, readiness: paymentReadiness(process.env),
    membershipExpiresAt: order.membership_expires_at, pointsEarned: order.points_earned,
    referralCode: order.promo_snapshot?.discountType === "FIXED" && order.promo_snapshot.discountValue === 0 ? order.promo_snapshot.code : undefined,
    checkoutCoupon: order.checkout_coupon_snapshot ? { title: order.checkout_coupon_snapshot.title,
      kind: order.checkout_coupon_snapshot.kind, points: order.checkout_coupon_points ?? 0 } : null,
    qrPayload: paymentReadiness(process.env).transfersEnabled && order.status === "PENDING" && Date.parse(order.expires_at) > Date.now() ? generatePromptPayPayload(order.receiver_snapshot.promptpay, order.amount_satang / 100) : null };
}

// Bound actual bytes (also for chunked bodies) and time spent reading, before parsing.
export async function boundedBody(request: Pick<Request, "headers" | "body">, maxBytes: number, timeoutMs = 10_000) {
  if (Number(request.headers.get("content-length")) > maxBytes) throw Error("ข้อมูลใหญ่เกินกำหนด");
  const reader = request.body?.getReader();
  if (!reader) throw Error("ไม่พบข้อมูล");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const timer = setTimeout(() => { void reader.cancel().catch(() => {}); }, timeoutMs);
  const deadline = Date.now() + timeoutMs;
  try {
    while (true) {
      const part = await reader.read();
      if (Date.now() >= deadline) throw Error("อ่านข้อมูลหมดเวลา");
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) throw Error("ข้อมูลใหญ่เกินกำหนด");
      chunks.push(part.value);
    }
    return Buffer.concat(chunks);
  } finally { clearTimeout(timer); void reader.cancel().catch(() => {}); }
}

export async function createOrder(request: Request) {
  if (!sameOrigin(request)) return json({ error: "ไม่อนุญาตคำขอข้ามเว็บไซต์" }, 403);
  try {
    const auth = await identity();
    if (!auth) return json({ error: "กรุณาเข้าสู่ระบบสมาชิก" }, 401);
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return json({ error: "ข้อมูลไม่ถูกต้อง" }, 400);
    const parsed = createInput.safeParse(JSON.parse((await boundedBody(request, 4096)).toString("utf8")));
    if (!parsed.success) return json({ error: "ข้อมูลคำสั่งซื้อไม่ถูกต้อง" }, 400);
    if (parsed.data.checkoutCouponId !== undefined && !checkoutCouponsEnabled()) {
      return json({ error: "ระบบยังไม่เปิดใช้คูปองสำหรับคำสั่งซื้อ" }, 503);
    }
    // Database locks the catalog version and constructs the authoritative price/benefits.
    const quote = { package: { id: parsed.data.packageId, catalogVersion: parsed.data.catalogVersion },
      promo: parsed.data.promoCode ? { code: parsed.data.promoCode.toUpperCase() } : null,
      checkoutCouponId: parsed.data.checkoutCouponId };
    const readiness = paymentReadiness(process.env);
    if (!readiness.transfersEnabled) return json({ error: readiness.blocker, readiness }, 503);
    const receiver = receiverConfig();
    const sql = sqlClient();
    const id = randomUUID();
    const rows = quote.checkoutCouponId === undefined
      ? await sql`SELECT * FROM create_catalog_package_payment_order(${id}::uuid, ${auth.member.id}, ${auth.digest}, ${parsed.data.requestKey}::uuid, ${JSON.stringify(quote)}::jsonb, ${JSON.stringify(receiver)}::jsonb)`
      : await sql`SELECT * FROM r6_create_checkout_coupon_order(${id}::uuid, ${auth.member.id}, ${auth.digest}, ${parsed.data.requestKey}::uuid, ${JSON.stringify(quote)}::jsonb, ${JSON.stringify(receiver)}::jsonb)`;
    return json({ order: publicOrder(rows[0] as PaymentOrder) }, 201);
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P4F01") return json({ code: "STAFF_TERM_PURCHASE_BLOCKED", error: "ยังซื้อแพ็กเกจเพิ่มออนไลน์ไม่ได้ เนื่องจากมีสิทธิ์ต่ออายุจากเจ้าหน้าที่ กรุณาติดต่อเจ้าหน้าที่" }, 409);
    if ((error as { code?: string } | null)?.code === "P6C01") return json({ error: "คูปองนี้หมดอายุ ถูกจองไว้ หรือใช้ไม่ได้แล้ว" }, 409);
    if ((error as { code?: string } | null)?.code === "P6C02") return json({ error: "ใช้คูปองกับแพ็กเกจนี้ไม่ได้ ยอดโอนหลังหักส่วนลดต้องมากกว่า 0 บาท" }, 409);
    if ((error as { message?: string }).message === "Stale catalog version") return json({ code: "PACKAGE_CATALOG_CHANGED", error: "แพ็กเกจมีการเปลี่ยนราคา/สิทธิ์แล้ว กรุณาปิดหน้าต่างและโหลดแพ็กเกจใหม่ก่อนยืนยัน" }, 409);
    const msg = (error as { message?: string } | null)?.message ?? "";
    if (msg === "Promo already used or reserved" || msg === "Assignment already reserved or consumed") {
      return json({ error: "บัญชีนี้ใช้โค้ดนี้ไปแล้ว หรือมีคำสั่งซื้อเดิมที่จองโค้ดอยู่" }, 409);
    }
    if (/Promo quota/i.test(msg)) return json({ error: "โควตาการใช้โค้ดนี้เต็มแล้ว" }, 409);
    if (/Promo unavailable|Promo not assigned|Minimum order|Promo expired|Invalid discount/i.test(msg)) {
      return json({ error: "ใช้โค้ดส่วนลดนี้ไม่ได้ กรุณาตรวจรหัส วันหมดอายุ ยอดซื้อ และแพ็กเกจที่ร่วมรายการ" }, 409);
    }
    return json({ error: "สร้างคำสั่งซื้อไม่ได้ กรุณาโหลดรายการค้างก่อน (อาจมีรายการค้าง/โควตาเต็ม/ระบบยังไม่พร้อม)" }, 409);
  }
}

export async function cancelOrder(request: Request, orderId: string) {
  if (!sameOrigin(request)) return json({ error: "ไม่อนุญาตคำขอข้ามเว็บไซต์" }, 403);
  if (!uuid.safeParse(orderId).success) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
  try {
    const auth = await identity();
    if (!auth) return json({ error: "กรุณาเข้าสู่ระบบ" }, 401);
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return json({ error: "ข้อมูลไม่ถูกต้อง" }, 400);
    try {
      const parsed = z.object({ confirmedNotTransferred: z.literal(true) }).strict().safeParse(JSON.parse((await boundedBody(request, 1024)).toString("utf8")));
      if (!parsed.success) return json({ error: "ต้องยืนยันว่ายังไม่ได้โอนเงิน" }, 400);
    } catch { return json({ error: "ข้อมูลยืนยันไม่ถูกต้อง" }, 400); }
    const sql = sqlClient();
    // Separate statements under READ COMMITTED see a claim that committed while the order lock waited.
    // Lock member/session first, matching the finalizer's member-before-order lock ordering.
    const [sessions, orders, cancelled, replay] = await sql.transaction([
      sql`SELECT s.member_id FROM members m JOIN auth_sessions s ON s.member_id = m.id
        WHERE m.id = ${auth.member.id} AND m.status <> 'SUSPENDED' AND s.token_hash = ${auth.digest}
        AND s.mode = 'NORMAL' AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp() FOR SHARE OF m, s`,
      sql`SELECT o.* FROM package_payment_orders o WHERE o.id = ${orderId}::uuid AND o.member_id = ${auth.member.id}
        AND EXISTS (SELECT 1 FROM auth_sessions s JOIN members m ON m.id = s.member_id
          WHERE s.member_id = o.member_id AND s.token_hash = ${auth.digest} AND s.mode = 'NORMAL'
          AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp() AND m.status <> 'SUSPENDED') FOR UPDATE OF o`,
      sql`UPDATE package_payment_orders o SET status = 'REJECTED', rejection_reason = 'CUSTOMER_CANCELLED'
        WHERE o.id = ${orderId}::uuid AND o.member_id = ${auth.member.id} AND o.status = 'PENDING'
        AND NOT EXISTS (SELECT 1 FROM package_payment_attempts a WHERE a.order_id = o.id)
        AND EXISTS (SELECT 1 FROM auth_sessions s JOIN members m ON m.id = s.member_id
          WHERE s.member_id = o.member_id AND s.token_hash = ${auth.digest} AND s.mode = 'NORMAL'
          AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp() AND m.status <> 'SUSPENDED') RETURNING o.*`,
      sql`SELECT o.* FROM package_payment_orders o WHERE o.id = ${orderId}::uuid AND o.member_id = ${auth.member.id}
        AND o.status = 'REJECTED' AND o.rejection_reason = 'CUSTOMER_CANCELLED'
        AND NOT EXISTS (SELECT 1 FROM package_payment_attempts a WHERE a.order_id = o.id)
        AND EXISTS (SELECT 1 FROM auth_sessions s JOIN members m ON m.id = s.member_id
          WHERE s.member_id = o.member_id AND s.token_hash = ${auth.digest} AND s.mode = 'NORMAL'
          AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp() AND m.status <> 'SUSPENDED')`,
    ], { isolationLevel: "ReadCommitted" });
    if (!sessions[0]) return json({ error: "กรุณาเข้าสู่ระบบสมาชิกปกติ" }, 401);
    if (!orders[0]) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
    const order = cancelled[0] ?? replay[0];
    if (!order) return json({ error: "ยกเลิกไม่ได้ รายการมีการตรวจสอบหรือสิ้นสุดแล้ว" }, 409);
    return json({ order: publicOrder(order as PaymentOrder) });
  } catch { return json({ error: "ไม่สามารถยกเลิกคำสั่งซื้อได้ กรุณาลองใหม่" }, 503); }
}

export async function getOrder(orderId: string) {
  if (!uuid.safeParse(orderId).success) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
  try {
    const auth = await identity();
    if (!auth) return json({ error: "กรุณาเข้าสู่ระบบ" }, 401);
    const sql = sqlClient();
    const rows = await sql`SELECT * FROM package_payment_orders WHERE id = ${orderId}::uuid AND member_id = ${auth.member.id}`;
    if (!rows[0]) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
    const attempts = await sql`SELECT state, rejection_reason, updated_at, provider_calls FROM package_payment_attempts WHERE order_id = ${orderId}::uuid ORDER BY created_at DESC LIMIT 1`;
    const audits = await sql`SELECT id FROM package_payment_resolution_audit WHERE order_id = ${orderId}::uuid AND action = 'OWNER_RECHECK' LIMIT 1`;
    return json({ order: publicOrder(rows[0] as PaymentOrder), verification: attempts[0] ?? null, ownerRecheckAvailable: auth.member.role === "OWNER" && rows[0].status === "PENDING" && attempts[0]?.state === "REJECTED" && attempts[0]?.rejection_reason === "PROVIDER_VALIDATION_FAILED" && attempts[0]?.provider_calls === 1 && !audits[0], ownerRecheckPrepared: auth.member.role === "OWNER" && !!audits[0] && attempts[0]?.state === "UNKNOWN" && attempts[0]?.provider_calls === 1 });
  } catch { return json({ error: "อ่านคำสั่งซื้อไม่ได้" }, 503); }
}

export async function paymentAccount() {
  const auth = await identity();
  if (!auth) throw Error("Unauthorized");
  const sql = sqlClient();
  const onlineReads = await onlineCancellationReads(sql);
  // The restored aggregate, current package and immutable history share one snapshot.
  const [snapshot] = onlineReads ? await sql`
    SELECT m.status, m.expire_date, m.points,
      (SELECT a.package_snapshot FROM r4_online_private.active_paid_orders a
       WHERE a.member_id = m.id ORDER BY a.created_at DESC, a.id DESC LIMIT 1) AS package,
      COALESCE((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.created_at DESC, h.id DESC) FROM (
        SELECT o.*, c.cancelled_at, c.refund_satang
        FROM package_payment_orders o LEFT JOIN r4_online_private.cancellations c ON c.order_id = o.id
        WHERE o.member_id = m.id ORDER BY o.created_at DESC, o.id DESC LIMIT 30
      ) h), '[]'::jsonb) AS orders
    FROM members m WHERE m.id = ${auth.member.id} AND m.status <> 'SUSPENDED'` : [];
  if (onlineReads && !snapshot) throw Error("Unauthorized");
  const orders = (snapshot ? snapshot.orders : await sql`SELECT * FROM package_payment_orders WHERE member_id = ${auth.member.id} ORDER BY created_at DESC LIMIT 30`) as
    (PaymentOrder & { cancelled_at?: string | null; refund_satang?: number | null })[];
  const paid = orders.filter(o => o.status === "PAID");
  const pending = orders.find(o => o.status === "PENDING");
  let ownerRecheckAvailable = false, ownerRecheckPrepared = false;
  if (pending && auth.member.role === "OWNER") {
    const attempts = await sql`SELECT state, rejection_reason, provider_calls FROM package_payment_attempts WHERE order_id = ${pending.id}::uuid ORDER BY created_at DESC LIMIT 1`;
    const audits = await sql`SELECT id FROM package_payment_resolution_audit WHERE order_id = ${pending.id}::uuid AND action = 'OWNER_RECHECK' LIMIT 1`;
    ownerRecheckAvailable = attempts[0]?.state === "REJECTED" && attempts[0]?.rejection_reason === "PROVIDER_VALIDATION_FAILED" && attempts[0]?.provider_calls === 1 && !audits[0];
    ownerRecheckPrepared = !!audits[0] && attempts[0]?.state === "UNKNOWN" && attempts[0]?.provider_calls === 1;
  }
  const [couponOptions] = checkoutCouponsEnabled() && !pending
    ? await sql`SELECT public.r6_checkout_coupon_options(${auth.member.id}, ${auth.digest}) AS coupons` : [];
  const status = snapshot ? snapshot.status : auth.member.status;
  const expiry = snapshot ? (snapshot.expire_date == null ? null : new Date(snapshot.expire_date)) : auth.member.expireDate;
  return { memberCode: auth.member.memberCode, status: status === "ACTIVE" && (!expiry || expiry.getTime() <= Date.now()) ? "EXPIRED" : status, expiresAt: expiry?.toISOString() ?? null,
    points: snapshot ? snapshot.points : auth.member.points, package: snapshot ? snapshot.package : paid[0]?.package_snapshot ?? null,
    purchases: paid.map(o => ({ ...publicOrder(o), ...(o.cancelled_at ? { cancelledAt: o.cancelled_at, refundSatang: o.refund_satang } : {}) })),
    readiness: paymentReadiness(process.env),
    pendingOrder: pending ? publicOrder(pending as PaymentOrder) : null, ownerRecheckAvailable, ownerRecheckPrepared,
    checkoutCoupons: couponOptions?.coupons ?? [] };
}
export async function getPaymentAccount() {
  try { return json(await paymentAccount()); }
  catch (cause) { return json({ error: "อ่านบัญชีชำระเงินจริงไม่ได้ กรุณาเข้าสู่ระบบหรือโหลดใหม่" }, cause instanceof Error && cause.message === "Unauthorized" ? 401 : 503); }
}

export async function prepareOwnerRecheck(request: Request, orderId: string) {
  if (!sameOrigin(request)) return json({ error: "ไม่อนุญาตคำขอข้ามเว็บไซต์" }, 403);
  if (!uuid.safeParse(orderId).success) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
  try {
    const auth = await identity();
    if (!auth || auth.member.role !== "OWNER") return json({ error: "OWNER เท่านั้น" }, 403);
    const parsed = z.object({ confirmed: z.literal(true), reason: z.enum(["PROMPTPAY_REGISTRATION_FIX", "THB_NUMERIC_CURRENCY_FIX"]) }).strict().safeParse(JSON.parse((await boundedBody(request, 1024)).toString("utf8")));
    if (!parsed.success) return json({ error: "ต้องยืนยันตรวจภาพเดิมอีกหนึ่งครั้ง" }, 400);
    const sql = sqlClient();
    if (parsed.data.reason === "THB_NUMERIC_CURRENCY_FIX") {
      await sql`SELECT id FROM prepare_owner_payment_currency_recheck(${orderId}::uuid, ${auth.member.id}, ${auth.digest})`;
    } else {
      await sql`SELECT id FROM prepare_owner_payment_recheck(${orderId}::uuid, ${auth.member.id}, ${auth.digest})`;
    }
    return json({ prepared: true, message: "เลือกรูปเดิมแล้วตรวจซ้ำได้หนึ่งครั้ง ไม่มีการเพิ่มสิทธิ์จากคำขอนี้" });
  } catch { return json({ error: "ไม่สามารถเปิดตรวจซ้ำได้ หรือใช้สิทธิ์ไปแล้ว" }, 409); }
}

async function verifyClaimedSlip(sql: ReturnType<typeof sqlClient>, order: PaymentOrder, attempt: { id: string }, lease: string, file: File, key: string) {
  const orderId = order.id;
  const upload = new FormData();
  upload.append("image", file, `slip.${file.type.split("/")[1]}`);
  upload.append("matchAccount", "true");
  upload.append("matchAmount", (order.amount_satang / 100).toFixed(2));
  upload.append("checkDuplicate", "true");
  upload.append("remark", order.id);
  // Duplicate flags alone cannot settle or reject a transfer: validate full
  // evidence and let DB global transRef uniqueness decide ownership.
  let result: unknown;
  try {
    const response = await fetch("https://api.easyslip.com/v2/verify/bank", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: upload, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000) });
    result = JSON.parse((await boundedBody(response, 65536, 12_000)).toString("utf8"));
    if (!response.ok) {
      // Even structured provider failures are fail-closed. Do not auto-resubmit.
      throw Error("PROVIDER_UNKNOWN");
    }
  } catch {
    await sql`UPDATE package_payment_attempts SET state = 'UNKNOWN', updated_at = now() WHERE id = ${attempt.id}::uuid AND lease_token = ${lease}::uuid AND state = 'PROCESSING'`;
    return json({ pending: true, error: "ยังยืนยันไม่ได้ ผู้ให้บริการอาจใช้โควตาแล้ว ห้ามโอนซ้ำ กรุณาโหลดสถานะหรือติดต่อเจ้าหน้าที่" }, 202);
  }
  let evidence;
  try { evidence = validateSlip(result, order); }
  catch (cause) {
    // Record the policy failure without the slip, provider payload or credentials.
    console.warn("[payment] slip validation rejected", { orderId, attemptId: attempt.id, reason: cause instanceof Error ? cause.message : "INVALID_PAYMENT_EVIDENCE" });
    await sql`UPDATE package_payment_attempts SET state = 'REJECTED', rejection_reason = 'PROVIDER_VALIDATION_FAILED', updated_at = now() WHERE id = ${attempt.id}::uuid AND lease_token = ${lease}::uuid AND state = 'PROCESSING'`;
    const reason = cause instanceof Error ? cause.message : "ไม่สามารถยืนยันข้อมูลสลิปได้";
    return json({ error: `ตรวจสลิปไม่ผ่าน: ${reason} หากโอนแล้ว อย่าโอนซ้ำ ให้แจ้งเลขคำสั่งซื้อกับเจ้าหน้าที่` }, 422);
  }
  const saved = await sql`UPDATE package_payment_attempts SET state = 'VERIFIED', evidence = ${JSON.stringify(evidence)}::jsonb, updated_at = now() WHERE id = ${attempt.id}::uuid AND lease_token = ${lease}::uuid AND state = 'PROCESSING' RETURNING id`;
  if (!saved[0]) return json({ pending: true, error: "รอการตรวจสอบสถานะ ห้ามโอนซ้ำ" }, 202);
  return null;
}

const ownerRecoveryEnabled = () => process.env.ENABLE_OWNER_ORDER_RECOVERY === "true";

export async function ownerRecoverableOrderIds(memberCode: string): Promise<string[]> {
  if (!ownerRecoveryEnabled()) return [];
  try {
    const auth = await identity();
    if (auth?.member.role !== "OWNER" || auth.member.status === "SUSPENDED") return [];
    const sql = sqlClient();
    const [installed] = await sql`SELECT to_regprocedure('public.claim_owner_pending_payment(uuid,integer,text,uuid,text,boolean)') IS NOT NULL AS ready`;
    if (!installed?.ready) return [];
    const rows = await sql`SELECT o.id FROM public.package_payment_orders o
      JOIN public.members m ON m.id=o.member_id JOIN public.package_payment_attempts a ON a.order_id=o.id
      WHERE m.member_code=${memberCode} AND m.status<>'SUSPENDED' AND o.status='PENDING'
        AND o.upload_deadline<=now() AND a.created_at<=o.upload_deadline AND public.owner_pending_payment_actor(${auth.digest})=${auth.member.id}
        AND ((a.state='UNKNOWN' AND a.provider_calls=1 AND a.updated_at<=now()-interval '2 minutes'
          AND NOT EXISTS (SELECT FROM public.package_payment_resolution_audit r WHERE r.order_id=o.id AND r.action='OWNER_RECHECK'))
        OR (a.state='VERIFIED' AND a.provider_calls=2 AND EXISTS (SELECT FROM public.package_payment_resolution_audit r
          WHERE r.order_id=o.id AND r.attempt_id=a.id AND r.actor_member_id=${auth.member.id}
          AND r.action='OWNER_RECHECK' AND r.reason_code='STAFF_PENDING_ORDER_RECOVERY')))`;
    return rows.map(row => String(row.id));
  } catch { return []; }
}

export async function bankConfirmableOrders(memberCode: string, orderIds: string[]): Promise<{ id: string; amount: number }[]> {
  const ids = orderIds.filter(id => uuid.safeParse(id).success);
  if (!ids.length) return [];
  try {
    const auth = await identity();
    if (!auth || !["ADMIN", "OWNER"].includes(auth.member.role)) return [];
    const sql = sqlClient();
    const [installed] = await sql`SELECT to_regprocedure('public.confirm_package_payment_from_bank(uuid,text,text)') IS NOT NULL AS ready`;
    if (!installed?.ready) return [];
    return await sql`SELECT o.id,o.amount_satang AS amount FROM public.package_payment_orders o
      JOIN public.members m ON m.id=o.member_id
      WHERE o.id=ANY(${ids}::uuid[]) AND m.member_code=${memberCode} AND m.status<>'SUSPENDED'
        AND o.status='PENDING' AND o.amount_satang>0
        AND public.bank_confirmation_staff(${auth.digest})` as { id: string; amount: number }[];
  } catch { return []; }
}

export async function confirmPaymentFromBank(request: Request, orderId: string) {
  if (!sameOrigin(request)) return json({ error: "ไม่อนุญาตคำขอข้ามเว็บไซต์" }, 403);
  if (!uuid.safeParse(orderId).success) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
  const auth = await identity();
  if (!auth || !["ADMIN", "OWNER"].includes(auth.member.role)) return json({ error: "เฉพาะ Admin และ Owner" }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return json({ error: "ข้อมูลไม่ถูกต้อง" }, 400);
  const input = z.object({ reference: z.string().trim().regex(/^[A-Za-z0-9._:/-]{1,100}$/) }).strict();
  const parsed = await boundedBody(request, 2048).then(body => input.safeParse(JSON.parse(body.toString("utf8")))).catch(() => null);
  if (!parsed?.success) return json({ error: "กรุณากรอกเลขอ้างอิงธนาคารให้ถูกต้อง" }, 400);
  try {
    const sql = sqlClient();
    const [row] = await sql`SELECT public.confirm_package_payment_from_bank(${orderId}::uuid,${auth.digest},${parsed.data.reference}) AS result`;
    if (row?.result === "PAID") return json({ status: "PAID" });
    if (row?.result === "FORBIDDEN") return json({ error: "เฉพาะ Admin และ Owner" }, 403);
    if (row?.result === "DUPLICATE") return json({ error: "เลขอ้างอิงนี้ถูกใช้แล้ว" }, 409);
    return json({ error: "ออเดอร์นี้ไม่สามารถยืนยันจากธนาคารได้ กรุณาโหลดสถานะใหม่" }, 409);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    console.warn("[payment] bank confirmation failed", { sqlState: typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : undefined });
    return json({ error: "ยืนยันยอดไม่ได้ กรุณาโหลดสถานะใหม่ก่อนลองอีกครั้ง" }, 503);
  }
}

export async function recoverOwnerPendingOrder(request: Request, orderId: string) {
  if (!sameOrigin(request)) return json({ error: "ไม่อนุญาตคำขอข้ามเว็บไซต์" }, 403);
  if (!uuid.safeParse(orderId).success) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
  try {
    const auth = await identity();
    if (auth?.member.role !== "OWNER" || auth.member.status === "SUSPENDED") return json({ error: "OWNER เท่านั้น" }, 403);
    if (!ownerRecoveryEnabled()) return json({ error: "ยังไม่เปิดใช้งานการกู้ออเดอร์" }, 503);
    const type = request.headers.get("content-type") ?? "";
    let file: File;
    try {
      if (!type.startsWith("multipart/form-data;")) throw Error();
      const form = await new Response(await boundedBody(request, MAX_SLIP_BYTES + 65536), { headers: { "Content-Type": type } }).formData();
      const value = form.get("file");
      if (form.getAll("file").length !== 1 || form.getAll("confirmed").length !== 1 || form.get("confirmed") !== "true"
        || [...form.keys()].some(k => k !== "file" && k !== "confirmed") || !(value instanceof File) || value.size <= 0 || value.size > MAX_SLIP_BYTES
        || !validImageSignature(value.type, new Uint8Array(await value.slice(0, 12).arrayBuffer()))) throw Error();
      file = value;
    } catch { return json({ error: "กรุณายืนยันและแนบไฟล์สลิปต้นฉบับ JPG, PNG, GIF หรือ WebP ไม่เกิน 4 MB" }, 400); }
    const sql = sqlClient();
    const [order] = await sql`SELECT o.* FROM public.package_payment_orders o JOIN public.members m ON m.id=o.member_id
      WHERE o.id=${orderId}::uuid AND m.status<>'SUSPENDED' AND public.owner_pending_payment_actor(${auth.digest})=${auth.member.id}` as PaymentOrder[];
    if (!order) return json({ error: "ไม่พบคำสั่งซื้อหรือไม่มีสิทธิ์" }, 404);
    if (order.status === "PAID") return json({ status: "PAID" });
    if (order.status !== "PENDING") return json({ error: "รายการนี้ไม่อยู่ในสถานะรอยืนยัน" }, 409);
    const hash = createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex");
    const key = process.env.EASYSLIP_PAYMENT_V2_API_KEY;
    const lease = randomUUID();
    const canVerify = paymentReadiness(process.env).transfersEnabled && !!key;
    const [attempt] = await sql`SELECT id,state,lease_token FROM public.claim_owner_pending_payment(${orderId}::uuid,
      ${order.member_id},${auth.digest},${lease}::uuid,${hash},${canVerify})`;
    if (!attempt) return json({ error: canVerify
      ? "กู้ไม่ได้: ไฟล์ไม่ตรงกับไฟล์เดิม หรือออเดอร์ไม่เข้าเงื่อนไข/ใช้สิทธิ์ตรวจซ้ำแล้ว กรุณาโหลดสถานะก่อน"
      : "ระบบตรวจสลิปยังไม่พร้อม และไม่พบผลตรวจเดิมที่กู้ได้" }, canVerify ? 409 : 503);
    if (attempt.state !== "VERIFIED") {
      if (!key || attempt.state !== "PROCESSING" || attempt.lease_token !== lease) return json({ error: "ยังยืนยันผลไม่ได้ กรุณาโหลดสถานะก่อน" }, 409);
      const failed = await verifyClaimedSlip(sql, order, { id: String(attempt.id) }, lease, file, key);
      if (failed) return failed;
    }
    const [settled] = await sql`SELECT status,rejection_reason FROM public.finalize_package_payment(${orderId}::uuid,
      ${order.member_id},${auth.digest},${attempt.id}::uuid)`;
    if (settled?.status === "PAID") return json({ status: "PAID" });
    return json({ error: settled?.rejection_reason === "DUPLICATE_TRANS_REF" ? "สลิปนี้ถูกใช้แล้ว ไม่ได้เพิ่มแพ็กเกจ" : "ยังบันทึกการชำระไม่สำเร็จ กรุณาโหลดสถานะและอย่าโอนซ้ำ" }, 409);
  } catch {
    return json({ error: "ยังยืนยันผลการกู้ไม่ได้ กรุณาโหลดสถานะและอย่าโอนซ้ำ" }, 503);
  }
}

export async function verifyOrder(request: Request, orderId: string) {
  if (!sameOrigin(request)) return json({ error: "ไม่อนุญาตคำขอข้ามเว็บไซต์" }, 403);
  if (!uuid.safeParse(orderId).success) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
  try {
    const auth = await identity();
    if (!auth) return json({ error: "กรุณาเข้าสู่ระบบ" }, 401);
    const sql = sqlClient();
    const orders = await sql`SELECT * FROM package_payment_orders WHERE id = ${orderId}::uuid AND member_id = ${auth.member.id}`;
    const order = orders[0] as PaymentOrder | undefined;
    if (!order) return json({ error: "ไม่พบคำสั่งซื้อ" }, 404);
    if (order.status === "PAID") return json({ order: publicOrder(order) });
    if (order.status === "REJECTED") return json({ order: publicOrder(order), error: "รายการถูกปิดแล้ว กรุณาติดต่อเจ้าหน้าที่ หากโอนแล้วอย่าโอนซ้ำ" }, 422);
    const type = request.headers.get("content-type") ?? "";
    if (!type.startsWith("multipart/form-data;")) return json({ error: "กรุณาแนบรูปสลิป" }, 400);
    let file: File, reconcile: boolean;
    try {
      const form = await new Response(await boundedBody(request, MAX_SLIP_BYTES + 65536), { headers: { "Content-Type": type } }).formData();
      const value = form.get("file");
      if ([...form.keys()].some(k => !["file", "reconcile"].includes(k)) || form.getAll("file").length !== 1 || form.getAll("reconcile").length > 1 || !(value instanceof File) || value.size <= 0 || value.size > MAX_SLIP_BYTES || !validImageSignature(value.type, new Uint8Array(await value.slice(0, 12).arrayBuffer()))) throw Error("ใช้ไฟล์ JPG, PNG, GIF หรือ WebP ที่ถูกต้อง ไม่เกิน 4 MB");
      file = value;
      reconcile = form.get("reconcile") === "true";
    } catch (cause) { return json({ error: cause instanceof Error ? cause.message : "ไฟล์ไม่ถูกต้อง" }, 400); }
    const key = process.env.EASYSLIP_PAYMENT_V2_API_KEY;
    const hash = createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex");
    const readiness = paymentReadiness(process.env);
    if (!readiness.transfersEnabled || !key) {
      const cached = await sql`SELECT state FROM package_payment_attempts WHERE order_id = ${orderId}::uuid AND image_sha256 = ${hash}`;
      if (cached[0]?.state !== "VERIFIED") return json({ error: readiness.blocker ?? "ระบบตรวจสลิปยังไม่พร้อม", readiness }, 503);
    }
    const lease = randomUUID();
    const attempts = await sql`SELECT * FROM claim_package_payment_attempt(${orderId}::uuid, ${auth.member.id}, ${auth.digest}, ${lease}::uuid, ${hash}, ${reconcile})`;
    const attempt = attempts[0];
    if (!attempt) return json({ error: "เริ่มตรวจไม่ได้" }, 409);
    if (attempt.state === "REJECTED") return json({ error: "สลิปนี้เคยตรวจไม่ผ่านแล้ว ระบบจะไม่ตรวจรูปเดิมซ้ำ หากโอนแล้ว กรุณาแจ้งเลขคำสั่งซื้อกับเจ้าหน้าที่และอย่าโอนซ้ำ" }, 422);
    if (attempt.state !== "VERIFIED" && attempt.lease_token !== lease) return json({ pending: true, error: "ยังรอผลตรวจ ห้ามโอนซ้ำ โหลดสถานะ หรือใช้รูปเดิมตรวจซ้ำหลัง 2 นาทีโดยยอมรับค่าโควตา" }, 202);
    if (attempt.state !== "VERIFIED") {
      if (!key) return json({ pending: true, error: "ระบบตรวจสลิปยังไม่พร้อม ไม่ได้เรียกผู้ให้บริการ" }, 503);
      const failed = await verifyClaimedSlip(sql, order, { id: String(attempt.id) }, lease, file, key);
      if (failed) return failed;
    }
    // Evidence persisted first: DB/network failure can retry finalization without quota.
    const completed = await sql`SELECT * FROM finalize_package_payment(${orderId}::uuid, ${auth.member.id}, ${auth.digest}, ${attempt.id}::uuid)`;
    const settled = completed[0] as PaymentOrder;
    if (settled.status === "REJECTED") return json({ order: publicOrder(settled), error: settled.rejection_reason === "DUPLICATE_TRANS_REF" ? "สลิปนี้ถูกใช้แล้ว รายการถูกปิดโดยไม่เพิ่มสิทธิ์" : "บัญชีถูกระงับ รายการถูกปิดโดยไม่เพิ่มสิทธิ์ กรุณาติดต่อเจ้าหน้าที่เรื่องยอดโอน" }, 422);
    return json({ order: publicOrder(settled) });
  } catch (cause) {
    const message = (cause as { message?: unknown } | null)?.message;
    if (message === "Upload deadline elapsed") {
      return json({ error: "หมดเวลาส่งสลิปใหม่แล้ว หากโอนแล้ว กรุณาแจ้งเลขคำสั่งซื้อกับเจ้าหน้าที่และอย่าโอนซ้ำ" }, 409);
    }
    if (message === "Verification pending") {
      return json({ pending: true, error: "มีสลิปของคำสั่งซื้อนี้รอตรวจอยู่ กรุณาโหลดสถานะ และอย่าส่งสลิปใหม่หรือโอนซ้ำ" }, 409);
    }
    return json({ pending: true, error: "ยังยืนยันการชำระเงินไม่ได้ กรุณาโหลดสถานะอีกครั้ง หากยังไม่สำเร็จ ให้แจ้งเลขคำสั่งซื้อกับเจ้าหน้าที่และอย่าโอนซ้ำ" }, 409);
  }
}
