"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export default function OwnerOrderRecovery({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);

  async function recover(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const body = new FormData(event.currentTarget);
    const file = body.get("file");
    if (!(file instanceof File) || !file.size || file.size > 4 * 1024 * 1024) {
      setMessage("เลือกไฟล์สลิปต้นฉบับที่ส่งครั้งแรก ขนาดไม่เกิน 4 MB");
      return;
    }
    if (!window.confirm("ยืนยันกู้ออเดอร์นี้ด้วยสลิปเดิม? อาจใช้โควตา EasySlip อีก 1 ครั้ง ห้ามให้สมาชิกโอนซ้ำ")) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    body.set("confirmed", "true");
    try {
      const response = await fetch(`/api/admin/payments/${encodeURIComponent(orderId)}/recover`, { method: "POST", body });
      const result = await response.json();
      setMessage(response.ok && result.status === "PAID"
        ? "ยืนยันการชำระเงินสำเร็จแล้ว" : (result.error ?? "ยังยืนยันไม่ได้ กรุณาโหลดสถานะและอย่าโอนซ้ำ"));
      if (result.status === "PAID") router.refresh();
    } catch {
      setMessage("ยังยืนยันผลไม่ได้ กรุณาโหลดสถานะก่อนลองอีกครั้ง และอย่าโอนซ้ำ");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <details className="mt-2 w-64 whitespace-normal text-sm">
    <summary className="cursor-pointer font-bold underline">กู้ออเดอร์ค้าง</summary>
    <form className="mt-2 space-y-2" onSubmit={recover}>
      <p>ใช้ไฟล์เดียวกับที่ส่งครั้งแรก ไม่ใช่ภาพถ่ายหน้าจอ ระบบจะตรวจซ้ำได้อีกครั้งเดียวและไม่เพิ่มสิทธิ์ถ้าตรวจไม่ผ่าน</p>
      <label className="block">ไฟล์สลิปเดิม <input type="file" name="file" className="block w-full text-xs" accept="image/jpeg,image/png,image/gif,image/webp" required disabled={busy} /></label>
      <button type="submit" disabled={busy} className="rounded-lg bg-blu-dark px-3 py-2 font-bold text-white disabled:opacity-50">{busy ? "กำลังตรวจ…" : "ยืนยันตรวจสลิปเดิม"}</button>
    </form>
    {message && <p role="status" className="mt-2">{message}</p>}
  </details>;
}
