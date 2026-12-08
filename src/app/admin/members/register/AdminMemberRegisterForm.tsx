"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import PasswordInput from "@/components/PasswordInput";

const fieldClass = "mt-1 block w-full rounded-xl border p-3";
const avatarTypes = ["image/jpeg", "image/png", "image/webp"];
const avatarSizeLimit = 4 * 1024 * 1024; // Leave room for the multipart payload on the hosted route.

async function uploadAvatar(memberCode: string, file: File) {
  const body = new FormData();
  body.set("file", file);
  body.set("requestKey", crypto.randomUUID());
  body.set("expectedVersion", "0"); // A newly created member starts with no avatar and version zero.
  body.set("reason", "เพิ่มรูปโปรไฟล์ขณะสมัครสมาชิกให้ลูกค้า");
  const response = await fetch(`/api/admin/members/${encodeURIComponent(memberCode)}/avatar`, {
    method: "POST", body, redirect: "error", signal: AbortSignal.timeout(80000),
  });
  return response.ok && (await response.json()).ok === true;
}
const months = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];

export default function AdminMemberRegisterForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [memberCode, setMemberCode] = useState("");
  const [fileName, setFileName] = useState("");
  const [avatarStatus, setAvatarStatus] = useState<"none" | "uploading" | "saved" | "unconfirmed">("none");
  const avatarInput = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const password = form.get("password");
    if (password !== form.get("confirmPassword")) {
      setError("รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน");
      return;
    }
    const avatar = form.get("avatar");
    const file = avatar instanceof File && avatar.name ? avatar : null;
    if (file && (!avatarTypes.includes(file.type) || file.size === 0 || file.size > avatarSizeLimit)) {
      setError("กรุณาเลือกไฟล์ JPG, PNG หรือ WebP ขนาดไม่เกิน 4 MB");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/members/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        body: JSON.stringify({
          phone: form.get("phone"),
          profile: {
            password, fullName: form.get("fullName"), nickname: form.get("nickname"), gender: form.get("gender"),
            birthDay: Number(form.get("birthDay")), birthMonth: Number(form.get("birthMonth")),
            emergencyName: form.get("emergencyName"), emergencyPhone: form.get("emergencyPhone"), emergencyRelation: form.get("emergencyRelation"),
          },
        }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.memberCode !== "string") {
        setError(result.error || "สมัครสมาชิกไม่สำเร็จ");
        return;
      }
      setAvatarStatus(file ? "uploading" : "none");
      setMemberCode(result.memberCode);
      if (file) {
        const saved = await uploadAvatar(result.memberCode, file).catch(() => false);
        setAvatarStatus(saved ? "saved" : "unconfirmed");
      }
    } catch {
      setError("ยังยืนยันผลการสมัครไม่ได้ กรุณาค้นหาเบอร์โทรในรายชื่อสมาชิกก่อนลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  if (memberCode) return <section className="space-y-3 rounded-2xl border bg-white p-5">
    <p role="status" className="font-semibold">สมัครสมาชิกสำเร็จ · {memberCode}</p>
    {avatarStatus === "uploading" && <p role="status">กำลังอัปโหลดรูปโปรไฟล์…</p>}
    {avatarStatus === "saved" && <p role="status" className="text-green-800">บันทึกรูปโปรไฟล์แล้ว</p>}
    {avatarStatus === "unconfirmed" && <p role="alert" className="text-amber-900">สมัครสำเร็จแล้ว แต่ยังยืนยันไม่ได้ว่าบันทึกรูปสำเร็จ กรุณาเปิดข้อมูลสมาชิกเพื่อตรวจสอบรูปก่อนอัปโหลดอีกครั้ง</p>}
    {avatarStatus !== "uploading" && <>
      <Link className="inline-block font-semibold underline" href={`/admin/members/${encodeURIComponent(memberCode)}`}>เปิดข้อมูลสมาชิก</Link>
      <button type="button" onClick={() => { setMemberCode(""); setFileName(""); setAvatarStatus("none"); }} className="block font-semibold underline">สมัครสมาชิกคนถัดไป</button>
    </>}
  </section>;

  return <form onSubmit={submit} method="post" className="space-y-4 rounded-2xl border bg-white p-5">
    <fieldset disabled={busy} className="space-y-2">
      <legend className="font-semibold">รูปโปรไฟล์ (ไม่บังคับ)</legend>
      <p className="text-sm text-slate-700">JPG, PNG หรือ WebP ไม่เกิน 4 MB รูปจะถูกส่งไปยัง Cloudinary หลังสมัครสำเร็จ</p>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-400 bg-slate-50 p-3">
        <label className="relative inline-flex items-center rounded-lg bg-blu-dark px-4 py-2.5 text-sm font-bold text-white focus-within:ring-2 focus-within:ring-blue-700 focus-within:ring-offset-2 has-disabled:opacity-50">
          {fileName ? "เลือกไฟล์อื่น" : "เลือกไฟล์รูป"}
          <input ref={avatarInput} name="avatar" type="file" accept={avatarTypes.join(",")} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" onChange={event => setFileName(event.currentTarget.files?.[0]?.name ?? "")} />
        </label>
        <span role="status" className="min-w-0 break-all text-sm text-slate-700">{fileName || "ยังไม่ได้เลือกไฟล์"}</span>
        {fileName && <button type="button" className="text-sm font-semibold underline" onClick={() => { if (avatarInput.current) avatarInput.current.value = ""; setFileName(""); }}>เอารูปออก</button>}
      </div>
    </fieldset>
    <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
      <label>เบอร์โทรมือถือ *<input name="phone" type="tel" autoComplete="off" maxLength={30} required className={fieldClass} /></label>
      <label>ชื่อ - นามสกุล *<input name="fullName" minLength={2} maxLength={100} required className={fieldClass} /></label>
      <label>ชื่อเล่น<input name="nickname" maxLength={50} className={fieldClass} /></label>
      <label>เพศ *<select name="gender" defaultValue="OTHER" required className={fieldClass}>
        <option value="MALE">ชาย</option><option value="FEMALE">หญิง</option><option value="OTHER">อื่น ๆ / ไม่ระบุ</option>
      </select></label>
      <label>วันเกิด *<select name="birthDay" defaultValue="" required className={fieldClass}>
        <option value="" disabled>เลือกวันที่</option>
        {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
      </select></label>
      <label>เดือนเกิด *<select name="birthMonth" defaultValue="" required className={fieldClass}>
        <option value="" disabled>เลือกเดือน</option>
        {months.map((month, i) => <option key={month} value={i + 1}>{month}</option>)}
      </select></label>
      <div><label htmlFor="member-register-password">รหัสผ่าน * (10–128 ตัวอักษร)</label><PasswordInput id="member-register-password" name="password" autoComplete="new-password" minLength={10} maxLength={128} required className={fieldClass} /></div>
      <div><label htmlFor="member-register-confirm">ยืนยันรหัสผ่าน *</label><PasswordInput id="member-register-confirm" name="confirmPassword" visibilityLabel="รหัสผ่านยืนยัน" autoComplete="new-password" minLength={10} maxLength={128} required className={fieldClass} /></div>
    </fieldset>
    <fieldset disabled={busy} className="grid gap-4 border-t pt-3 sm:grid-cols-2">
      <legend className="pr-2 font-semibold">ผู้ติดต่อฉุกเฉิน (ไม่บังคับ)</legend>
      <label>ชื่อผู้ติดต่อ<input name="emergencyName" maxLength={100} className={fieldClass} /></label>
      <label>เบอร์โทรผู้ติดต่อ<input name="emergencyPhone" type="tel" maxLength={20} className={fieldClass} /></label>
      <label>ความสัมพันธ์<input name="emergencyRelation" maxLength={50} className={fieldClass} /></label>
    </fieldset>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button type="submit" disabled={busy} className="btn-blue rounded-xl px-5 py-3 font-bold disabled:opacity-50">{busy ? "กำลังสมัครสมาชิก…" : "บันทึกและสมัครสมาชิก"}</button>
  </form>;
}
