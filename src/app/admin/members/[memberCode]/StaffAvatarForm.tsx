"use client";
import { useRef, useState, type FormEvent } from "react";
import type { StaffAvatarSnapshot } from "@/lib/staff-avatar-server";

export function StaffAvatarForm({ memberCode, initial }: { memberCode: string; initial: StaffAvatarSnapshot }) {
  const pending = useRef<FormData | null>(null);
  const [busy, setBusy] = useState(false);
  const [frozen, setFrozen] = useState(false);
  const [message, setMessage] = useState("");
  const [fileName, setFileName] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!pending.current) {
      const body = new FormData(event.currentTarget);
      body.set("requestKey", crypto.randomUUID());
      body.set("expectedVersion", String(initial.version));
      pending.current = body;
    }
    setBusy(true); setFrozen(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/members/${encodeURIComponent(memberCode)}/avatar`, { method: "POST", body: pending.current, signal: AbortSignal.timeout(80000) });
      const result = await response.json();
      if (response.ok && result.ok === true) { window.location.reload(); return; }
      setMessage(result.error || "ยังยืนยันผลไม่ได้ ส่งคำขอเดิมซ้ำหรือโหลดใหม่");
    } catch { setMessage("ยังยืนยันผลไม่ได้ รอ 90 วินาที แล้วส่งคำขอเดิมซ้ำหรือโหลดใหม่เพื่อตรวจสอบ"); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4 rounded-2xl border border-slate-300 bg-white p-5 text-blu-dark">
    <div className="space-y-1">
      <h3 className="text-lg font-bold">เปลี่ยนรูปสมาชิกโดยเจ้าหน้าที่</h3>
      <p className="text-sm text-slate-700">รองรับ JPG, PNG และ WebP ขนาดไม่เกิน 5 MB</p>
      <p className="text-sm text-slate-700">เมื่อบันทึก รูปจะถูกส่งไปยัง Cloudinary และอาจใช้โควตาบริการ</p>
      <p className="text-sm text-slate-700">เวอร์ชัน {initial.version} · แหล่งข้อมูล: {initial.source === "STAFF_UPLOAD" ? "เจ้าหน้าที่อัปโหลด" : "ข้อมูลเดิม"}</p>
    </div>
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={busy || frozen} className="space-y-4">
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-400 bg-slate-50 p-3">
          <label className="relative inline-flex items-center rounded-lg bg-blu-dark px-4 py-2.5 text-sm font-bold text-white focus-within:ring-2 focus-within:ring-blue-700 focus-within:ring-offset-2 has-disabled:opacity-50">
            {fileName ? "เลือกไฟล์อื่น" : "เลือกไฟล์รูป"}
            <input className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" name="file" type="file" accept="image/jpeg,image/png,image/webp" required onChange={event => setFileName(event.currentTarget.files?.[0]?.name ?? "")} />
          </label>
          <span role="status" className="min-w-0 break-all text-sm font-medium text-slate-700">{fileName || "ยังไม่ได้เลือกไฟล์"}</span>
        </div>
        <label className="block text-sm font-semibold">เหตุผลที่เปลี่ยนรูป<input className="mt-1 block w-full max-w-md rounded-lg border border-slate-500 bg-white px-3 py-2.5 text-blu-dark placeholder:text-slate-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700" name="reason" placeholder="เช่น สมาชิกขออัปเดตรูป" required maxLength={240} /></label>
      </fieldset>
      <button type="submit" disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-40">{busy ? "กำลังบันทึก…" : frozen ? "ส่งคำขอเดิมซ้ำ" : "อัปโหลดและบันทึก"}</button>
      {frozen && <button type="button" disabled={busy} onClick={() => window.location.reload()} className="ml-3 underline">โหลดใหม่เพื่อตรวจสอบ</button>}
      <p role="status" aria-live="polite">{message}</p>
    </form>
  </section>;
}
