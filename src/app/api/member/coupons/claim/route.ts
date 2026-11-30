import { createHash } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { cookies } from "next/headers";
import { z } from "zod";
import { getCurrentMember, SESSION_COOKIE } from "@/lib/auth/server";
import { json, readBody } from "@/lib/auth/http";

export const runtime = "nodejs";

const input = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,40}$/), requestKey: z.uuid() }).strict();
const reasons: Record<string, [number, string]> = {
  P6D01: [404, "ไม่พบรหัสคูปองนี้ กรุณาตรวจตัวอักษรและตัวเลขอีกครั้ง"],
  P6D02: [409, "แคมเปญคูปองนี้ปิดรับแล้ว"],
  P6D03: [409, "แคมเปญคูปองนี้หมดอายุแล้ว"],
  P6D04: [409, "บัญชีนี้รับคูปองจากแคมเปญนี้ครบจำนวนแล้ว"],
  P6D05: [409, "คูปองแคมเปญนี้ถูกแจกครบจำนวนแล้ว"],
  "42501": [403, "เซสชันนี้รับคูปองไม่ได้ กรุณาเข้าสู่ระบบใหม่"],
  "22023": [409, "คำขอเดิมไม่ตรงกับรหัสนี้ กรุณากรอกรหัสใหม่"],
  "42883": [503, "ระบบยังไม่เปิดรับคูปองด้วยรหัส"],
};

export async function POST(request: Request) {
  const parsed = input.safeParse(await readBody(request));
  if (!parsed.success) return json({ error: "รหัสคูปองต้องมี 3–40 ตัว ใช้ตัวอักษรอังกฤษ ตัวเลข ขีดกลาง หรือขีดล่าง" }, 400);
  try {
    const member = await getCurrentMember();
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!member || !token || !/^[a-f0-9]{64}$/.test(token)) return json({ error: "กรุณาเข้าสู่ระบบก่อนรับคูปอง" }, 401);
    if (!process.env.DATABASE_URL) throw Error("Database unavailable");
    const digest = createHash("sha256").update(token).digest("hex");
    const sql = neon(process.env.DATABASE_URL);
    const [row] = await sql`SELECT public.r6_claim_coupon(${digest}, ${parsed.data.code}, ${parsed.data.requestKey}::uuid) AS result`;
    if (!Number.isSafeInteger(row?.result?.couponId)) throw Error("Coupon claim receipt missing");
    return json({ data: { couponId: row.result.couponId } });
  } catch (error) {
    const code = (error as { code?: string } | null)?.code ?? "";
    if (Object.hasOwn(reasons, code)) {
      const [status, message] = reasons[code];
      return json({ error: message }, status);
    }
    return json({ error: "ยังยืนยันผลไม่ได้ กรุณากดรับคูปองรหัสเดิมอีกครั้ง" }, 503);
  }
}
