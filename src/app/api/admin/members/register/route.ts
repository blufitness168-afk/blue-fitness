import { neon } from "@neondatabase/serverless";
import { json, readBody, sameOrigin } from "@/lib/auth/http";
import { hashPassword, PasswordWorkLimitError } from "@/lib/auth/password";
import { normalizePhone } from "@/lib/auth/policy";
import { registrationSchema } from "@/lib/auth/registration";
import { getCurrentSession } from "@/lib/auth/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "ไม่อนุญาตคำขอจากเว็บไซต์อื่น" }, 403);
  try {
    const current = await getCurrentSession();
    if (!current || current.session.mode !== "NORMAL") return json({ error: "กรุณาเข้าสู่ระบบหลังบ้าน" }, 401);
    const { member, session } = current;
    if (member.role !== "ADMIN" && member.role !== "OWNER") return json({ error: "ไม่มีสิทธิ์สมัครสมาชิก" }, 403);

    const body = await readBody(request);
    const phone = normalizePhone(body?.phone);
    const parsed = registrationSchema.safeParse(body?.profile);
    if (!body || Object.keys(body).some(key => key !== "phone" && key !== "profile") || !phone || !parsed.success) {
      return json({ error: "กรุณาตรวจสอบเบอร์โทร วันเกิด และข้อมูลสมาชิก รหัสผ่านต้องยาว 10–128 ตัวอักษร" }, 400);
    }
    const profile = parsed.data;
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) return json({ error: "ระบบสมัครสมาชิกไม่พร้อมใช้งาน" }, 503);
    const passwordHash = await hashPassword(profile.password);
    const sql = neon(databaseUrl);
    // Recheck the actor and session at write time, together with creating the member and welcome coupon.
    const [result] = await sql`
      WITH authorized AS (
        SELECT m.id FROM auth_sessions s JOIN members m ON m.id = s.member_id
        WHERE s.id = ${session.id} AND m.id = ${member.id} AND s.mode = 'NORMAL'
          AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()
          AND m.status <> 'SUSPENDED' AND m.role IN ('ADMIN', 'OWNER')
        FOR SHARE OF s, m
      ), allocated AS (
        SELECT nextval(pg_get_serial_sequence('members', 'id'))::integer AS id FROM authorized
      ), inserted AS (
        INSERT INTO members (id, phone, password_hash, full_name, nickname, gender, birth_day, birth_month,
          emergency_name, emergency_phone, emergency_relation, member_code, status, role)
        SELECT id, ${phone}, ${passwordHash}, ${profile.fullName}, ${profile.nickname || null},
          ${profile.gender}::profile_gender, ${profile.birthDay}, ${profile.birthMonth}, ${profile.emergencyName || null},
          ${profile.emergencyPhone || null}, ${profile.emergencyRelation || null}, 'BLU-' || id::text, 'PENDING', 'MEMBER'
        FROM allocated ON CONFLICT (phone) DO NOTHING RETURNING id, member_code
      ), welcome AS (
        INSERT INTO coupons (member_id, type, source, title, total_quota, expire_date)
        SELECT id, 'FREE_ENTRY', 'WELCOME_REGISTRATION', 'คูปองต้อนรับ เล่นฟรี 1 ครั้ง', 1, now() + interval '30 days' FROM inserted
      )
      SELECT EXISTS (SELECT 1 FROM authorized) AS allowed, (SELECT member_code FROM inserted) AS member_code
    `;
    if (!result?.allowed) return json({ error: "สิทธิ์เปลี่ยนหรือเซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่" }, 403);
    if (!result.member_code) return json({ error: "เบอร์โทรนี้มีบัญชีอยู่แล้ว กรุณาค้นหาบัญชีเดิมในรายชื่อสมาชิก" }, 409);
    return json({ memberCode: result.member_code }, 201);
  } catch (error) {
    if (error instanceof PasswordWorkLimitError) return json({ error: "ระบบกำลังประมวลผล กรุณารอสักครู่แล้วลองใหม่" }, 429);
    return json({ error: "ยังยืนยันผลการสมัครไม่ได้ กรุณาค้นหาเบอร์โทรในรายชื่อสมาชิกก่อนลองใหม่" }, 503);
  }
}
