import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = ts.transpileModule(readFileSync(new URL('./PaymentModal.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const pkg = { id: 1, name: 'แพ็กเกจหนึ่งเดือน', durationDays: 30, timeSlot: '07:00-22:00' };
const readiness = { transfersEnabled: true, blocker: null };
const pending = {
  id: 'test-order', package: pkg, status: 'PENDING', readiness,
  amountSatang: 99990, subtotalSatang: 110000, discountSatang: 10010, pointsEarned: 49,
  receiver: { name: 'Fixture recipient', bankCode: '002' }, expiresAt: '2026-12-13T03:00:00Z', uploadDeadline: '2026-12-13T03:30:00Z',
};

function render(lang, order = null, error = '') {
  const state = [order, '', [], '', null, false, error, '', true, false, false, readiness, Date.parse('2026-12-13T02:45:00Z')];
  const dependencies = {
    react: { useEffect() {}, useRef: current => ({ current }), useState: () => [state.shift(), () => {}] },
    'next/link': { default: 'a' }, 'next/navigation': { useRouter: () => ({}) },
    '@/context/LanguageContext': { useLanguage: () => ({ lang }) },
    '@/lib/payment-policy': { RECEIVER_BLOCKER: 'blocked' },
    'qrcode.react': { QRCodeSVG: () => null },
    'lucide-react': { X: () => null, Loader2: () => null, CheckCircle2: () => null, Upload: () => null },
  };
  const exports = {};
  vm.runInNewContext(source, { exports, require: name => dependencies[name] ?? require(name) });
  return renderToStaticMarkup(createElement(exports.default, { pkg, isOpen: true, onClose() {} }));
}

test('checkout follows the selected language before an order is created', () => {
  const en = render('en');
  assert.match(en, /lang="en"/);
  assert.match(en, /1 Month Pass/);
  assert.match(en, /Create order \/ Show amount due/);
  assert.doesNotMatch(en, /[\u0e00-\u0e7f]/);
  assert.match(render('th'), /สร้างคำสั่งซื้อ \/ แสดงยอดจริง/);
});

test('pending checkout localizes the amount, Bangkok deadlines, slip controls and server feedback', () => {
  const en = render('en', pending, 'ตรวจสลิปไม่ผ่าน: ยอดโอนไม่ตรงกับคำสั่งซื้อ');
  assert.match(en, /Amount to transfer ฿999\.90/);
  assert.match(en, /Transfer by 13\/12\/2026, 10:00:00/);
  assert.match(en, /aria-label="1\. Choose a transfer slip"/);
  assert.match(en, /2\. Submit slip and verify payment/);
  assert.match(en, /The slip amount does not match the order/);
  assert.doesNotMatch(en, /[\u0e01-\u0e3a\u0e40-\u0e5b]/);
  assert.match(render('th', pending), /2\. ส่งสลิปและตรวจสอบการชำระเงิน/);
});

test('paid checkout localizes its receipt and account link', () => {
  const en = render('en', { ...pending, status: 'PAID', membershipExpiresAt: '2027-01-13T03:00:00Z' });
  assert.match(en, /Payment successful/);
  assert.match(en, /You earned 49 points/);
  assert.match(en, /View member account/);
  assert.match(render('th', { ...pending, status: 'PAID' }), /ชำระสำเร็จ/);
});
