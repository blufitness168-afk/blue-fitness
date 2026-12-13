"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export default function BankConfirmation({ orderId, memberName, packageName, amountSatang }: {
  orderId: string; memberName: string; packageName: string; amountSatang: number;
}) {
  const router = useRouter();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const amount = (amountSatang / 100).toFixed(2);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const reference = String(new FormData(event.currentTarget).get("reference") ?? "").trim();
    if (!window.confirm(`ตรวจสอบเงินเข้าจริงและยอดตรงแล้วใช่หรือไม่?\nสมาชิก: ${memberName}\nแพ็กเกจ: ${packageName}\nยอด: ${amount} บาท\nเลขอ้างอิง: ${reference}`)) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/admin/payments/${encodeURIComponent(orderId)}/confirm-bank`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reference }),
      });
      const result = await response.json();
      if (response.ok && result.status === "PAID") {
        setMessage("ยืนยันยอดสำเร็จ");
        router.refresh();
        return;
      }
      setMessage(result.error ?? "ยืนยันยอดไม่ได้ กรุณาโหลดสถานะใหม่");
    } catch {
      setMessage("ไม่ทราบผลการยืนยัน กรุณาโหลดสถานะใหม่ก่อนลองอีกครั้ง");
    }
    lock.current = false;
    setBusy(false);
  }

  return <details className="mt-1">
    <summary className="cursor-pointer underline">ยืนยันยอดจากธนาคาร</summary>
    <form onSubmit={confirm} className="mt-2 grid w-56 gap-2 whitespace-normal">
      <p>ใช้เมื่อเช็กเงินเข้าจริงและยอดตรง {amount} บาท</p>
      <label>เลขอ้างอิงธนาคาร
        <input required name="reference" maxLength={100} disabled={busy} className="w-full rounded border p-1" />
      </label>
      <button type="submit" disabled={busy} className="rounded border p-1">{busy ? "กำลังยืนยัน…" : "ตรวจข้อมูลและยืนยัน"}</button>
      <p role="status">{message}</p>
    </form>
  </details>;
}
