"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { MemberWallet } from "@/lib/real-member-wallet-server";
import { couponKinds, type CouponHistoryPage } from "@/lib/r6-coupon-history";

type Coupon = MemberWallet["coupons"][number];
type Detail = CouponHistoryPage["rows"][number];
const tabs = ["active", "used", "expired"] as const;
const kindsEn: Record<Detail["kind"], string> = {
  FRIEND_PASS: "Friend pass", EXTRA_DAYS: "Extra days", GIFT: "Gift", FREEBIE: "Free item",
  OTHER: "Other", FREE_ENTRY: "Free entry", CUSTOM: "Coupon", DISCOUNT: "Package discount", POINTS: "Bonus points",
};
const button = "rounded-xl bg-blu-dark px-4 py-3 font-bold text-white disabled:opacity-50";

export function couponState(c: Coupon, now: number, cancelled = false): "used" | "cancelled" | "expired" | "pending" | "ready" | "unavailable" {
  if (c.status === "USED" || c.usedCount >= c.totalQuota) return "used";
  if (cancelled || c.status === "CANCELLED") return "cancelled";
  if (c.status === "EXPIRED" || (c.expiresAt && Date.parse(c.expiresAt) <= now)) return "expired";
  if (c.status === "PENDING_ACTIVATION") return "pending";
  return c.status === "AVAILABLE" ? "ready" : "unavailable";
}

export default function AccountCoupons({ coupons, isEn, loading, refresh }: {
  coupons?: Coupon[]; isEn: boolean; loading: boolean; refresh: () => Promise<void>;
}) {
  const [tab, setTab] = useState<typeof tabs[number]>("active");
  const [now, setNow] = useState(Date.now);
  const [details, setDetails] = useState(new Map<number, Detail>());
  const [busy, setBusy] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [feedback, setFeedback] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);

  useEffect(() => {
    const deadlines = (coupons ?? []).map(c => Date.parse(c.expiresAt ?? "")).filter(time => time > now);
    if (!deadlines.length) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.min(...deadlines) - Date.now(), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [coupons, now]);

  useEffect(() => {
    if (!coupons?.length) return;
    const controller = new AbortController();
    const ids = new Set(coupons.map(c => c.id));
    const minId = Math.min(...ids);
    async function loadDetails() {
      const result = new Map<number, Detail>();
      let before: number | null = null;
      do {
        const response: Response = await fetch(`/api/member/coupons/history${before ? `?before=${before}` : ""}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) break;
        const data: CouponHistoryPage = (await response.json()).data;
        for (const row of data.rows) if (ids.has(row.id)) result.set(row.id, row);
        if (!data.rows.length || (before !== null && data.nextBefore !== null && data.nextBefore >= before)) break;
        before = data.nextBefore;
      } while (before !== null && before > minId && result.size < ids.size);
      if (!controller.signal.aborted) setDetails(result);
    }
    void loadDetails().catch(() => { /* Coupon cards can still use the wallet snapshot. */ });
    return () => controller.abort();
  }, [coupons]);

  if (!coupons) return null;
  const labels = isEn ? { active: "Ready / Pending", used: "Used", expired: "Expired" }
    : { active: "พร้อมใช้ / รอเปิดใช้", used: "ใช้แล้ว", expired: "หมดอายุ" };
  const states = isEn ? { ready: "Ready", pending: "Activation required", used: "Used", expired: "Expired", cancelled: "Cancelled", unavailable: "Unavailable" }
    : { ready: "พร้อมใช้", pending: "รอเปิดใช้", used: "ใช้แล้ว", expired: "หมดอายุ", cancelled: "ยกเลิกแล้ว", unavailable: "ไม่พร้อมใช้" };
  const cards = coupons.filter(c => c.source !== "WELCOME_REGISTRATION" || c.type !== "FREE_ENTRY").map(c => {
    const detail = details.get(c.id);
    const state = couponState(c, now, detail?.status === "CANCELLED");
    return { c, detail, state, group: state === "pending" || state === "ready" ? "active" : state === "used" ? "used" : "expired" };
  });
  const visible = cards.filter(card => card.group === tab);
  const target = cards.find(card => card.c.id === selected);
  const date = new Intl.DateTimeFormat(isEn ? "en-GB" : "th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "medium" });

  async function activate(confirmedAt: number) {
    if (lock.current || loading || !target || target.state !== "pending") return;
    if (couponState(target.c, confirmedAt) !== "pending") { setNow(confirmedAt); return; }
    const id = target.c.id;
    lock.current = true;
    setBusy(id);
    setFeedback("");
    dialog.current?.close();
    try {
      const response = await fetch("/api/member/coupons/activate", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ couponId: id }),
      });
      const result = await response.json();
      setFeedback(response.ok
        ? (isEn ? `#${id} activated. No use deducted.` : `เปิดใช้คูปอง #${id} แล้ว ยังไม่หักสิทธิ์`)
        : (isEn ? "Could not activate. Check the updated coupon status." : result.error || "เปิดใช้ไม่สำเร็จ กรุณาตรวจสอบสถานะ"));
    } catch {
      setFeedback(isEn ? "Activation not confirmed. Check the status before retrying." : "ยังยืนยันผลไม่ได้ กรุณาตรวจสอบสถานะก่อนลองอีกครั้ง");
    } finally {
      try { await refresh(); }
      finally { lock.current = false; setBusy(null); }
    }
  }

  return <section className="space-y-3">
    <h2 className="text-xl font-black">{isEn ? "My coupons" : "คูปองของฉัน"}</h2>
    <div role="group" aria-label={isEn ? "Coupon status" : "สถานะคูปอง"} className="grid grid-cols-[1.7fr_1fr_1fr] gap-1 rounded-xl bg-white p-1 text-sm font-bold">
      {tabs.map(key => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}
        className="min-h-11 rounded-lg px-1 aria-pressed:bg-blu-dark aria-pressed:text-white">{labels[key]}</button>)}
    </div>
    {feedback && <p role="status" className="rounded-xl bg-white p-3 text-sm font-bold">{feedback}</p>}
    {!visible.length && <p className="py-3 text-center text-sm">{isEn ? "No coupons in this group" : "ไม่มีคูปองในกลุ่มนี้"}</p>}
    {visible.map(({ c, detail, state }) => {
      const kind = detail?.kind ?? c.type as Detail["kind"];
      const expiry = Date.parse(c.expiresAt ?? "");
      const checkout = kind === "DISCOUNT" || kind === "POINTS";
      return <article key={c.id} className="space-y-2 rounded-2xl border border-blu-sky bg-white p-4 text-sm shadow-sm [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold">{c.title}</h3>
          <span className="rounded-lg bg-blu-ice px-3 py-1 font-bold">{states[state]}</span>
        </div>
        <p>{(isEn ? kindsEn : couponKinds)[kind] ?? c.type} · {isEn ? "Used" : "ใช้แล้ว"} {c.usedCount}/{c.totalQuota}</p>
        {detail?.description && <p className="whitespace-pre-wrap">{detail.description}</p>}
        <p>{isEn ? "Expires" : "หมดอายุ"}: {Number.isFinite(expiry) ? date.format(expiry) : isEn ? "Not specified" : "ไม่ระบุ"}</p>
        {state === "pending" && c.activationDurationMinutes != null && <p>{isEn ? `Valid for ${c.activationDurationMinutes || 10} minutes after activation, until expiry at the latest.` : `ใช้ได้ ${c.activationDurationMinutes || 10} นาทีหลังเปิดใช้ ไม่เกินกำหนดหมดอายุ`}</p>}
        <p>{isEn ? "Coupon ID" : "เลขใบคูปอง"} <strong className="text-2xl tabular-nums">#{c.id}</strong></p>
        {state === "ready" && <p>{checkout ? (isEn ? "Select at package checkout" : "เลือกใช้ตอนซื้อแพ็กเกจ") : (isEn ? "Show this coupon ID to staff to redeem." : "แสดงเลขใบคูปองให้พนักงานยืนยันใช้สิทธิ์")}</p>}
        {state === "pending" && <button type="button" aria-haspopup="dialog" disabled={loading || busy !== null} className={`${button} w-full`} onClick={() => {
          setSelected(c.id);
          dialog.current?.showModal();
        }}>{busy === c.id ? (isEn ? "Activating…" : "กำลังเปิดใช้…") : (isEn ? "Activate coupon" : "เปิดใช้คูปอง")}</button>}
      </article>;
    })}
    <Link href="/member/benefits" className="block text-sm underline">{isEn ? "View full coupon history" : "ดูประวัติคูปองทั้งหมด"}</Link>
    <dialog ref={dialog} aria-labelledby="activate-title" onClose={() => setSelected(null)} className="m-auto w-11/12 max-w-sm space-y-4 rounded-2xl bg-white p-5 text-blu-dark backdrop:bg-black/60">
      <h2 id="activate-title" className="text-lg font-bold">{isEn ? "Confirm activation" : "ยืนยันเปิดใช้คูปอง"} #{selected}</h2>
      <p className="break-words">{target?.c.title}</p>
      <p className="rounded-xl bg-amber-50 p-3 font-bold text-amber-900">{isEn ? "Please use this coupon only in the presence of staff." : "กรุณาใช้สิทธิ์ต่อหน้าพนักงานเท่านั้น"}</p>
      <p className="text-sm">{isEn ? "Activation does not redeem the coupon. Any time limit starts now and cannot be restarted." : "เปิดใช้แล้วยังไม่หักสิทธิ์ หากมีเวลาจำกัด ระบบจะเริ่มนับทันทีและเริ่มใหม่ไม่ได้"}</p>
      {selected !== null && target?.state !== "pending" && <p role="alert">{isEn ? "Coupon no longer available for activation" : "คูปองนี้ไม่อยู่ในสถานะรอเปิดใช้แล้ว"}</p>}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="rounded-xl border font-bold" onClick={() => dialog.current?.close()}>{isEn ? "Cancel" : "ยกเลิก"}</button>
        <button type="button" className={button} disabled={busy !== null || loading || target?.state !== "pending"} onClick={() => void activate(Date.now())}>{isEn ? "Confirm" : "ยืนยัน"}</button>
      </div>
    </dialog>
  </section>;
}
