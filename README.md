# 🏋️‍♂️ Blu Fitness (ชะอำ) — Digital Membership & Management Web Application

# Production Link
https://blue-fitness-plum.vercel.app/

เว็บแอปพลิเคชันจัดการระบบสมาชิกฟิตเนสออนไลน์แบบครบวงจร ออกแบบและพัฒนาเพื่อ **BLU FITNESS (ชะอำ)** ครอบคลุมทั้งระบบบัตรสมาชิกดิจิทัล (Digital Member Card), การชำระเงินพร้อมตรวจสอบสลิปอัตโนมัติ (EasySlip), ระบบคูปอง & คะแนนสะสม, ระบบ Check-in หน้าร้าน (กล้องเว็บ + เครื่องสแกน 4600s 2D USB) และระบบหลังบ้านสำหรับผู้ดูแล (Admin Dashboard)

> **สถานะปัจจุบัน:** เพิ่มระบบซื้อแพ็กเกจจริงผ่าน session → คำสั่งซื้อ DB → PromptPay → EasySlip v2 registered-account matching → ต่ออายุ/แต้มแบบ atomic แล้วในโค้ด แต่ **payment migration ยังไม่ได้ apply และยังไม่ทดสอบสลิปจริง** อ่าน [Payment deployment/security](src/db/migrations/PAYMENTS.md) ก่อนเปิดใช้งาน ยอมรับ raw masked เฉพาะเมื่อ matchedAccount เลขเต็ม/ชื่อตรง snapshot และ visible digits ไม่ขัดกัน (พึ่ง dashboard “เลขบัญชีและชื่อบัญชีธนาคาร” ของ provider ไม่ใช่ cryptographic proof); สิทธิ์ Admin/ร้านแลกแต้ม/ธุรกรรมเดิมอื่น ๆ ยังเป็น **mock/browser-only** ใน `localStorage` และไม่ใช้ยืนยันเงินจริง ระบบนี้ยังไม่ถือว่าผ่าน production acceptance
>
> **ทดสอบเงินจริงหลัง parent apply migration:** ตั้ง `EASYSLIP_PAYMENT_V2_API_KEY` และ `PAYMENT_PROVIDER_STRATEGY=EASYSLIP_V2_REGISTERED_ACCOUNT` จากนั้นจึงเปิด `PAYMENT_TRANSFERS_ENABLED=true` → สร้าง order ก่อน → โอนยอดตรง order ทุกสตางค์ภายใน 15 นาที → อัปโหลดสลิปภายใน upload grace อีก 30 นาที ตรวจ PAID/expiry/points จาก DB; ถ้าผล UNKNOWN ห้ามโอนซ้ำ โหลดสถานะหรือ reconciliation รูปเดิมเท่านั้น
>
> **อัปเดต Admin ล่าสุด:** `/admin/checkin` มี Auto Scan USB รับรหัส+Enter และสลับเข้า/ออกตามประวัติวันนี้; `/admin/finance` ย้อนรายการ Manual โดยเก็บรายการเดิม; `/admin/members` จัดการข้อมูล/เพศ; `/admin/rewards`, `/admin/promo-codes`, `/admin/coupons` แยก flow แล้ว ทั้งหมดยังเป็น mock ต้องทดสอบเครื่องสแกนจริง

---

## 🚀 จุดเด่นของระบบ (Key Features)

### 👤 1. ฝั่งสมาชิก (Account Web App - Mobile First สไตล์ GON Member)
* **Bottom Navigation 4 เมนู:** `หน้าหลัก / QR Code / คูปอง / คะแนน`
* **หน้าหลัก Account:** แสดงวันที่สมัครและข้อมูลสมาชิก สมาชิกแก้ข้อมูลส่วนตัวได้ ยกเว้นรูปโปรไฟล์ต้องติดต่อเจ้าหน้าที่ และการเปลี่ยนเบอร์โทรศัพท์ต้องยืนยัน OTP
* **Activity Overview:** แสดงประวัติล่าสุดของการซื้อ, การใช้คูปอง และการเข้าใช้ พร้อมทางเลือกดูประวัติทั้งหมด รวมถึงโปรแนะนำที่ Admin แจกให้
* **QR Code ประจำตัว:** ใช้สำหรับ Check-in โดยอ้างอิงสมาชิกคนเดียวกันกับ `member_code` และ `card_number`
* **Coupon Wallet:** รวมคูปองที่ได้จากแพ็กเกจ, Admin และการแลกคะแนนไว้ในกระเป๋าเดียว
* **Points & Redemption:** ยอดชำระจริงหลังหักส่วนลดทุก **20 บาท = 1 คะแนน** โดยปัดเศษทิ้ง; การ Check-in **ไม่ให้คะแนน**; สมาชิกดูประวัติรับ/ใช้คะแนนและแลกได้ทั้งสินค้าและคูปอง
* **Membership & Payment:** แสดงอายุสมาชิก/การต่ออายุ และรองรับ flow ชำระเงิน; การส่ง OTP, ตรวจสลิป EasySlip และบันทึกธุรกรรม production ยังต้องเชื่อม backend จริง

### 🏢 2. ฝั่งผู้ดูแล & หน้าร้าน (Admin Dashboard & Front Desk)
* **Dual-Mode Check-in Scanner:**
  1. *Web Camera Scan:* สแกน QR บัตรสมาชิกผ่านกล้องมือถือ/แท็บเล็ตของพนักงาน
  2. *Hardware Scanner (4600s 2D USB Platform):* สแกนผ่านเครื่องอ่าน QR/Barcode USB หน้าร้าน ยิงแล้วอ่านค่าอัตโนมัติ
* **Time Slot Guard:** ตรวจจับเวลาเข้าใช้จริง (07:00-14:00 Off-Peak vs 07:00-22:00 All-Day) หากสแกนนอกช่วงเวลาจะขึ้นเตือนสีส้ม
* **Check-in Logging:** เปิด Auto Scan แล้วสแกนรหัสสมาชิก/บัตรแข็งเพื่อบันทึกเข้า/ออกจากสถานะล่าสุดของวัน โดย **ไม่เพิ่มคะแนนจากการ Check-in**
* **Member Management:** ตารางสมาชิก ค้นหา/กรองเพศ ดูประวัติ แก้ไขข้อมูล; ฟอร์มสมัครสมาชิกเก็บเพศแล้ว
* **Promo, Coupon & Reward CMS:** สร้าง/แจก/ตรวจรับคูปอง และจัดการโปรโมชันกับของรางวัลผ่านหน้า Admin แยกกัน
* **Finance (Mock):** รายการรายรับอัตโนมัติแก้ไขไม่ได้; รายการ Manual แก้ไขหรือย้อนรายการโดยเก็บเหตุผลและประวัติเดิม
* **สิทธิ์ผู้ใช้ 4 ระดับ (TODO สำหรับระบบจริง):** Guest ไม่ login ไม่มี Account; Member มี Account; Admin พนักงานมีเมนู Admin ยกเว้น Finance; Owner มีเมนู Admin รวม Finance โดยต้องตรวจสิทธิ์เข้าหน้าและ API ฝั่งเซิร์ฟเวอร์
* **Door Access Ready API (TODO):** เตรียมเชื่อม REST API `/api/access/checkin` กับชุดควบคุมประตูอัตโนมัติ (Turnstile / Access Control) ใน production

---

## 🎨 ธีมและอัตลักษณ์แบรนด์ (Brand Identity & Theme)

| ส่วนประกอบ | รหัสสี (HEX) | การนำไปใช้ |
| :--- | :---: | :--- |
| **Primary Color** | `#003087` | น้ำเงินเข้ม (พื้นหลังหลัก, การ์ด, Header, แถบเมนู) |
| **Secondary Color** | `#FFD700` | ทองพรีเมียม (ปุ่ม Action, Badge VIP, แต้มสะสม) |
| **Accent Color** | `#00A86B` | เขียวมรกต (สถานะ Active, ยืนยันชำระเงิน, ตรวจสลิปผ่าน) |
| **Background / Dark** | `#060B19` / `#0D1B3E` | โทน Dark Mode พรีเมียม |
| **Typography** | `Inter`, `Prompt`, `Kanit` | ฟอนต์อ่านง่าย รองรับภาษาไทยสมบูรณ์แบบ |

---

## 🛠️ เทคโนโลยีที่ใช้ (Tech Stack)

* **Frontend & Backend Framework:** Next.js 16 (App Router) / React 19 / TypeScript
* **Styling:** Tailwind CSS v4
* **Database & ORM:** PostgreSQL (Neon Serverless) + Drizzle ORM
* **Third-Party APIs:**
  * **EasySlip API:** สำหรับตรวจสอบสลิปโอนเงิน PromptPay อัตโนมัติ
  * **ThaiBulkSMS Gateway:** สำหรับส่ง OTP ยืนยันเบอร์มือถือ (ดูวิธีตรวจสอบด้านล่าง)
  * **LINE Messaging API:** แจ้งเตือนข้อความเตือนหมดอายุผ่าน LINE OA (`@816hbkyl`)
  * **Cloudinary:** สำหรับจัดเก็บรูปโปรไฟล์และรูปสลิป

### วิธีตรวจ ThaiBulkSMS เมื่อส่ง OTP ไม่ได้

1. เรียก `GET https://api-v2.thaibulksms.com/credit` ด้วย Basic Auth จาก `SMS_API_KEY` / `SMS_API_SECRET` ฝั่งเซิร์ฟเวอร์ แล้วดูยอด `standard` และ `corporate` แยกกัน อย่าแสดงคีย์ใน log
2. ถ้า `POST /sms` ตอบ HTTP `423` / รหัส `116` (`ERROR_INSUFFICIENT_CREDIT`) ให้ตรวจประเภทเครดิต รอบนี้ Standard เหลือ 0 แต่ Corporate ยังมี การเพิ่ม `force=corporate` ใน payload ของ `sendOtp()` (`src/lib/auth/server.ts`) แก้ได้โดยไม่เปลี่ยนชื่อผู้ส่ง
3. ทดสอบส่งครั้งเดียวไปยังเบอร์ที่อนุญาต: HTTP `201` และ Corporate ลดลงยืนยันว่าผู้ให้บริการรับคำขอ แต่ต้องให้ผู้รับยืนยันว่า SMS เข้ามือถือด้วย จากนั้นทดสอบจากเว็บจริง: ขอ OTP → กรอกรหัสในเว็บ → ตั้งรหัสใหม่ → ล็อกอิน อย่าเก็บ OTP หรือรหัสผ่านในเอกสาร
4. หากจำเป็นต้องพัก SMS ให้ข้าม OTP เฉพาะสมัครใหม่และพักการกู้รหัสผ่าน ให้ติดต่อ Owner แทน ห้ามให้บัญชีเดิมเปลี่ยนรหัสผ่านโดยข้ามการยืนยัน
* **Deployment:** Vercel / GitHub

---

## 📁 เอกสารที่เกี่ยวข้อง (Documentation)

* 📋 **คู่มือติดตามงาน:** [`TODO.md`](file:///c:/PROJECT/blue-fitness/TODO.md)
* 🏢 **ข้อกำหนดสัญญา & ธุรกิจ:** [`BUSINESS.md`](file:///c:/PROJECT/blue-fitness/BUSINESS.md)
* 🩺 **หน้าทดสอบระบบ & API Health:** `http://localhost:3000/test`
