"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import PasswordInput from "@/components/PasswordInput";

const fieldClass = "mt-1 block w-full rounded-xl border p-3";
const months = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];

export default function AdminMemberRegisterForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [memberCode, setMemberCode] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const password = form.get("password");
    if (password !== form.get("confirmPassword")) {
      setError("รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน");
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
      if (response.ok && typeof result.memberCode === "string") setMemberCode(result.memberCode);
      else setError(result.error || "สมัครสมาชิกไม่สำเร็จ");
    } catch {
      setError("ยังยืนยันผลการสมัครไม่ได้ กรุณาค้นหาเบอร์โทรในรายชื่อสมาชิกก่อนลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  if (memberCode) return <section className="space-y-3 rounded-2xl border bg-white p-5">
    <p role="status" className="font-semibold">สมัครสมาชิกสำเร็จ · {memberCode}</p>
    <Link className="inline-block font-semibold underline" href={`/admin/members/${encodeURIComponent(memberCode)}`}>เปิดข้อมูลสมาชิก / เพิ่มรูปโปรไฟล์</Link>
    <button type="button" onClick={() => setMemberCode("")} className="block font-semibold underline">สมัครสมาชิกคนถัดไป</button>
  </section>;

  return <form onSubmit={submit} method="post" className="space-y-4 rounded-2xl border bg-white p-5">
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
