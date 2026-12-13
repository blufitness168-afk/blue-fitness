import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const modules = new Map();
function load(name) {
  if (!name.startsWith('./')) return require(name);
  if (modules.has(name)) return modules.get(name);
  const exports = {}; modules.set(name, exports);
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL(`${name}.ts`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, require: load, Buffer, Date, Error, Number });
  return exports;
}
const { satang, quotePackage, validateSlip, validImageSignature, paymentReadiness } = load('./payment-policy');
const receiver = { promptpay: '0973355322', bankCode: '004', bankAccount: '0528938965', name: 'นาย ณัฐนที รุ่งทองใบสุรีย์' };
const order = { id: 'offline-order', amount_satang: 2000, receiver_snapshot: receiver, created_at: '2026-10-10T11:20:00Z', expires_at: '2026-10-10T11:35:00Z' };
const now = Date.parse('2026-10-10T11:25:00Z');
// Offline reproduction of the user-reported v2 shape, not real settlement evidence.
function slip() { return { success: true, data: { remark: order.id, isDuplicate: false, amountInSlip: 20, amountInOrder: 20, isAmountMatched: true, matchedAccount: { bank: { code: '004' }, bankNumber: '052-8-93896-5', nameTh: 'ณัฐนที รุ่งทองใบสุรีย์' }, rawSlip: { countryCode: 'TH', transRef: 'KSA00000000983426085f1c4e', date: '2026-10-10T18:23:28+07:00', amount: { amount: 20, local: { currency: '' } }, receiver: { bank: { id: '004' }, account: { name: { en: 'MR NATNATEE R' }, bank: { type: 'BANKAC', account: 'XXXXX3896X' } } } } } }; }
test('integer satang rejects precision, exponent, negatives and nonnumeric values', () => {
  assert.equal(satang('900.01'), 90001);
  for (const x of [NaN, Infinity, -1, '1e2', '900.001', '', null, {}, '21474836.48']) assert.throws(() => satang(x));
});
test('server base quote uses catalog and rejects local promos, inactive packages and zero totals', () => {
  const quote = quotePackage(2, '   ', now);
  assert.equal(quote.package.id, 2);
  assert.equal(quote.subtotalSatang, 90000);
  assert.equal(quote.amountSatang, 90000);
  assert.equal(quote.discountSatang, 0);
  assert.equal(quote.pointsEarned, 45);
  assert.equal(quote.promo, null);
  assert.equal(quotePackage(10, '', now).amountSatang, 840000);
  for (const code of [' blu100 ', 'BLU100', 'FITNESS10', 'EXPIRED', 'UNKNOWN']) {
    assert.throws(() => quotePackage(2, code, now), /ต้องตรวจโค้ดส่วนลดผ่านระบบชำระเงินจริง/);
  }
  for (const id of [100, 0, -1, 2.5]) assert.throws(() => quotePackage(id, '', now));
  const data = load('./mock-data'), promo = data.mockPromoCodes.find(p => p.code === 'BLU100');
  const previous = promo.discountValue;
  try {
    promo.discountValue = 900;
    assert.throws(() => quotePackage(2, 'BLU100', now));
    assert.equal(quotePackage(2, '', now).amountSatang, 90000);
  } finally { promo.discountValue = previous; }
  const pkg = data.mockPackages.find(p => p.id === 2);
  const original = { ...pkg };
  assert.notEqual(quote.package, pkg);
  try {
    pkg.isActive = false;
    assert.throws(() => quotePackage(2, '', now));
    pkg.isActive = true;
    for (const price of [0, -1, 900.001]) {
      pkg.price = price;
      assert.throws(() => quotePackage(2, '', now));
    }
  } finally { Object.assign(pkg, original); }
});
test('v2 registered full identity accepts matching mask and truncated raw English name', () => {
  const proof = validateSlip(slip(), order, now);
  assert.equal(proof.receiverEvidence, 'REGISTERED_ACCOUNT_V2');
  assert.equal(proof.providerStrategy, 'EASYSLIP_V2_REGISTERED_ACCOUNT');
  assert.equal(proof.receiverIdentity.bankAccount, receiver.bankAccount);
  assert.equal(proof.receiverIdentity.name, 'ณัฐนที รุ่งทองใบสุรีย์');
    assert.equal(proof.receiverIdentity.expectedName, receiver.name);
  assert.equal(proof.orderId, order.id);
  const s = slip(); s.data.isDuplicate = true;
  assert.ok(validateSlip(s, order, now)); // DB uniqueness decides replay, not this flag.
});
test('null registered match, altered full identity/name/bank and contradictory mask reject', () => {
  for (const change of [
    s => s.data.matchedAccount = null,
    s => s.data.matchedAccount.bankNumber = 'xxx6134',
    s => s.data.matchedAccount.bankNumber = '0528938966',
    s => s.data.matchedAccount.nameTh = 'ชื่อคนอื่น',
    s => s.data.matchedAccount.bank.code = '014',
    s => s.data.rawSlip.receiver.bank.id = '014',
    s => s.data.rawSlip.receiver.account.bank.account = 'XXXXX6134X',
    s => s.data.rawSlip.receiver.account.bank.account = '3896',
    s => s.data.rawSlip.receiver.account.bank.type = 'TOKEN',
  ]) { const s = slip(); change(s); assert.throws(() => validateSlip(s, order, now)); }
  assert.throws(() => validateSlip(slip(), { ...order, receiver_snapshot: { ...receiver, name: 'เปลี่ยนชื่อผู้รับ' } }, now));
});
test('registered bank-account receiver validation supports Bangkok bank code 002 without changing full identity checks', () => {
  const bblOrder = { ...order, receiver_snapshot: { ...receiver, bankCode: '002', bankAccount: '4920276021', name: 'นาย คณิตพงศ์ จิตต์โสภณ' } };
  const proof = slip();
  proof.data.matchedAccount.bank = { code: '002' };
  proof.data.matchedAccount.bankNumber = '492-0-27602-1';
  proof.data.matchedAccount.nameTh = 'คณิตพงศ์ จิตต์โสภณ';
  proof.data.rawSlip.receiver.bank.id = '002';
  proof.data.rawSlip.receiver.account.bank.account = 'XXX-X-X7602-X';
  assert.equal(validateSlip(proof, bblOrder, now).receiverIdentity.bankAccount, '4920276021');
  for (const code of ['004', '006']) {
    const wrong = structuredClone(proof);
    wrong.data.matchedAccount.bank.code = code;
    wrong.data.rawSlip.receiver.bank.id = code;
    assert.throws(() => validateSlip(wrong, bblOrder, now));
  }
});
test('v2 success, transRef, all exact amount fields and domestic currency required', () => {
  for (const change of [
    s => s.success = false, s => delete s.data.rawSlip.transRef,
        
        s => { s.data.rawSlip.amount.local = { currency: 'THB', amount: 19 }; },
    s => s.data.rawSlip.transRef = 'x\n', s => s.data.rawSlip.countryCode = 'US',
    s => s.data.rawSlip.amount.local.currency = 'USD', s => s.data.rawSlip.amount.currency = 'USD',
    s => s.data.currency = 'USD', s => s.data.rawSlip.amount.amount = 19.99,
    s => s.data.amountInSlip = 20.001, s => s.data.amountInOrder = 21,
    s => s.data.isAmountMatched = false,
  ]) { const s = slip(); change(s); assert.throws(() => validateSlip(s, order, now)); }
});
test('EasySlip zero local amount does not override the exact primary amount, including numeric THB currency', () => {
  for (const currency of ['', '764', 764]) {
    const s = slip();
    s.data.rawSlip.amount.local = { amount: 0, currency };
    assert.equal(validateSlip(s, order, now).amountSatang, order.amount_satang);
    s.data.rawSlip.amount.amount = 19;
    assert.throws(() => validateSlip(s, order, now), /ยอดโอนไม่ตรง/);
  }
});

test('ISO 4217 numeric THB code 764 accepts the registered PromptPay shape without receiver bank fields', () => {
  const expected = { ...order, receiver_snapshot: { promptpay: '0890000000', bankCode: '002', bankAccount: '1234567890', name: 'นาย ทดสอบ ระบบ' } };
  for (const currency of ['THB', '764', 764]) {
    const s = slip();
    s.data.matchedAccount = { bank: { code: 'PROMPTPAY' }, bankNumber: '0890000000', nameTh: 'ทดสอบ ระบบ' };
    s.data.rawSlip.receiver = { account: { name: { th: 'นาย ทดสอบ ร' }, proxy: { type: 'MSISDN', account: 'xxx-xxx-0000' } }, merchantId: '' };
    s.data.rawSlip.amount.local = { amount: 20, currency };
    assert.equal(validateSlip(s, expected, now).receiverIdentity.matchingType, 'PROMPTPAY');
    s.data.rawSlip.amount.local.amount = 19;
    assert.throws(() => validateSlip(s, expected, now), /ยอดโอนไม่ตรง/);
    s.data.rawSlip.amount.local = { amount: 20, currency };
    for (const field of [s.data, s.data.rawSlip.amount]) {
      field.currency = currency;
      assert.ok(validateSlip(s, expected, now));
      field.currency = '840';
      assert.throws(() => validateSlip(s, expected, now), /เงินบาท/);
      delete field.currency;
    }
    for (const foreign of ['USD', '840', 840, '978', 978, '0764', null, {}]) {
      s.data.rawSlip.amount.local.currency = foreign;
      assert.throws(() => validateSlip(s, expected, now), /เงินบาท/);
    }
  }
});
test('old transfer, late transfer, future and invalid timestamps reject across orders', () => {
  for (const date of ['2026-10-10T11:18:59Z', '2026-10-10T11:35:01Z', '2026-10-10T11:26:01Z', '2026-10-10 18:23:28', '2026-02-30T03:05:00Z']) {
    const s = slip(); s.data.rawSlip.date = date; assert.throws(() => validateSlip(s, order, now));
  }
  assert.throws(() => validateSlip(slip(), { ...order, id: 'new-order', created_at: '2026-10-10T11:30:00Z' }, now));
});
test('readiness requires explicit v2 strategy and enable flag, never legacy contract', () => {
  for (const env of [{}, { PAYMENT_TRANSFERS_ENABLED: 'true' }, { PAYMENT_TRANSFERS_ENABLED: 'true', PAYMENT_RECEIVER_CONTRACT: 'FULL_V1_CONFIRMED' }, { PAYMENT_PROVIDER_STRATEGY: 'EASYSLIP_V2_REGISTERED_ACCOUNT' }]) assert.equal(paymentReadiness(env).transfersEnabled, false);
  assert.equal(paymentReadiness({ PAYMENT_TRANSFERS_ENABLED: 'true', PAYMENT_PROVIDER_STRATEGY: 'EASYSLIP_V2_REGISTERED_ACCOUNT' }).transfersEnabled, true);
});
test('image signature and MIME must agree', () => {
  assert.ok(validImageSignature('image/png', Buffer.from([137,80,78,71,13,10,26,10])));
  assert.ok(validImageSignature('image/jpeg', Buffer.from([255,216,255])));
  assert.ok(validImageSignature('image/gif', Buffer.from('GIF89a')));
  assert.ok(validImageSignature('image/webp', Buffer.from('RIFF1234WEBP')));
  assert.equal(validImageSignature('image/svg+xml', Buffer.from('<svg>')), false);
  assert.equal(validImageSignature('image/png', Buffer.from([255,216,255])), false);
});
test('migration binds full registered identity, strategy, order and global references', () => {
  const sql = fs.readFileSync(new URL('../db/migrations/20261009_real_package_payments.sql', import.meta.url), 'utf8');
  for (const text of ['REGISTERED_ACCOUNT_V2', 'EASYSLIP_V2_REGISTERED_ACCOUNT', "a.evidence->>'orderId' IS DISTINCT FROM o.id::text", "receiverIdentity'->>'bankAccount' IS DISTINCT FROM", "receiverIdentity'->>'expectedName' IS DISTINCT FROM", 'Verified evidence is immutable', 'Payment order snapshot is immutable', 'ON CONFLICT(trans_ref) DO NOTHING', 'DUPLICATE_TRANS_REF', 'MEMBER_SUSPENDED', "interval '2 minutes'", 'provider_calls<2', "m.role='OWNER'"]) assert.ok(sql.includes(text), text);
});
