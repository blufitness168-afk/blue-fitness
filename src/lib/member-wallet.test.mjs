import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
function load(relative, dependencies) {
  const exports = {};
  const text = fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
  const source = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(source, { exports, require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name), Date, Error, console });
  return exports.default;
}
const coupon = { id: 27, title: 'เข้าฟรี 1 ครั้ง', status: 'AVAILABLE', totalQuota: 1, usedCount: 0, expired: false, expiresAt: '2026-11-21T12:31:44.662Z' };
function page(member, coupons, staffFreeTerms = []) {
  const reads = [], displayReads = [];
  const Wallet = () => null;
  const component = load('../app/member/page.tsx', {
    'next/navigation': { redirect: path => { throw Error(`redirect:${path}`); } },
    '@/lib/auth/server': { getCurrentMember: async () => member },
    '@/lib/benefits-server': { readWelcomeCoupons: async id => { reads.push(id); return coupons; } },
    '@/lib/staff-free-display-server': { readStaffFreeTerms: async (...args) => { displayReads.push(args); return staffFreeTerms; } },
    './AccountClient': { default: Wallet },
  });
  return { component, reads, displayReads, Wallet };
}
const member = { id: 2, memberCode: 'BLU-2', fullName: 'TEST', phone: '0890000000', avatarUrl: null, role: 'OWNER', birthDay: null, birthMonth: null, createdAt: new Date('2026-10-22T12:31:44.662Z'), status: 'PENDING' };

test('member root page reads genuine welcome coupons for the authenticated member and passes serializable props', async () => {
  const app = page(member, [coupon]);
  const tree = await app.component();
  assert.equal(tree.type, app.Wallet);
  assert.deepEqual(app.reads, [2]);
  assert.equal(tree.props.welcomeCoupons[0], coupon);
  assert.equal(tree.props.identity.memberCode, 'BLU-2');
  assert.equal(tree.props.welcomeCoupons[0].usedCount, 0);
  assert.deepEqual(app.displayReads, []);
});
test('unauthenticated wallet redirects without reading or creating coupons', async () => {
  const app = page(null, [coupon]);
  await assert.rejects(app.component(), /redirect:\/member\/login/);
  assert.deepEqual(app.reads, []);
  assert.deepEqual(app.displayReads, []);
});
test('another authenticated member gets their own empty list, never fallback welcome grants', async () => {
  const app = page({ ...member, id: 3, memberCode: 'BLU-3' }, []);
  const tree = await app.component();
  assert.deepEqual(app.reads, [3]);
  assert.deepEqual(tree.props.welcomeCoupons, []);
});
test('member page passes scoped staff terms without accepting a target or altering coupons', async () => {
  const terms = [{ status: 'SCHEDULED' }];
  const app = page({ ...member, role: 'MEMBER' }, [coupon], terms);
  const tree = await app.component({ searchParams: Promise.resolve({ memberCode: 'BLU-3' }) });
  assert.deepEqual(app.displayReads, [[]]);
  assert.equal(tree.props.staffFreeTerms, terms);
  assert.equal(tree.props.welcomeCoupons[0], coupon);
});
test('welcome UI displays real available, used and expired coupons with the correct redemption controls', () => {
  const Welcome = load('../app/member/benefits/WelcomeCoupons.tsx', { 'next/navigation': { useRouter: () => ({ refresh() {} }) } });
  const render = coupons => renderToStaticMarkup(createElement(Welcome, { coupons }));
  assert.match(render([coupon]), /คูปองต้อนรับจากฐานข้อมูลจริง/);
  assert.match(render([coupon]), /ยืนยันใช้สิทธิ์เข้าฟรี 1 ครั้ง/);
  const used = render([{ ...coupon, usedCount: 1, status: 'USED' }]);
  assert.match(used, /ใช้แล้ว/);
  assert.doesNotMatch(used, /<button/);
  const expired = render([{ ...coupon, expired: true }]);
  assert.match(expired, /หมดอายุ/);
  assert.doesNotMatch(expired, /<button/);
});
test('account shows separate active coupons and warns before activation', () => {
  const Cards = load('../app/member/AccountCoupons.tsx', {
    'next/link': { default: 'a' }, '@/lib/r6-coupon-history': { couponKinds: { GIFT: 'ของขวัญ' } },
  });
  const gift = { ...coupon, type: 'GIFT', title: 'น้ำดื่ม', expiresAt: '2099-01-01T00:00:00Z' };
  const coupons = [gift, { ...gift, id: 28, status: 'PENDING_ACTIVATION' },
    { ...gift, id: 29, usedCount: 1 }, { ...gift, id: 30, expiresAt: '2000-01-01T00:00:00Z' },
    { ...gift, id: 31, type: 'FREE_ENTRY', source: 'WELCOME_REGISTRATION' }];
  const html = renderToStaticMarkup(createElement(Cards, { coupons, loading: false, isEn: false }));
  assert.match(html, /#27/);
  assert.match(html, /#28/);
  assert.doesNotMatch(html, /#29|#30|#31/);
  assert.equal(html.match(/aria-haspopup="dialog"/g)?.length, 1);
  assert.match(html, /กรุณาใช้สิทธิ์ต่อหน้าพนักงานเท่านั้น/);
  const en = renderToStaticMarkup(createElement(Cards, { coupons, loading: false, isEn: true }));
  assert.match(en, /Activate coupon/);
  assert.match(en, /Show this coupon ID to staff/);
});

test('bottom-navigation wallet mounts the same genuine coupon component outside mock-only conditions', () => {
  const source = fs.readFileSync(new URL('../app/member/AccountClient.tsx', import.meta.url), 'utf8');
  assert.match(source, /tab === "coupons"[^]*?<WelcomeCoupons key=\{identity\.id\} coupons=\{welcomeCoupons\}/);
  assert.doesNotMatch(source, /ยังไม่มีคูปองในกระเป๋า/);
});
