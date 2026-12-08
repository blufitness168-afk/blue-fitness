import Link from "next/link";
import { requireAdminPage } from "@/lib/admin-permissions-server";
import AdminMemberRegisterForm from "./AdminMemberRegisterForm";

export default async function Page() {
  await requireAdminPage("/admin/members/register");
  return <div className="mx-auto max-w-2xl space-y-4">
    <Link href="/admin/members" className="text-sm font-semibold underline">← กลับไปรายชื่อสมาชิก</Link>
    <h1 className="text-2xl font-black text-blu-dark">สมัครสมาชิกให้ลูกค้า</h1>
    <p className="text-sm text-blu-steel">สมัครโดยไม่ต้องส่ง OTP กรุณาตรวจสอบเบอร์โทรกับลูกค้าก่อนบันทึก บัญชีที่สร้างจะเป็นสมาชิก (MEMBER) เท่านั้น</p>
    <AdminMemberRegisterForm />
  </div>;
}
