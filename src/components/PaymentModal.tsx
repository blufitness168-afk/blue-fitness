"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { X, Loader2, CheckCircle2, Upload } from "lucide-react";
import type { PackageCatalogItem } from "@/lib/package-catalog";
import { useLanguage } from "@/context/LanguageContext";
import { RECEIVER_BLOCKER } from "@/lib/payment-policy";

type PaymentPackage = Omit<PackageCatalogItem, "version"> & { version?: number };
type Order = {
  id: string; package: PaymentPackage; receiver: { promptpay: string; bankCode: string; bankAccount: string; name: string };
  amountSatang: number; subtotalSatang: number; discountSatang: number; expiresAt: string; uploadDeadline: string;
  readiness: { transfersEnabled: boolean; blocker: string | null }; rejectionReason: string | null;
  status: "PENDING" | "PAID" | "REJECTED"; qrPayload: string | null; membershipExpiresAt: string | null; pointsEarned: number;
  checkoutCoupon?: { title: string; kind: "DISCOUNT" | "POINTS"; points: number } | null;
  referralCode?: string;
};
type CheckoutCoupon = { id: number; title: string; code: string; unit: "PERCENT" | "SATANG" | "POINTS"; value: number; cap: number | null };
const money = (amount: number) => (amount / 100).toLocaleString("th-TH", { minimumFractionDigits: 2 });
const passNames: Record<number, string> = { 1: "1 Day Pass", 30: "1 Month Pass", 90: "3 Months Pass", 180: "6 Months Pass", 365: "1 Year Pass" };
function couponLabel(coupon: CheckoutCoupon, isEn: boolean) {
  const points = isEn ? "points" : "แต้ม";
  const max = isEn ? "up to" : "สูงสุด";
  const value = coupon.unit === "PERCENT" ? `${coupon.value}%` : coupon.unit === "POINTS" ? `+${coupon.value} ${points}` : `฿${money(coupon.value)}`;
  const cap = coupon.cap === null ? "" : ` ${max} ${coupon.unit === "POINTS" ? `${coupon.cap} ${points}` : `฿${money(coupon.cap)}`}`;
  return `${coupon.title} (${coupon.code}) · ${value}${cap}`;
}
// The payment API keeps its original Thai messages for other consumers.
const feedbackEn = new Map<string, string>([
  ["พบคำสั่งซื้อเดิม จึงแสดงรายการเดิมเพื่อป้องกันโอนซ้ำ กรุณาตรวจชื่อแพ็กเกจและยอดก่อนโอน", "A pending order was found. Check the package and amount before transferring. Do not transfer twice."],
  ["กรุณาเข้าสู่ระบบ", "Please sign in to continue."],
  ["กรุณาเข้าสู่ระบบสมาชิก", "Please sign in to continue."],
  ["อ่านบัญชีชำระเงินจริงไม่ได้ กรุณาเข้าสู่ระบบหรือโหลดใหม่", "Could not load your payment account. Sign in or refresh and try again."],
  ["โหลดรายการค้างไม่ได้", "Could not load pending orders."],
  ["ยกเลิกรายการแล้ว สามารถสร้างคำสั่งซื้อใหม่หรือปิดเพื่อเลือกแพ็กเกจอื่นได้", "Order cancelled. Create a new order or close this window to choose a different package."],
  ["ไม่มีคำสั่งซื้อค้าง สามารถสร้างรายการใหม่ได้", "No pending order. You can create a new order."],
  ["ตรวจสลิปแล้วแต่ยังบันทึกไม่สำเร็จ ส่งรูปเดิมอีกครั้งเพื่อบันทึก โดยไม่เรียก EasySlip ซ้ำ", "The slip was verified, but the result was not saved. Submit the same image to save it without another EasySlip check."],
  ["กำลังตรวจหรือยังไม่ทราบผล ห้ามโอนซ้ำ ตรวจซ้ำได้ด้วยรูปเดิมหลัง 2 นาที สูงสุด 1 ครั้งเพิ่มเติม", "Verification is pending or unconfirmed. Do not transfer again. You may recheck the same slip once after 2 minutes."],
  ["กรุณาเลือกรูปสลิป", "Please choose a transfer slip image."],
  ["กรุณาเลือกไฟล์สลิปเดิมก่อนเปิดตรวจซ้ำ", "Choose the original slip image before rechecking."],
  ["ใช้ไฟล์ JPG, PNG, GIF หรือ WebP ที่ถูกต้อง ไม่เกิน 4 MB", "Use a valid JPG, PNG, GIF, or WebP file up to 4 MB."],
  ["ข้อมูลใหญ่เกินกำหนด", "The upload exceeds the size limit."],
  ["ใช้โค้ดส่วนลดนี้ไม่ได้ กรุณาตรวจรหัส วันหมดอายุ ยอดซื้อ และแพ็กเกจที่ร่วมรายการ", "This discount code cannot be applied. Check the code, expiry date, minimum purchase, and eligible packages."],
  ["คูปองนี้หมดอายุ ถูกจองไว้ หรือใช้ไม่ได้แล้ว", "This coupon has expired, is reserved, or is no longer available."],
  ["บัญชีนี้ใช้โค้ดนี้ไปแล้ว หรือมีคำสั่งซื้อเดิมที่จองโค้ดอยู่", "This code was already used or is reserved by an existing order."],
  ["โควตาการใช้โค้ดนี้เต็มแล้ว", "This code has reached its usage limit."],
  ["แพ็กเกจมีการเปลี่ยนราคา/สิทธิ์แล้ว กรุณาปิดหน้าต่างและโหลดแพ็กเกจใหม่ก่อนยืนยัน", "The package price or benefits have changed. Close this window and reload the package before confirming."],
  ["ยกเลิกไม่ได้ รายการมีการตรวจสอบหรือสิ้นสุดแล้ว", "This order cannot be cancelled because it has been checked or closed."],
  ["สลิปนี้ถูกใช้แล้ว รายการถูกปิดโดยไม่เพิ่มสิทธิ์", "This slip was already used. The order was closed without activating your membership."],
  ["ยังรอการยืนยัน ห้ามโอนซ้ำ", "Payment is still awaiting confirmation. Do not transfer again."],
]);

function localizedFeedback(message: string, isEn: boolean) {
  if (!isEn) return message;
  const translated = feedbackEn.get(message);
  if (translated) return translated;
  if (message.startsWith("ตรวจสลิปไม่ผ่าน:")) {
    const reason = message.includes("ยอดโอนไม่ตรง") || message.includes("ยอดตรวจสอบไม่ตรง")
      ? "The slip amount does not match the order. " : message.includes("เวลาการโอนอยู่นอกช่วงคำสั่งซื้อ")
        ? "The transfer was made outside the order’s payment window. " : "";
    return `${reason}We could not verify the slip. If you have already transferred, give staff your order number and do not transfer again.`;
  }
  return "We could not complete the request. Refresh the order status or contact staff. If you have already transferred, do not transfer again.";
}

export default function PaymentModal({ pkg, isOpen, onClose }: { pkg: PaymentPackage | null; isOpen: boolean; onClose: () => void }) {
  if (!isOpen || !pkg) return null;
  return <PaymentForm key={pkg.id} pkg={pkg} onClose={onClose} />;
}
function PaymentForm({ pkg, onClose }: { pkg: PaymentPackage; onClose: () => void }) {
  const router = useRouter();
  const { lang } = useLanguage();
  const isEn = lang === "en";
  const tr = (th: string, en: string) => isEn ? en : th;
  const date = (value: string) => new Date(value).toLocaleString(tr("th-TH", "en-GB"), { timeZone: "Asia/Bangkok" });
  const [order, setOrder] = useState<Order | null>(null);
  const [promoCode, setPromoCode] = useState("");
  const [checkoutCoupons, setCheckoutCoupons] = useState<CheckoutCoupon[]>([]);
  const [couponId, setCouponId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [ownerRecheckAvailable, setOwnerRecheckAvailable] = useState(false);
  const [ownerRecheckPrepared, setOwnerRecheckPrepared] = useState(false);
  const [readiness, setReadiness] = useState<{ transfersEnabled: boolean; blocker: string | null } | null>(null);
  const [now, setNow] = useState(0);
  const lock = useRef(false);
  const requestKey = useRef<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error || notice) feedback.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error, notice]);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = dialog.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const controls = () => Array.from(panel?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []).filter(element => element.getClientRects().length > 0);
    const focusFirst = () => (controls()[0] ?? panel)?.focus();
    focusFirst();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!lock.current) close.current();
      } else if (event.key === "Tab") {
        const items = controls();
        const first = items[0], last = items.at(-1);
        if (!first) { event.preventDefault(); panel?.focus(); }
        else if (!panel?.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault(); (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    const focusin = (event: FocusEvent) => { if (panel && event.target instanceof Node && !panel.contains(event.target)) focusFirst(); };
    document.addEventListener("keydown", keydown);
    document.addEventListener("focusin", focusin);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("focusin", focusin);
      document.body.style.overflow = overflow;
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  const expired = !!order && now >= Date.parse(order.expiresAt);
  const uploadExpired = !!order && now >= Date.parse(order.uploadDeadline);
  const resolvedReadiness = order?.readiness ?? readiness;
  const transfersEnabled = resolvedReadiness?.transfersEnabled === true;

  useEffect(() => {
    let active = true;
    void fetch("/api/member/payment-account", { cache: "no-store" }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw Error(body.error ?? "กรุณาเข้าสู่ระบบ");
      if (active && body.readiness) setReadiness(body.readiness);
      if (active) setCheckoutCoupons(body.checkoutCoupons ?? []);
      if (active) {
        setOwnerRecheckAvailable(body.ownerRecheckAvailable === true);
        setOwnerRecheckPrepared(body.ownerRecheckPrepared === true);
      }
      if (active && body.pendingOrder) {
        setOrder(body.pendingOrder);
        setNotice("พบคำสั่งซื้อเดิม จึงแสดงรายการเดิมเพื่อป้องกันโอนซ้ำ กรุณาตรวจชื่อแพ็กเกจและยอดก่อนโอน");
      }
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "โหลดรายการค้างไม่ได้"); })
      .finally(() => { if (active) { setNow(Date.now()); setLoaded(true); } });
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setNotice("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "ระบบยังไม่ยืนยัน กรุณาโหลดสถานะ อย่าโอนซ้ำ"); }
    finally { lock.current = false; setBusy(false); }
  }
  function acceptOrder(next: Order) {
    setOrder(next);
    if (next.status === "PAID") {
      window.dispatchEvent(new Event("blu-real-payment-updated"));
      router.refresh();
    }
  }
  async function create() {
    requestKey.current ??= crypto.randomUUID();
    const response = await fetch("/api/payments/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ packageId: pkg.id, catalogVersion: pkg.catalogVersion ?? pkg.version, promoCode, checkoutCouponId: couponId ? Number(couponId) : undefined, requestKey: requestKey.current }) });
    const body = await response.json();
    if (body.readiness) setReadiness(body.readiness);
    if (!response.ok) throw Error(body.error ?? "สร้างคำสั่งซื้อไม่ได้");
    acceptOrder(body.order);
  }
  function resetOrder() {
    setOrder(null); setFile(null); setPromoCode(""); setCouponId(""); requestKey.current = null;
    setOwnerRecheckAvailable(false); setOwnerRecheckPrepared(false);
    setNotice("ยกเลิกรายการแล้ว สามารถสร้างคำสั่งซื้อใหม่หรือปิดเพื่อเลือกแพ็กเกจอื่นได้");
  }
  async function cancel() {
    if (!order || !window.confirm(tr("ยืนยันว่าคุณยังไม่ได้โอนเงิน และต้องการยกเลิกคำสั่งซื้อนี้เพื่อเริ่มใหม่? หากโอนแล้ว ห้ามยกเลิกหรือโอนซ้ำ ให้แนบสลิปหรือติดต่อเจ้าหน้าที่", "Confirm that you have not transferred and want to cancel this order? If you already transferred, do not cancel or transfer again. Submit your slip or contact staff."))) return;
    const response = await fetch(`/api/payments/orders/${order.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmedNotTransferred: true }) });
    const body = await response.json();
    if (!response.ok) throw Error(body.error ?? "ยกเลิกไม่ได้ กรุณาโหลดสถานะล่าสุดก่อนเริ่มใหม่");
    resetOrder();
    setCheckoutCoupons([]);
    const account = await fetch("/api/member/payment-account", { cache: "no-store" });
    if (account.ok) setCheckoutCoupons((await account.json()).checkoutCoupons ?? []);
  }
  async function refresh() {
    const response = await fetch(order ? `/api/payments/orders/${order.id}` : "/api/member/payment-account", { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw Error(body.error ?? "อ่านสถานะไม่ได้");
    const next = body.order ?? body.pendingOrder;
    if (body.checkoutCoupons) {
      setCheckoutCoupons(body.checkoutCoupons);
      if (couponId && !body.checkoutCoupons.some((coupon: CheckoutCoupon) => String(coupon.id) === couponId)) {
        setCouponId(""); requestKey.current = null;
      }
    }
    setOwnerRecheckAvailable(body.ownerRecheckAvailable === true);
    setOwnerRecheckPrepared(body.ownerRecheckPrepared === true);
    if (next?.status === "REJECTED" && next.rejectionReason === "CUSTOMER_CANCELLED") resetOrder();
        else if (next) acceptOrder(next);
    else setNotice("ไม่มีคำสั่งซื้อค้าง สามารถสร้างรายการใหม่ได้");
    if (body.verification?.state === "VERIFIED" && next?.status !== "PAID") setNotice("ตรวจสลิปแล้วแต่ยังบันทึกไม่สำเร็จ ส่งรูปเดิมอีกครั้งเพื่อบันทึก โดยไม่เรียก EasySlip ซ้ำ");
    if (["PROCESSING", "UNKNOWN"].includes(body.verification?.state)) setNotice("กำลังตรวจหรือยังไม่ทราบผล ห้ามโอนซ้ำ ตรวจซ้ำได้ด้วยรูปเดิมหลัง 2 นาที สูงสุด 1 ครั้งเพิ่มเติม");
  }
  async function prepareRecheck() {
    if (!order || !file) throw Error("กรุณาเลือกไฟล์สลิปเดิมก่อนเปิดตรวจซ้ำ");
    if (!window.confirm(tr("ตรวจสลิปเดิมอีก 1 ครั้งหลังแก้บั๊กสกุลเงินบาท อาจใช้โควตา EasySlip เพิ่ม ห้ามโอนเงินซ้ำ ยืนยันหรือไม่?", "Recheck the same slip once after the THB currency fix? This may use additional EasySlip quota. Do not transfer again."))) return;
    const response = await fetch(`/api/admin/payments/${order.id}/recheck`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: true, reason: "THB_NUMERIC_CURRENCY_FIX" }) });
    const body = await response.json();
    if (!response.ok) throw Error(body.error);
    setOwnerRecheckAvailable(false);
    setOwnerRecheckPrepared(true);
    await verify(true, true);
  }
  async function verify(reconcile = false, alreadyConfirmed = false) {
    if (!order || !file) throw Error("กรุณาเลือกรูปสลิป");
    if (reconcile && !alreadyConfirmed && !window.confirm(tr("ตรวจซ้ำหลัง 2 นาทีด้วยรูปเดิม อาจใช้โควตา EasySlip เพิ่มอีก 1 ครั้ง ยืนยันหรือไม่? ห้ามโอนเงินซ้ำ", "Recheck the same slip after 2 minutes? This may use one more EasySlip check. Do not transfer again."))) return;
    const form = new FormData(); form.append("file", file); form.append("reconcile", String(reconcile));
    const response = await fetch(`/api/payments/orders/${order.id}/verify`, { method: "POST", body: form });
    const body = await response.json();
    if (body.order) acceptOrder(body.order);
    if (body.order?.status === "PAID") return;
    else if (body.pending) setNotice(body.error ?? "ยังรอการยืนยัน ห้ามโอนซ้ำ");
    else if (!response.ok) throw Error(body.error ?? "สลิปไม่ผ่าน");
    else throw Error("ระบบยังไม่ยืนยันการชำระ");
  }
  const selectedPackage = order?.package ?? pkg;
  const packageName = isEn ? (passNames[selectedPackage.durationDays] ?? `${selectedPackage.durationDays} Days Pass`) : selectedPackage.name;
  const button = "rounded-xl bg-blu-dark px-4 py-3 font-bold text-white disabled:opacity-40";
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-blu-dark/80 p-4" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="payment-title" lang={lang}>
    <div className="max-h-[92vh] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl bg-white p-6 text-blu-dark">
      <header className="flex items-center justify-between"><h2 id="payment-title" className="text-lg font-black">{tr("ชำระแพ็กเกจ", "Pay for your membership")}</h2><button aria-label={tr("ปิด", "Close")} onClick={onClose} disabled={busy}><X /></button></header>
      <p className="text-sm">{packageName}</p>
      <p className="text-xs text-blu-steel">{selectedPackage.timeSlot} • {selectedPackage.durationDays} {tr("วัน", selectedPackage.durationDays === 1 ? "day" : "days")}</p>
      <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">{tr("บัญชีผู้รับทดสอบชั่วคราวที่ได้รับอนุญาต กรุณาตรวจชื่อผู้รับก่อนโอน • รูปสลิปจะส่งให้ EasySlip และอาจใช้โควตาบริการ • ตรวจผู้รับด้วย EasySlip v2 และบัญชีที่ลงทะเบียน เลขปิดบังหรือชื่ออย่างเดียวไม่ใช้อนุมัติ", "This is an authorized temporary test account. Check the recipient before transferring. Your slip is sent to EasySlip for verification and may use service quota. The recipient is checked against the registered account; a masked number or name alone is not enough.")}</p>
      {resolvedReadiness && !resolvedReadiness.transfersEnabled && <p role="alert" className="rounded-xl bg-rose-100 p-3 text-sm font-bold">{tr(`${resolvedReadiness.blocker ?? RECEIVER_BLOCKER} ห้ามโอนเงินจริง หากเคยโอนแล้วให้ติดต่อเจ้าของ`, "Transfers are currently unavailable. Do not transfer. If you have already transferred, contact the owner.")}</p>}
      <div ref={feedback} className="scroll-mt-4">
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{localizedFeedback(error, isEn)}</p>}
        {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm">{localizedFeedback(notice, isEn)}</p>}
      </div>
      {!loaded && <p>{tr("กำลังโหลดรายการค้าง...", "Checking for a pending order…")}</p>}
      {order?.status === "PAID" ? <section className="space-y-3 text-center"><CheckCircle2 className="mx-auto text-emerald-600" size={48} /><h3 className="font-bold">{tr("ชำระสำเร็จและบันทึกสมาชิกจริงแล้ว", "Payment successful. Your membership has been updated.")}</h3><p>{tr("หมดอายุ", "Expires")} {order.membershipExpiresAt ? date(order.membershipExpiresAt) : "—"}</p><p>{tr(`ได้รับ ${order.pointsEarned} แต้ม`, `You earned ${order.pointsEarned} points`)}</p><Link href="/member" className={button} onClick={onClose}>{tr("ดูบัญชีสมาชิก", "View member account")}</Link></section> : order?.status === "REJECTED" ? <section role="alert" className="rounded-xl bg-rose-50 p-3 text-sm">{tr(`รายการถูกปิดโดยไม่เพิ่มสิทธิ์ (${order.rejectionReason}) หากโอนแล้วติดต่อเจ้าของเรื่องยอดโอน ห้ามโอนซ้ำ`, "This order was closed without activating your membership. If you already transferred, contact the owner and do not transfer again.")}</section> : <>
        {!order && <>
          <label className="block text-sm">{tr("โค้ดส่วนลด / โค้ดแนะนำ (ถ้ามี)", "Discount or referral code (optional)")}<input value={promoCode} maxLength={40} autoCapitalize="characters" autoCorrect="off" spellCheck={false} aria-describedby="payment-promo-help" disabled={busy || !!couponId} onChange={e => { setPromoCode(e.target.value); requestKey.current = null; }} className="mt-1 w-full rounded-xl border p-3" /></label>
          <p id="payment-promo-help" className="text-xs">{tr("กรอกรหัสที่ได้รับ แล้วกด “สร้างคำสั่งซื้อ / แสดงยอดจริง” เพื่อดูยอดหลังหักส่วนลด", "Enter your code and select “Create order / Show amount due” to see the discounted total.")}</p>
          {checkoutCoupons.length > 0 && <label className="block text-sm">{tr("คูปองจากกระเป๋าที่เปิดใช้แล้ว", "Activated wallet coupon")}
            <select value={couponId} disabled={busy || !!promoCode.trim()} onChange={e => { setCouponId(e.target.value); requestKey.current = null; }} className="mt-1 w-full rounded-xl border p-3">
              <option value="">{tr("ไม่ใช้คูปอง", "No coupon")}</option>
              {checkoutCoupons.map(coupon => <option key={coupon.id} value={coupon.id}>{couponLabel(coupon, isEn)}</option>)}
            </select>
          </label>}
          <p className="text-xs">{tr("ใช้โค้ดส่วนลดหรือคูปองได้อย่างใดอย่างหนึ่ง", "Use either a discount code or a coupon")} · <Link href="/member/benefits#claim-coupon" className="font-bold underline">{tr("มีรหัสคูปอง? รับและเปิดใช้ในกระเป๋า", "Have a coupon code? Claim and activate it in your wallet")}</Link></p>
          <button className={`${button} w-full`} disabled={busy || !loaded || !transfersEnabled} onClick={() => void run(create)}>{tr("สร้างคำสั่งซื้อ / แสดงยอดจริง", "Create order / Show amount due")}</button>
        </>}
        {order && <>
          <p className="text-sm">{tr("ราคา", "Price")} ฿{money(order.subtotalSatang)} • {tr("ลด", "Discount")} ฿{money(order.discountSatang)}</p><p className="text-2xl font-black">{tr("ยอดโอน", "Amount to transfer")} ฿{money(order.amountSatang)}</p>
          {order.referralCode && <p className="text-sm">{tr(`ใช้โค้ดแนะนำ ${order.referralCode} แล้ว (ราคาไม่เปลี่ยน)`, `Referral code ${order.referralCode} applied (price unchanged)`)}</p>}
          {order.checkoutCoupon && <p className="text-sm">{tr("คูปอง:", "Coupon:")} {order.checkoutCoupon.title}{order.checkoutCoupon.kind === "POINTS" ? tr(` (+${order.checkoutCoupon.points} แต้มเมื่อชำระสำเร็จ)`, ` (+${order.checkoutCoupon.points} points after payment)`) : ""}</p>}
          <p className="text-sm">{tr(`ยืนยันชำระสำเร็จจะได้รับ ${order.pointsEarned} แต้ม`, `Earn ${order.pointsEarned} points after payment`)}{(order.package.bonusPoints ?? 0) > 0 ? tr(` (รวมโบนัสแพ็กเกจ ${order.package.bonusPoints} แต้ม)`, ` (includes ${order.package.bonusPoints} package bonus points)`) : ""}</p>
          {transfersEnabled && <p className="text-sm">{order.receiver.name}<br />PromptPay {order.receiver.promptpay}<br />{tr("บัญชี", "Account")} {order.receiver.bankAccount} • {tr("ธนาคาร", "Bank")} {{ "002": tr("กรุงเทพ", "Bangkok Bank"), "004": tr("กสิกรไทย", "Kasikornbank") }[order.receiver.bankCode] ?? order.receiver.bankCode}</p>}
          <p className="text-xs">{tr("คำสั่งซื้อ", "Order")} {order.id}<br />{tr("โอนภายใน", "Transfer by")} {date(order.expiresAt)} {tr("(15 นาที)", "(15 minutes)")}<br />{tr("อัปโหลดสลิปได้ถึง", "Upload your slip by")} {date(order.uploadDeadline)} {tr("(เพิ่ม 30 นาที เฉพาะโอนทันเวลา)", "(30 extra minutes for transfers made on time only)")}</p>
          {transfersEnabled && !expired && !uploadExpired && order.qrPayload && <div className="flex justify-center rounded-xl border bg-white p-4"><QRCodeSVG value={order.qrPayload} size={200} /></div>}
          {uploadExpired ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-700">{tr(`หมดเวลาส่งสลิปใหม่แล้ว (${date(order.uploadDeadline)}) หากโอนแล้ว ห้ามโอนซ้ำ ให้โหลดสถานะหรือแจ้งเลขคำสั่งซื้อกับเจ้าหน้าที่`, `The slip upload deadline has passed (${date(order.uploadDeadline)}). If you already transferred, refresh the status or give staff your order number. Do not transfer again.`)}</p>
            : expired ? <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900">{tr(`หมดเวลาโอนแล้ว (${date(order.expiresAt)}) ห้ามโอนเข้ารายการนี้ หากโอนทันเวลาแล้ว ยังส่งสลิปได้ถึง ${date(order.uploadDeadline)}`, `The transfer deadline has passed (${date(order.expiresAt)}). Do not transfer for this order. If you transferred on time, upload your slip by ${date(order.uploadDeadline)}.`)}</p>
            : transfersEnabled && !order.qrPayload ? <p role="alert" className="font-bold text-rose-700">{tr("ยังแสดง QR ชำระเงินไม่ได้ กรุณาโหลดสถานะก่อนโอน", "The payment QR code is unavailable. Refresh the order status before transferring.")}</p> : null}
          <section aria-label={tr("แนบและส่งสลิป", "Select and submit a transfer slip")} className="space-y-3 rounded-2xl border border-blu-sky bg-blu-ice/50 p-4">
            <h3 className="font-bold">{tr("แจ้งชำระเงินด้วยสลิป", "Verify payment with a transfer slip")}</h3>
            <label className={`flex min-h-24 cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed p-4 focus-within:ring-2 focus-within:ring-blu-slate focus-within:ring-offset-2 ${busy ? "cursor-not-allowed opacity-50" : "border-blu-slate bg-white hover:bg-blu-sky/20"}`}>
              <input className="sr-only" type="file" aria-label={tr("1. เลือกรูปสลิป", "1. Choose a transfer slip")} aria-describedby="payment-slip-help" accept="image/jpeg,image/png,image/gif,image/webp" disabled={busy} onChange={e => setFile(e.target.files?.[0] ?? null)} />
              <Upload className="h-7 w-7 shrink-0 text-blu-slate" aria-hidden="true" />
              <span className="min-w-0"><span className="block font-bold text-blu-dark">1. {file ? tr("เปลี่ยนรูปสลิป", "Change slip image") : tr("เลือกรูปสลิป", "Choose a transfer slip")}</span><span className="mt-1 block text-xs text-blu-steel">{tr("แตะเพื่อเลือกรูปจากเครื่อง · JPG, PNG, GIF, WebP ไม่เกิน 4 MB", "Choose an image from your device · JPG, PNG, GIF, or WebP, up to 4 MB")}</span></span>
            </label>
            <p aria-live="polite" className={`break-all text-sm ${file ? "font-semibold text-emerald-700" : "text-blu-steel"}`}>{file ? tr(`เลือกแล้ว: ${file.name}`, `Selected: ${file.name}`) : tr("ยังไม่ได้เลือกรูปสลิป", "No slip selected")}</p>
            <button className={`${button} flex min-h-14 w-full items-center justify-center gap-2 shadow-sm disabled:cursor-not-allowed`} disabled={busy || !file} onClick={() => void run(() => verify())}>
              {busy ? <><Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />{tr("กำลังดำเนินการ กรุณารอ…", "Processing. Please wait…")}</> : uploadExpired || !transfersEnabled ? tr("2. กู้ผลตรวจที่บันทึกไว้เท่านั้น", "2. Recover a saved verification result only") : tr("2. ส่งสลิปและตรวจสอบการชำระเงิน", "2. Submit slip and verify payment")}
            </button>
            <p id="payment-slip-help" className="text-xs text-blu-steel">{uploadExpired || !transfersEnabled ? tr("หากเคยส่งสลิปแล้ว ให้เลือกรูปเดิมเพื่อกู้ผลตรวจ ไม่สามารถส่งสลิปใหม่ได้", "If you already submitted a slip, choose the same image to recover its result. New slips cannot be submitted.") : tr("เลือกรูปอย่างเดียวยังไม่ส่งตรวจ ต้องกดปุ่มขั้นที่ 2 แล้วรอผล ไม่ต้องโอนเงินซ้ำ", "Choosing a file does not submit it. Select the button in step 2, then wait for the result. Do not transfer again.")}</p>
          </section>
          {ownerRecheckAvailable && <button className="block text-sm font-bold underline" disabled={busy || !file} onClick={() => void run(prepareRecheck)}>{tr("OWNER: ตรวจสลิปเดิมอีกครั้งหลังแก้สกุลเงิน (1 ครั้ง)", "OWNER: Recheck the same slip after the currency fix (once)")}</button>}
          <button className="text-xs underline disabled:opacity-40" disabled={busy || !file || (uploadExpired && !ownerRecheckPrepared) || !transfersEnabled} onClick={() => void run(() => verify(true))}>{tr("ยังไม่ทราบผล: ยืนยันตรวจรูปเดิมซ้ำ (อาจใช้โควตาเพิ่ม)", "Payment still unconfirmed? Recheck the same slip (may use additional quota)")}</button>
          <button className="block w-full rounded-xl border border-rose-200 px-4 py-3 text-sm font-bold text-rose-700 disabled:opacity-40" disabled={busy} onClick={() => void run(cancel)}>{tr("ยกเลิกคำสั่งซื้อ / เริ่มใหม่ (ยังไม่ได้โอนเงิน)", "Cancel order / Start over (only if you have not transferred)")}</button>
          <p className="text-xs text-blu-steel">{tr("ปุ่มปิดด้านบนเก็บรายการไว้ทำต่อ การยกเลิกใช้ได้เฉพาะยังไม่โอนและยังไม่เคยส่งสลิป", "Closing this window keeps the order. Cancel only if you have not transferred or submitted a slip.")}</p>
        </>}
        <button className="block text-sm underline disabled:opacity-40" disabled={busy} onClick={() => void run(refresh)}>{tr("โหลดคำสั่งซื้อ / สถานะล่าสุด", "Refresh order status")}</button>
        <Link className="block text-sm underline" href="/member/login">{tr("เข้าสู่ระบบสมาชิก", "Member login")}</Link>
      </>}
      {busy && <p role="status" className="flex gap-2 text-sm"><Loader2 className="animate-spin" />{tr("กำลังดำเนินการ กรุณารอ อย่ากดซ้ำ", "Processing. Please wait and do not submit again.")}</p>}
    </div>
  </div>;
}
