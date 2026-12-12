"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { X, Loader2, CheckCircle2, Upload } from "lucide-react";
import type { PackageCatalogItem } from "@/lib/package-catalog";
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
function couponLabel(coupon: CheckoutCoupon) {
  const value = coupon.unit === "PERCENT" ? `${coupon.value}%` : coupon.unit === "POINTS" ? `+${coupon.value} แต้ม` : `฿${money(coupon.value)}`;
  const cap = coupon.cap === null ? "" : coupon.unit === "POINTS" ? ` สูงสุด ${coupon.cap} แต้ม` : ` สูงสุด ฿${money(coupon.cap)}`;
  return `${coupon.title} (${coupon.code}) · ${value}${cap}`;
}
const date = (value: string) => new Date(value).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" });
export default function PaymentModal({ pkg, isOpen, onClose }: { pkg: PaymentPackage | null; isOpen: boolean; onClose: () => void }) {
  if (!isOpen || !pkg) return null;
  return <PaymentForm key={pkg.id} pkg={pkg} onClose={onClose} />;
}
function PaymentForm({ pkg, onClose }: { pkg: PaymentPackage; onClose: () => void }) {
  const router = useRouter();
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
    if (!order || !window.confirm("ยืนยันว่าคุณยังไม่ได้โอนเงิน และต้องการยกเลิกคำสั่งซื้อนี้เพื่อเริ่มใหม่? หากโอนแล้ว ห้ามยกเลิกหรือโอนซ้ำ ให้แนบสลิปหรือติดต่อเจ้าหน้าที่")) return;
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
    if (!window.confirm("ตรวจสลิปเดิมอีก 1 ครั้งหลังแก้บั๊กสกุลเงินบาท อาจใช้โควตา EasySlip เพิ่ม ห้ามโอนเงินซ้ำ ยืนยันหรือไม่?")) return;
    const response = await fetch(`/api/admin/payments/${order.id}/recheck`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: true, reason: "THB_NUMERIC_CURRENCY_FIX" }) });
    const body = await response.json();
    if (!response.ok) throw Error(body.error);
    setOwnerRecheckAvailable(false);
    setOwnerRecheckPrepared(true);
    await verify(true, true);
  }
  async function verify(reconcile = false, alreadyConfirmed = false) {
    if (!order || !file) throw Error("กรุณาเลือกรูปสลิป");
    if (reconcile && !alreadyConfirmed && !window.confirm("ตรวจซ้ำหลัง 2 นาทีด้วยรูปเดิม อาจใช้โควตา EasySlip เพิ่มอีก 1 ครั้ง ยืนยันหรือไม่? ห้ามโอนเงินซ้ำ")) return;
    const form = new FormData(); form.append("file", file); form.append("reconcile", String(reconcile));
    const response = await fetch(`/api/payments/orders/${order.id}/verify`, { method: "POST", body: form });
    const body = await response.json();
    if (body.order) acceptOrder(body.order);
    if (body.order?.status === "PAID") return;
    else if (body.pending) setNotice(body.error ?? "ยังรอการยืนยัน ห้ามโอนซ้ำ");
    else if (!response.ok) throw Error(body.error ?? "สลิปไม่ผ่าน");
    else throw Error("ระบบยังไม่ยืนยันการชำระ");
  }
  const button = "rounded-xl bg-blu-dark px-4 py-3 font-bold text-white disabled:opacity-40";
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-blu-dark/80 p-4" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="payment-title">
    <div className="max-h-[92vh] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl bg-white p-6 text-blu-dark">
      <header className="flex items-center justify-between"><h2 id="payment-title" className="text-lg font-black">ชำระแพ็กเกจ</h2><button aria-label="ปิด" onClick={onClose} disabled={busy}><X /></button></header>
      <p className="text-sm">{order?.package.name ?? pkg.name}</p>
      <p className="text-xs text-blu-steel">{(order?.package ?? pkg).timeSlot} • {(order?.package ?? pkg).durationDays} วัน</p>
      <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900">บัญชีผู้รับทดสอบชั่วคราวที่ได้รับอนุญาต กรุณาตรวจชื่อผู้รับก่อนโอน • รูปสลิปจะส่งให้ EasySlip และอาจใช้โควตาบริการ • ตรวจผู้รับด้วย EasySlip v2 และบัญชีที่ลงทะเบียน เลขปิดบังหรือชื่ออย่างเดียวไม่ใช้อนุมัติ</p>
      {resolvedReadiness && !resolvedReadiness.transfersEnabled && <p role="alert" className="rounded-xl bg-rose-100 p-3 text-sm font-bold">{resolvedReadiness.blocker ?? RECEIVER_BLOCKER} ห้ามโอนเงินจริง หากเคยโอนแล้วให้ติดต่อเจ้าของ</p>}
      <div ref={feedback} className="scroll-mt-4">
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm">{notice}</p>}
      </div>
      {!loaded && <p>กำลังโหลดรายการค้าง...</p>}
      {order?.status === "PAID" ? <section className="space-y-3 text-center"><CheckCircle2 className="mx-auto text-emerald-600" size={48} /><h3 className="font-bold">ชำระสำเร็จและบันทึกสมาชิกจริงแล้ว</h3><p>หมดอายุ {order.membershipExpiresAt ? date(order.membershipExpiresAt) : "—"}</p><p>ได้รับ {order.pointsEarned} แต้ม</p><Link href="/member" className={button} onClick={onClose}>ดูบัญชีสมาชิก</Link></section> : order?.status === "REJECTED" ? <section role="alert" className="rounded-xl bg-rose-50 p-3 text-sm">รายการถูกปิดโดยไม่เพิ่มสิทธิ์ ({order.rejectionReason}) หากโอนแล้วติดต่อเจ้าของเรื่องยอดโอน ห้ามโอนซ้ำ</section> : <>
        {!order && <>
          <label className="block text-sm">โค้ดส่วนลด / โค้ดแนะนำ (ถ้ามี)<input value={promoCode} maxLength={40} autoCapitalize="characters" autoCorrect="off" spellCheck={false} aria-describedby="payment-promo-help" disabled={busy || !!couponId} onChange={e => { setPromoCode(e.target.value); requestKey.current = null; }} className="mt-1 w-full rounded-xl border p-3" /></label>
          <p id="payment-promo-help" className="text-xs">กรอกรหัสที่ได้รับ แล้วกด “สร้างคำสั่งซื้อ / แสดงยอดจริง” เพื่อดูยอดหลังหักส่วนลด</p>
          {checkoutCoupons.length > 0 && <label className="block text-sm">คูปองจากกระเป๋าที่เปิดใช้แล้ว
            <select value={couponId} disabled={busy || !!promoCode.trim()} onChange={e => { setCouponId(e.target.value); requestKey.current = null; }} className="mt-1 w-full rounded-xl border p-3">
              <option value="">ไม่ใช้คูปอง</option>
              {checkoutCoupons.map(coupon => <option key={coupon.id} value={coupon.id}>{couponLabel(coupon)}</option>)}
            </select>
          </label>}
          <p className="text-xs">ใช้โค้ดส่วนลดหรือคูปองได้อย่างใดอย่างหนึ่ง · <Link href="/member/benefits#claim-coupon" className="font-bold underline">มีรหัสคูปอง? รับและเปิดใช้ในกระเป๋า</Link></p>
          <button className={`${button} w-full`} disabled={busy || !loaded || !transfersEnabled} onClick={() => void run(create)}>สร้างคำสั่งซื้อ / แสดงยอดจริง</button>
        </>}
        {order && <>
          <p className="text-sm">ราคา ฿{money(order.subtotalSatang)} • ลด ฿{money(order.discountSatang)}</p><p className="text-2xl font-black">ยอดโอน ฿{money(order.amountSatang)}</p>
          {order.referralCode && <p className="text-sm">ใช้โค้ดแนะนำ {order.referralCode} แล้ว (ราคาไม่เปลี่ยน)</p>}
          {order.checkoutCoupon && <p className="text-sm">คูปอง: {order.checkoutCoupon.title}{order.checkoutCoupon.kind === "POINTS" ? ` (+${order.checkoutCoupon.points} แต้มเมื่อชำระสำเร็จ)` : ""}</p>}
          <p className="text-sm">ยืนยันชำระสำเร็จจะได้รับ {order.pointsEarned} แต้ม{(order.package.bonusPoints ?? 0) > 0 ? ` (รวมโบนัสแพ็กเกจ ${order.package.bonusPoints} แต้ม)` : ""}</p>
          {transfersEnabled && <p className="text-sm">{order.receiver.name}<br />PromptPay {order.receiver.promptpay}<br />บัญชี {order.receiver.bankAccount} • ธนาคาร {{ "002": "กรุงเทพ", "004": "กสิกรไทย" }[order.receiver.bankCode] ?? order.receiver.bankCode}</p>}
          <p className="text-xs">คำสั่งซื้อ {order.id}<br />โอนภายใน {date(order.expiresAt)} (15 นาที)<br />อัปโหลดสลิปได้ถึง {date(order.uploadDeadline)} (เพิ่ม 30 นาที เฉพาะโอนทันเวลา)</p>
          {transfersEnabled && !expired && !uploadExpired && order.qrPayload && <div className="flex justify-center rounded-xl border bg-white p-4"><QRCodeSVG value={order.qrPayload} size={200} /></div>}
          {uploadExpired ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-700">หมดเวลาส่งสลิปใหม่แล้ว ({date(order.uploadDeadline)}) หากโอนแล้ว ห้ามโอนซ้ำ ให้โหลดสถานะหรือแจ้งเลขคำสั่งซื้อกับเจ้าหน้าที่</p>
            : expired ? <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900">หมดเวลาโอนแล้ว ({date(order.expiresAt)}) ห้ามโอนเข้ารายการนี้ หากโอนทันเวลาแล้ว ยังส่งสลิปได้ถึง {date(order.uploadDeadline)}</p>
            : transfersEnabled && !order.qrPayload ? <p role="alert" className="font-bold text-rose-700">ยังแสดง QR ชำระเงินไม่ได้ กรุณาโหลดสถานะก่อนโอน</p> : null}
          <section aria-label="แนบและส่งสลิป" className="space-y-3 rounded-2xl border border-blu-sky bg-blu-ice/50 p-4">
            <h3 className="font-bold">แจ้งชำระเงินด้วยสลิป</h3>
            <label className={`flex min-h-24 cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed p-4 focus-within:ring-2 focus-within:ring-blu-slate focus-within:ring-offset-2 ${busy ? "cursor-not-allowed opacity-50" : "border-blu-slate bg-white hover:bg-blu-sky/20"}`}>
              <input className="sr-only" type="file" aria-label="1. เลือกรูปสลิป" aria-describedby="payment-slip-help" accept="image/jpeg,image/png,image/gif,image/webp" disabled={busy} onChange={e => setFile(e.target.files?.[0] ?? null)} />
              <Upload className="h-7 w-7 shrink-0 text-blu-slate" aria-hidden="true" />
              <span className="min-w-0"><span className="block font-bold text-blu-dark">1. {file ? "เปลี่ยนรูปสลิป" : "เลือกรูปสลิป"}</span><span className="mt-1 block text-xs text-blu-steel">แตะเพื่อเลือกรูปจากเครื่อง · JPG, PNG, GIF, WebP ไม่เกิน 4 MB</span></span>
            </label>
            <p aria-live="polite" className={`break-all text-sm ${file ? "font-semibold text-emerald-700" : "text-blu-steel"}`}>{file ? `เลือกแล้ว: ${file.name}` : "ยังไม่ได้เลือกรูปสลิป"}</p>
            <button className={`${button} flex min-h-14 w-full items-center justify-center gap-2 shadow-sm disabled:cursor-not-allowed`} disabled={busy || !file} onClick={() => void run(() => verify())}>
              {busy ? <><Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />กำลังดำเนินการ กรุณารอ…</> : uploadExpired || !transfersEnabled ? "2. กู้ผลตรวจที่บันทึกไว้เท่านั้น" : "2. ส่งสลิปและตรวจสอบการชำระเงิน"}
            </button>
            <p id="payment-slip-help" className="text-xs text-blu-steel">{uploadExpired || !transfersEnabled ? "หากเคยส่งสลิปแล้ว ให้เลือกรูปเดิมเพื่อกู้ผลตรวจ ไม่สามารถส่งสลิปใหม่ได้" : "เลือกรูปอย่างเดียวยังไม่ส่งตรวจ ต้องกดปุ่มขั้นที่ 2 แล้วรอผล ไม่ต้องโอนเงินซ้ำ"}</p>
          </section>
          {ownerRecheckAvailable && <button className="block text-sm font-bold underline" disabled={busy || !file} onClick={() => void run(prepareRecheck)}>OWNER: ตรวจสลิปเดิมอีกครั้งหลังแก้สกุลเงิน (1 ครั้ง)</button>}
          <button className="text-xs underline disabled:opacity-40" disabled={busy || !file || (uploadExpired && !ownerRecheckPrepared) || !transfersEnabled} onClick={() => void run(() => verify(true))}>ยังไม่ทราบผล: ยืนยันตรวจรูปเดิมซ้ำ (อาจใช้โควตาเพิ่ม)</button>
          <button className="block w-full rounded-xl border border-rose-200 px-4 py-3 text-sm font-bold text-rose-700 disabled:opacity-40" disabled={busy} onClick={() => void run(cancel)}>ยกเลิกคำสั่งซื้อ / เริ่มใหม่ (ยังไม่ได้โอนเงิน)</button>
                    <p className="text-xs text-blu-steel">ปุ่มปิดด้านบนเก็บรายการไว้ทำต่อ การยกเลิกใช้ได้เฉพาะยังไม่โอนและยังไม่เคยส่งสลิป</p>
        </>}
        <button className="block text-sm underline disabled:opacity-40" disabled={busy} onClick={() => void run(refresh)}>โหลดคำสั่งซื้อ / สถานะล่าสุด</button>
        <Link className="block text-sm underline" href="/member/login">เข้าสู่ระบบสมาชิก</Link>
      </>}
      {busy && <p role="status" className="flex gap-2 text-sm"><Loader2 className="animate-spin" />กำลังดำเนินการ กรุณารอ อย่ากดซ้ำ</p>}
    </div>
  </div>;
}
