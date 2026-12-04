import { json, readBody } from "@/lib/auth/http";
import { normalizePhone } from "@/lib/auth/policy";
import { OtpRequestError, requestRegistration } from "@/lib/auth/server";


export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await readBody(request);
  const phone = normalizePhone(body?.phone);
  if (!phone) return json({ error: "กรุณาตรวจสอบเบอร์โทรศัพท์" }, 400);
  try {
    const challenge = await requestRegistration(phone);
    if (!challenge) return json({ error: "เบอร์นี้สมัครไม่ได้ หรือส่งคำขอบ่อยเกินไป" }, 409);
    return json(challenge, 202);
  } catch (error) {
    if (error instanceof OtpRequestError) {
      const messages = {
        PHONE_REGISTERED: "เบอร์นี้มีบัญชีแล้ว กรุณาเข้าสู่ระบบหรือใช้เมนูลืมรหัสผ่าน",
        QUOTA: "ถึงขีดจำกัดการขอ OTP แล้ว หากเพิ่งขอรหัส ให้ใช้รหัสล่าสุดที่ได้รับ หรือลองใหม่ภายหลัง",
        SMS_CREDIT: "ระบบส่ง SMS มีเครดิตไม่พอ กรุณาติดต่อเจ้าหน้าที่",
        SMS_TIMEOUT: "ผู้ให้บริการ SMS ตอบกลับไม่ทันเวลา กรุณาลองขอรหัสใหม่",
        SMS_RESPONSE: "ระบบอ่านคำตอบจากผู้ให้บริการ SMS ไม่ได้ กรุณาลองใหม่ภายหลัง",
        SMS_REJECTED: "ผู้ให้บริการ SMS ปฏิเสธการส่ง กรุณาติดต่อเจ้าหน้าที่",
        SMS_UNAVAILABLE: "เชื่อมต่อระบบส่ง SMS ไม่สำเร็จ กรุณาลองใหม่ภายหลัง",
      };
      const { reason } = error;
      console.warn("[auth/register] OTP request failed", { reason });
      return json({ error: messages[reason], code: reason }, reason === "PHONE_REGISTERED" ? 409 : reason === "QUOTA" ? 429 : 503);
    }
    console.error("[auth/register] registration request failed");
    return json({ error: "ระบบสมัครสมาชิกขัดข้อง กรุณาลองใหม่ภายหลัง" }, 503);
  }
}
