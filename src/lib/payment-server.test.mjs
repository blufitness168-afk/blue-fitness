import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url);
const code = name => ts.transpileModule(fs.readFileSync(new URL(`./${name}.ts`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const orderId = '3c1f10a6-55de-4ad1-b8bc-37bded452778';
const receiver = { promptpay: '0973355322', bankCode: '004', bankAccount: '0528938965', name: 'ชื่อผู้รับทดสอบ' };
function setup({ authenticated = true, masked = false, timeout = false, failFinalize = false, status = 200, transfersEnabled = true, role = 'MEMBER', terminalReason = null, currency = '' } = {}) {
  const modules = new Map(), calls = [], queries = [];
  const state = { order: { id: orderId, member_id: 1, package_snapshot: { id: 2, name: 'BLU 30 วัน', durationDays: 30 }, receiver_snapshot: receiver, amount_satang: 90000, subtotal_satang: 90000, discount_satang: 0, created_at: new Date(Date.now() - 300000).toISOString(), expires_at: new Date(Date.now() + 600000).toISOString(), upload_deadline: new Date(Date.now() + 2400000).toISOString(), status: 'PENDING', points_earned: 45 }, attempt: null, benefits: 0, failFinalize };
  const execute = async (parts, ...values) => {
    const text = parts.join('?'); queries.push({ text, values });
    if (text.includes('FOR SHARE OF m, s')) return state.invalidSession ? [] : [{ member_id: 1 }];
    if (text.includes('FOR UPDATE OF o')) return state.invalidSession || state.order.member_id !== values[1] || state.order.id !== values[0] ? [] : [{ ...state.order }];
    if (text.includes("rejection_reason = 'CUSTOMER_CANCELLED'")) {
      if (state.invalidSession || state.order.member_id !== values[1] || state.order.id !== values[0] || state.attempt) return [];
      if (text.startsWith('UPDATE')) {
        if (state.order.status !== 'PENDING') return [];
        state.order.status = 'REJECTED'; state.order.rejection_reason = 'CUSTOMER_CANCELLED';
      }
      return state.order.status === 'REJECTED' && state.order.rejection_reason === 'CUSTOMER_CANCELLED' ? [{ ...state.order }] : [];
    }
    if (text.includes('r6_checkout_coupon_options')) return [{ coupons: state.couponOptions ?? [] }];
    if (text.includes('real_benefits_admin_action')) return [{ result: { id: 17, campaign_code: 'POINTS17', privateField: 'hidden' } }];
    if (text.includes('create_catalog_package_payment_order') || text.includes('r6_create_checkout_coupon_order')) {
          if (state.couponError) throw Object.assign(Error('Private database detail'), { code: state.couponError });
          if (state.staleCatalog) throw Error('Stale catalog version');
          if (state.staffTerm) throw Object.assign(Error('Private database detail'), { code: 'P4F01' });
          return [state.order];
        }
    if (text.includes('prepare_owner_payment_currency_recheck') || text.includes('prepare_owner_payment_recheck')) { state.recheckPrepared = true; return [{ id: 'offline-attempt' }]; }
    if (text.includes('FROM package_payment_resolution_audit')) return state.recheckPrepared ? [{ id: 'offline-audit' }] : [];
    if (text.includes('reject_unresolved_package_payment')) { state.order.status = 'REJECTED'; state.order.rejection_reason = 'OWNER_RECONCILED_REJECTION'; state.audit = (state.audit ?? 0) + 1; return [state.order]; }
    if (text.includes('SELECT o.* FROM public.package_payment_orders')) return [state.order];
    if (text.includes('claim_owner_pending_payment')) {
      if (state.recoveryNoClaim) return [];
      if (state.attempt?.state === 'VERIFIED') return [state.attempt];
      if (state.attempt?.provider_calls === 2) return [];
      state.attempt = { id: 'offline-attempt', state: 'PROCESSING', lease_token: values[3], provider_calls: 2 };
      return [state.attempt];
    }
    if (text.includes('claim_package_payment_attempt')) {
      if (state.attempt) return [state.attempt];
      if (Date.parse(state.order.upload_deadline) <= Date.now()) throw Error('Upload deadline elapsed');
      state.attempt = { id: values[3], lease_token: values[3], state: 'PROCESSING', provider_calls: 1 };
      return [state.attempt];
    }
    if (text.includes("SET state = 'UNKNOWN'")) { state.attempt.state = 'UNKNOWN'; return []; }
    if (text.includes("SET state = 'REJECTED'")) { state.attempt.state = 'REJECTED'; return []; }
    if (text.includes("SET state = 'VERIFIED'")) { state.attempt.state = 'VERIFIED'; state.attempt.evidence = JSON.parse(values[0]); return [{ id: state.attempt.id }]; }
    if (text.includes('finalize_package_payment')) {
      if (state.failFinalize) { state.failFinalize = false; throw Error('DB connection lost'); }
      if (terminalReason) { state.attempt.state = 'REJECTED'; state.order.status = 'REJECTED'; state.order.rejection_reason = terminalReason; return [state.order]; }
      if (state.order.status !== 'PAID') { state.benefits++; state.order.status = 'PAID'; state.order.paid_at = state.attempt.evidence.paidAt; state.order.membership_expires_at = new Date(Date.now() + 30 * 86400000).toISOString(); }
      return [state.order];
    }
    if (text.includes('to_regclass')) return [state.schema ?? {}];
    if (text.includes('r4_online_private.active_paid_orders')) return [state.snapshot];
    if (text.includes('FROM package_payment_orders')) return [state.order];
    if (text.includes('FROM package_payment_attempts')) return state.attempt ? [state.attempt] : [];
    throw Error('Unexpected SQL');
  };
  // Neon queries are lazy: transaction must execute them sequentially, not at construction.
  const sql = (parts, ...values) => ({ parts, values, then: (resolve, reject) => execute(parts, ...values).then(resolve, reject) });
  sql.transaction = async (statements, options) => {
    state.transactions = (state.transactions ?? 0) + 1;
    state.transactionOptions = options;
    if (state.failTransaction) throw Error('Offline transaction failure');
    const results = [];
    for (const statement of statements) {
      if (statement.parts.join('?').startsWith('UPDATE') && state.claimWhileWaiting) state.attempt = { state: 'PROCESSING' };
      results.push(await statement);
    }
    return results;
  };
  const globals = { Buffer, Request, Response, File, FormData, URL, AbortSignal, Date, Error, setTimeout, clearTimeout, Uint8Array, process: { env: { DATABASE_URL: 'offline', EASYSLIP_API_KEY: 'offline-secret', PAYMENT_PROMPTPAY_MOBILE: receiver.promptpay, PAYMENT_RECEIVER_BANK_CODE: '004', PAYMENT_RECEIVER_BANK_ACCOUNT: receiver.bankAccount, PAYMENT_RECEIVER_NAME: receiver.name, PAYMENT_TRANSFERS_ENABLED: transfersEnabled ? 'true' : 'false', PAYMENT_PROVIDER_STRATEGY: 'EASYSLIP_V2_REGISTERED_ACCOUNT', EASYSLIP_PAYMENT_V2_API_KEY: 'offline-payment-v2-secret' } } };
  function load(name) {
    if (name === 'server-only') return {};
    if (name === '@neondatabase/serverless') return { neon: () => sql };
    if (name === 'next/headers') return { cookies: async () => ({ get: () => ({ value: 'a'.repeat(64) }) }) };
    if (name === './auth/server') return { SESSION_COOKIE: 'blu_session', getCurrentMember: async () => authenticated ? { id: 1, memberCode: 'BLU-1', status: 'ACTIVE', points: 0, role } : null };
    if (name === './auth/http') return { json: (body, status = 200) => Response.json(body, { status }), sameOrigin: request => !request.headers.get('origin') || request.headers.get('origin') === new URL(request.url).origin };
    if (!name.startsWith('./')) return require(name);
    if (!modules.has(name)) {
      const exports = {}; modules.set(name, exports);
      vm.runInNewContext(code(name.slice(2)), { ...globals, exports, require: load, fetch: async (url, init) => {
        calls.push({ url, init });
        if (timeout) throw Error('timeout');
        return Response.json({ success: true, data: { remark: state.providerRemark ?? orderId, isDuplicate: false, amountInOrder: 900, amountInSlip: 900, isAmountMatched: true, matchedAccount: masked ? null : { bank: { code: '004' }, bankNumber: receiver.bankAccount, nameTh: receiver.name }, rawSlip: { transRef: 'OFFLINE-REF', date: state.providerPaidAt ?? new Date().toISOString(), countryCode: 'TH', amount: { amount: 900, local: { amount: 900, currency } }, receiver: { bank: { id: '004' }, account: { bank: { type: 'BANKAC', account: 'XXXXX3896X' }, name: { en: 'MR NATNATEE R' } } } } } }, { status });
      } });
    }
    return modules.get(name);
  }
  return { ...load('./payment-server'), calls, queries, state, load, env: globals.process.env };
}
function upload({ spoof = false, reconcile = false, extra = false } = {}) {
  const form = new FormData();
  form.append('file', new File([spoof ? 'not a png' : Buffer.from([137,80,78,71,13,10,26,10,1,2,3])], 'user-private-filename.png', { type: 'image/png' }));
  if (reconcile) form.append('reconcile', 'true');
  if (extra) form.append('amount', '1');
  return new Request('https://local/api/payments/verify', { method: 'POST', body: form });
}
function recoveryUpload() {
  const form = new FormData();
  form.append('file', new File([Buffer.from([137,80,78,71,13,10,26,10,1])], 'fixture.png', { type: 'image/png' }));
  form.append('confirmed', 'true');
  return new Request('https://local/api/admin/payments/recover', { method: 'POST', body: form });
}

test('Owner pending recovery checks authorization and rollout before using a provider call', async () => {
  const admin = setup({ role: 'ADMIN' });
  admin.env.ENABLE_OWNER_ORDER_RECOVERY = 'true';
  assert.equal((await admin.recoverOwnerPendingOrder(recoveryUpload(), orderId)).status, 403);
  assert.equal(admin.calls.length, 0);
  const owner = setup({ role: 'OWNER' });
  assert.equal((await owner.recoverOwnerPendingOrder(recoveryUpload(), orderId)).status, 503);
  owner.env.ENABLE_OWNER_ORDER_RECOVERY = 'true';
  owner.state.recoveryNoClaim = true;
  assert.equal((await owner.recoverOwnerPendingOrder(recoveryUpload(), orderId)).status, 409);
  assert.equal(owner.calls.length, 0);
});

test('Owner recovery uses the target member and can finish persisted evidence without a third call', async () => {
  const owner = setup({ role: 'OWNER', failFinalize: true });
  owner.env.ENABLE_OWNER_ORDER_RECOVERY = 'true';
  owner.state.order.member_id = 102;
  assert.equal((await owner.recoverOwnerPendingOrder(recoveryUpload(), orderId)).status, 503);
  assert.equal(owner.state.attempt.state, 'VERIFIED');
  const result = await owner.recoverOwnerPendingOrder(recoveryUpload(), orderId);
  assert.deepEqual(await result.json(), { status: 'PAID' });
  assert.equal(owner.calls.length, 1);
  assert.equal(owner.state.benefits, 1);
  assert.ok(owner.queries.filter(q => q.text.includes('finalize_package_payment')).every(q => q.values[1] === 102));
});

test('unauthenticated and cross-origin requests never consume quota', async () => {
  const app = setup({ authenticated: false }); assert.equal((await app.verifyOrder(upload(), orderId)).status, 401); assert.equal(app.calls.length, 0);
  const other = setup(); const req = upload(); req.headers.set('origin', 'https://evil'); assert.equal((await other.verifyOrder(req, orderId)).status, 403); assert.equal(other.calls.length, 0);
});
test('client price, unknown fields, invalid UUID and forged signature are rejected', async () => {
  const app = setup();
  const req = new Request('https://local/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packageId: 2, catalogVersion: 7, requestKey: randomUUID(), amount: 1 }) });
  assert.equal((await app.createOrder(req)).status, 400);
  assert.equal((await app.verifyOrder(upload(), 'invalid')).status, 404);
  assert.equal((await app.verifyOrder(upload({ spoof: true }), orderId)).status, 400);
  assert.equal((await app.verifyOrder(upload({ extra: true }), orderId)).status, 400);
  assert.equal(app.calls.length, 0);
});
test('staff term blocks online checkout with a contact-staff message and no payment details', async () => {
  const app = setup();
  app.state.staffTerm = true;
  const response = await app.createOrder(new Request('https://local/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packageId: 2, catalogVersion: 7, requestKey: randomUUID() }) }));
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['code', 'error']);
  assert.equal(body.code, 'STAFF_TERM_PURCHASE_BLOCKED');
  assert.match(body.error, /ติดต่อเจ้าหน้าที่/);
  assert.equal(app.calls.length, 0);
});
test('order creation sends catalog identity and normalized promo only; response uses DB amounts and points', async () => {
  const app = setup();
  // Only the DB resolves amounts and benefits; the request supplies catalog identity.
  Object.assign(app.state.order, { amount_satang: 80000, discount_satang: 10000, points_earned: 40 });
  const requestKey = randomUUID();
  const req = new Request('https://local/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packageId: 2, catalogVersion: 7, promoCode: ' blu100 ', requestKey }) });
  const response = await app.createOrder(req);
  assert.equal(response.status, 201);
  const query = app.queries.find(q => q.text.includes('create_catalog_package_payment_order'));
    assert.ok(query);
  const quote = JSON.parse(query.values[4]);
  assert.deepEqual(quote, { package: { id: 2, catalogVersion: 7 }, promo: { code: 'BLU100' } });
  assert.equal(query.values[1], 1);
  assert.match(query.values[2], /^[a-f0-9]{64}$/);
  assert.notEqual(query.values[2], 'a'.repeat(64));
  assert.equal(query.values[3], requestKey);
  assert.deepEqual(JSON.parse(query.values[5]), receiver);
  const { order } = await response.json();
  assert.equal(order.amountSatang, 80000);
  assert.equal(order.subtotalSatang, 90000);
  assert.equal(order.discountSatang, 10000);
  assert.equal(order.pointsEarned, 40);
  assert.equal(order.status, 'PENDING');
  assert.equal(order.qrPayload, app.load('./promptpay').generatePromptPayPayload(receiver.promptpay, 800));
  assert.equal(app.calls.length, 0);
  assert.equal(app.state.benefits, 0);
});
test('checkout coupon is rollout-gated, mutually exclusive, and sent as an ID to a dedicated SQL entry point', async () => {
  const app = setup();
  const requestKey = randomUUID();
  const create = fields => app.createOrder(new Request('https://local/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packageId: 2, catalogVersion: 7, requestKey, ...fields }) }));
  assert.equal((await create({ checkoutCouponId: 7 })).status, 503);
  app.env.R6_CHECKOUT_COUPONS_ENABLED = 'true';
  assert.equal((await create({ checkoutCouponId: 7, promoCode: 'PROMO' })).status, 400);
  assert.equal((await create({ checkoutCouponId: '7' })).status, 400);
  assert.equal((await create({ checkoutCouponId: 7, checkoutValue: 100 })).status, 400);
  assert.equal(app.queries.length, 0);
  Object.assign(app.state.order, { points_earned: 75, checkout_coupon_points: 30, checkout_coupon_snapshot: { kind: 'POINTS', title: 'Bonus', definitionId: 7 } });
  const response = await create({ checkoutCouponId: 7 });
  assert.equal(response.status, 201);
  assert.match(app.queries[0].text, /r6_create_checkout_coupon_order/);
  assert.deepEqual(JSON.parse(app.queries[0].values[4]), { package: { id: 2, catalogVersion: 7 }, promo: null, checkoutCouponId: 7 });
  const { order } = await response.json();
  assert.deepEqual(order.checkoutCoupon, { kind: 'POINTS', title: 'Bonus', points: 30 });
  assert.equal(order.pointsEarned, 75);
  app.state.couponError = '42883';
  assert.equal((await create({ checkoutCouponId: 7 })).status, 409);
  assert.ok(app.queries.every(query => !query.text.includes('create_catalog_package_payment_order')));
  assert.equal(app.calls.length, 0);
});

test('staff checkout campaign API validates roles, units and key before DB and projects only campaign identity', async () => {
  const body = { requestKey: randomUUID(), title: 'Extra points', campaignCode: 'points17', campaignKind: 'POINTS', description: 'Synthetic', usesPerCoupon: 1, perMember: 1, total: 3, activationDurationMinutes: null, expiresAt: '2099-01-01T00:00:00Z', checkoutUnit: 'POINTS', checkoutValue: 15, checkoutCap: 10 };
  const request = fields => new Request('https://local/api/admin/benefits/create-checkout-campaign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, ...fields }) });
  const member = setup();
  member.env.R6_CHECKOUT_COUPONS_ENABLED = 'true';
  assert.equal((await member.load('./r6-checkout-campaign-server').createCheckoutCampaign(request())).status, 403);
  assert.equal(member.queries.length, 0);
  const admin = setup({ role: 'ADMIN' });
  const create = admin.load('./r6-checkout-campaign-server').createCheckoutCampaign;
  assert.equal((await create(request())).status, 503);
  admin.env.R6_CHECKOUT_COUPONS_ENABLED = 'true';
  assert.equal((await create(request({ checkoutUnit: 'PERCENT' }))).status, 400);
  assert.equal(admin.queries.length, 0);
  const response = await create(request());
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { data: { id: 17, code: 'POINTS17' } });
  assert.equal(admin.queries[0].values[1], body.requestKey);
  assert.equal(JSON.parse(admin.queries[0].values[2]).bonusDays, 0);
  assert.equal(admin.calls.length, 0);
});

test('missing catalog version rejects before SQL and stale catalog returns actionable 409', async () => {
  const app = setup();
  const request = body => new Request('https://local/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await app.createOrder(request({ packageId: 2, requestKey: randomUUID() }))).status, 400);
  assert.equal(app.queries.length, 0);
  app.state.staleCatalog = true;
  const response = await app.createOrder(request({ packageId: 2, catalogVersion: 7, requestKey: randomUUID() }));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'PACKAGE_CATALOG_CHANGED');
  assert.equal(app.queries.length, 1);
  assert.equal(app.calls.length, 0);
  assert.equal(app.state.benefits, 0);
});
test('exact v2 image FormData + timeout, no private filename/raw data exposed; replay does not credit twice', async () => {
  const app = setup(); const result = await (await app.verifyOrder(upload(), orderId)).json();
  assert.equal(result.order.status, 'PAID'); assert.equal(app.state.benefits, 1);
  assert.equal(app.calls[0].url, 'https://api.easyslip.com/v2/verify/bank');
  assert.equal(app.calls[0].init.body.get('image').name, 'slip.png');
  assert.equal(app.calls[0].init.body.get('file'), null);
  assert.equal(app.calls[0].init.body.get('checkDuplicate'), 'true');
  assert.equal(app.calls[0].init.body.get('matchAccount'), 'true');
  assert.equal(app.calls[0].init.body.get('matchAmount'), '900.00');
  assert.equal(app.calls[0].init.body.get('remark'), orderId);
  assert.equal(app.calls[0].init.headers.Authorization, 'Bearer offline-payment-v2-secret');
  assert.ok(app.calls[0].init.signal); assert.equal(app.calls[0].init.redirect, 'error');
  assert.equal((await app.verifyOrder(upload(), orderId)).status, 200);
  assert.equal(app.calls.length, 1); assert.equal(app.state.benefits, 1);
  assert.doesNotMatch(JSON.stringify(result), /offline-secret|user-private-filename|sender|payload/);
});
test('provider ISO 4217 THB currency code 764 reaches settlement and replay without extra provider calls', async () => {
  for (const currency of ['764', 764]) {
    const app = setup({ currency });
    const response = await app.verifyOrder(upload(), orderId);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).order.status, 'PAID');
    assert.equal(app.state.benefits, 1);
    assert.equal((await app.verifyOrder(upload(), orderId)).status, 200);
    assert.equal(app.calls.length, 1);
    assert.equal(app.state.benefits, 1);
  }
});
test('masked receiver without registered account match never credits member', async () => {
  const app = setup({ masked: true });
  const first = await app.verifyOrder(upload(), orderId);
  assert.equal(first.status, 422);
  assert.match((await first.json()).error, /ตรวจสลิปไม่ผ่าน: ธนาคารผู้รับไม่ตรง.*อย่าโอนซ้ำ/);
  assert.equal(app.state.benefits, 0); assert.equal(app.state.attempt.state, 'REJECTED');
  const repeated = await app.verifyOrder(upload(), orderId);
  assert.equal(repeated.status, 422);
  assert.match((await repeated.json()).error, /เคยตรวจไม่ผ่าน.*แจ้งเลขคำสั่งซื้อ/);
  assert.equal(app.calls.length, 1);
});
test('cached remark is not order binding; server evidence binds owned request', async () => {
  const app = setup(); app.state.providerRemark = 'another-order';
  assert.equal((await app.verifyOrder(upload(), orderId)).status, 200);
  assert.equal(app.state.attempt.evidence.orderId, orderId);
  assert.equal(app.state.benefits, 1);
});
test('payment v2 requires its dedicated key, never falls back to diagnostics or v1', async () => {
  const app = setup(); app.env.EASYSLIP_PAYMENT_V2_API_KEY = '';
  app.env.EASYSLIP_V2_API_KEY = 'diagnostic-secret';
  assert.equal((await app.verifyOrder(upload(), orderId)).status, 503);
  assert.equal(app.calls.length, 0); assert.equal(app.state.attempt, null);
});
test('currency recovery is explicit owner-only, rejects forged reasons and prepares no credit/provider call', async () => {
  const request = body => new Request('https://local/api/admin/payments/recheck', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  for (const role of ['MEMBER', 'ADMIN']) {
    const app = setup({ role });
    assert.equal((await app.prepareOwnerRecheck(request({ confirmed: true, reason: 'THB_NUMERIC_CURRENCY_FIX' }), orderId)).status, 403);
    assert.equal(app.queries.length, 0);
  }
  const app = setup({ role: 'OWNER' });
  for (const body of [{ confirmed: false, reason: 'THB_NUMERIC_CURRENCY_FIX' }, { confirmed: true, reason: 'MANUAL_PAID' }, { confirmed: true, reason: 'THB_NUMERIC_CURRENCY_FIX', paid: true }])
    assert.equal((await app.prepareOwnerRecheck(request(body), orderId)).status, 400);
  assert.equal((await app.prepareOwnerRecheck(request({ confirmed: true, reason: 'THB_NUMERIC_CURRENCY_FIX' }), orderId)).status, 200);
  assert.equal(app.queries.filter(q => q.text.includes('prepare_owner_payment_currency_recheck')).length, 1);
  assert.equal(app.calls.length, 0);
  assert.equal(app.state.benefits, 0);
  assert.equal(app.state.order.status, 'PENDING');
});
test('owner recovery is advertised on initial payment account load without extra user refresh', async () => {
  const app = setup({ role: 'OWNER' });
  app.state.attempt = { state: 'REJECTED', rejection_reason: 'PROVIDER_VALIDATION_FAILED', provider_calls: 1 };
  assert.equal((await app.paymentAccount()).ownerRecheckAvailable, true);
  app.state.recheckPrepared = true;
  app.state.attempt.state = 'UNKNOWN';
  const prepared = await app.paymentAccount();
  assert.equal(prepared.ownerRecheckAvailable, false);
  assert.equal(prepared.ownerRecheckPrepared, true);
  assert.equal(app.calls.length, 0);
});
test('provider timeout or error remains pending; repeated requests do not consume quota', async () => {
  for (const options of [{ timeout: true }, { status: 500 }]) {
    const app = setup(options); assert.equal((await app.verifyOrder(upload(), orderId)).status, 202);
    assert.equal(app.state.attempt.state, 'UNKNOWN'); assert.equal(app.state.benefits, 0);
    assert.equal((await app.verifyOrder(upload(), orderId)).status, 202); assert.equal(app.calls.length, 1);
  }
});
test('DB failure after verification can reconcile cached evidence without another provider call', async () => {
  const app = setup({ failFinalize: true }); assert.equal((await app.verifyOrder(upload(), orderId)).status, 409);
  assert.equal(app.state.attempt.state, 'VERIFIED'); assert.equal(app.state.benefits, 0);
  assert.equal((await app.verifyOrder(upload(), orderId)).status, 200);
  assert.equal(app.calls.length, 1); assert.equal(app.state.benefits, 1);
});
test('cached VERIFIED evidence can finish with transfers disabled without paid provider calls', async () => {
  const app = setup({ failFinalize: true });
  assert.equal((await app.verifyOrder(upload(), orderId)).status, 409);
  app.env.PAYMENT_TRANSFERS_ENABLED = 'false'; app.env.EASYSLIP_PAYMENT_V2_API_KEY = '';
  assert.equal((await app.verifyOrder(upload(), orderId)).status, 200);
  assert.equal(app.calls.length, 1); assert.equal(app.state.benefits, 1);
});
test('owner-only operations reject staff, unapproved evidence and manual PAID', async () => {
  for (const role of ['MEMBER', 'ADMIN']) {
    const app = setup({ role }); const ops = app.load('./payment-operations');
    assert.equal((await ops.unresolvedPayments()).status, 403);
    const req = new Request('https://local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal((await ops.rejectUnresolvedPayment(req, orderId)).status, 403);
    assert.equal(app.calls.length, 0); assert.equal(app.queries.length, 0);
  }
  const app = setup({ role: 'OWNER' }); const ops = app.load('./payment-operations');
  for (const body of [{ status: 'PAID' }, { reason: 'reason long enough', evidence: { approved: false } }]) {
    const req = new Request('https://local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await ops.rejectUnresolvedPayment(req, orderId)).status, 400);
  }
  const evidence = { source: 'BANK', outcome: 'NO_TRANSFER_CONFIRMED', caseReference: 'OFFLINE-CASE-1', summary: 'Bank confirmed no matching transfer', approved: true };
  const req = new Request('https://local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'Reviewed bank reconciliation report', evidence }) });
  assert.equal((await ops.rejectUnresolvedPayment(req, orderId)).status, 200);
  assert.equal(app.state.order.status, 'REJECTED'); assert.equal(app.state.audit, 1); assert.equal(app.state.benefits, 0); assert.equal(app.calls.length, 0);
});
test('owner diagnostics require explicit read-only confirmation before network requests', async () => {
  const app = setup({ role: 'OWNER' }); const ops = app.load('./payment-operations');
  const req = new Request('https://local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal((await ops.providerDiagnostics(req)).status, 400); assert.equal(app.calls.length, 0);
});
test('simultaneous uploads use one provider claim', async () => {
  const app = setup(); const responses = await Promise.all([app.verifyOrder(upload(), orderId), app.verifyOrder(upload(), orderId)]);
  assert.ok(responses.some(r => r.status === 200)); assert.equal(app.calls.length, 1); assert.equal(app.state.benefits, 1);
});
test('upload grace accepts first image after transfer expiry but rejects late transfers and closed uploads', async () => {
  const app = setup();
  app.state.order.created_at = new Date(Date.now() - 20 * 60000).toISOString();
  app.state.order.expires_at = new Date(Date.now() - 5 * 60000).toISOString();
  app.state.order.upload_deadline = new Date(Date.now() + 25 * 60000).toISOString();
  app.state.providerPaidAt = new Date(Date.now() - 6 * 60000).toISOString();
  const response = await app.verifyOrder(upload(), orderId);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).order.uploadDeadline, app.state.order.upload_deadline);
  const late = setup(); Object.assign(late.state.order, app.state.order, { status: 'PENDING' });
  const lateResponse = await late.verifyOrder(upload(), orderId);
  assert.equal(lateResponse.status, 422);
  assert.match((await lateResponse.json()).error, /เวลาการโอนอยู่นอกช่วงคำสั่งซื้อ/);
  assert.equal(late.state.benefits, 0);
  const closed = setup(); closed.state.order.upload_deadline = new Date(Date.now() - 1000).toISOString();
  const closedResponse = await closed.verifyOrder(upload(), orderId);
  assert.equal(closedResponse.status, 409);
  assert.match((await closedResponse.json()).error, /หมดเวลาส่งสลิปใหม่.*อย่าโอนซ้ำ/);
  assert.equal(closed.calls.length, 0);
});
test('receiver blocker disables creating orders, QR and new provider calls by default', async () => {
  const app = setup({ transfersEnabled: false });
  const req = new Request('https://local/api/payments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packageId: 2, catalogVersion: 7, requestKey: randomUUID() }) });
  assert.equal((await app.createOrder(req)).status, 503);
  assert.equal(app.publicOrder(app.state.order).qrPayload, null);
  assert.equal((await app.verifyOrder(upload(), orderId)).status, 503);
  assert.equal(app.calls.length, 0); assert.equal(app.state.attempt, null);
});
test('definitive duplicate or suspension is terminal, never reported as successful payment', async () => {
  for (const terminalReason of ['DUPLICATE_TRANS_REF', 'MEMBER_SUSPENDED']) {
    const app = setup({ terminalReason }); const result = await app.verifyOrder(upload(), orderId);
    assert.equal(result.status, 422); assert.equal((await result.json()).order.status, 'REJECTED');
    assert.equal(app.state.benefits, 0); assert.equal(app.state.attempt.state, 'REJECTED');
    assert.equal((await app.verifyOrder(upload(), orderId)).status, 422); assert.equal(app.calls.length, 1);
  }
});
test('bounded body rejects actual chunked size without trusting Content-Length', async () => {
  const app = setup();
  const request = new Request('https://local', { method: 'POST', body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(64)); c.enqueue(new Uint8Array(64)); c.close(); } }), duplex: 'half' });
  await assert.rejects(app.boundedBody(request, 100));
});

function cancelRequest(body = { confirmedNotTransferred: true }, headers = {}) {
  return new Request('https://local/api/payments/orders/' + orderId, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
test('cancel rejects unauthenticated, cross-origin, invalid UUID and invalid confirmation before SQL', async () => {
  const anonymous = setup({ authenticated: false });
  assert.equal((await anonymous.cancelOrder(cancelRequest(), orderId)).status, 401);
  const app = setup();
  assert.equal((await app.cancelOrder(cancelRequest(undefined, { origin: 'https://evil' }), orderId)).status, 403);
  assert.equal((await app.cancelOrder(cancelRequest(), 'bad-id')).status, 404);
  for (const body of [{}, { confirmedNotTransferred: false }, { confirmedNotTransferred: 'true' }, { confirmedNotTransferred: true, status: 'PAID' }, '{', ' '.repeat(1025)]) {
    assert.equal((await app.cancelOrder(cancelRequest(body), orderId)).status, 400);
  }
  assert.equal((await app.cancelOrder(cancelRequest(undefined, { 'Content-Type': 'text/plain' }), orderId)).status, 400);
  const chunked = new Request('https://local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array(1025)); c.close(); } }), duplex: 'half' });
  assert.equal((await app.cancelOrder(chunked, orderId)).status, 400);
  assert.equal(app.queries.length, 0); assert.equal(anonymous.queries.length, 0);
});
test('cancel is atomic, uses guarded NORMAL session digest SQL and is idempotent without benefits or provider calls', async () => {
  const app = setup({ transfersEnabled: false });
  const before = { ...app.state.order };
  assert.equal((await app.cancelOrder(cancelRequest(), orderId)).status, 200);
  const response = await app.cancelOrder(cancelRequest(), orderId);
  assert.equal(response.status, 200);
  const { order } = await response.json();
  assert.equal(order.status, 'REJECTED'); assert.equal(order.rejectionReason, 'CUSTOMER_CANCELLED'); assert.equal(order.qrPayload, null);
  assert.deepEqual(app.state.order, { ...before, status: 'REJECTED', rejection_reason: 'CUSTOMER_CANCELLED' });
  assert.equal(app.state.transactions, 2); assert.equal(app.state.transactionOptions.isolationLevel, 'ReadCommitted');
  const [session, lock, update, replay] = app.queries;
  assert.match(session.text, /FOR SHARE OF m, s/); assert.match(lock.text, /FOR UPDATE OF o/);
  for (const query of [session, lock, update, replay]) {
    assert.match(query.text, /mode = 'NORMAL'/); assert.match(query.text, /revoked_at IS NULL/);
    assert.match(query.text, /expires_at > clock_timestamp\(\)/); assert.match(query.text, /status <> 'SUSPENDED'/);
    assert.ok(query.values.includes(1));
    assert.ok(query.values.some(v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) && v !== 'a'.repeat(64)));
  }
  assert.match(update.text, /o.status = 'PENDING'/);
  for (const query of [update, replay]) {
    assert.match(query.text, /NOT EXISTS \(SELECT 1 FROM package_payment_attempts a WHERE a.order_id = o.id\)/);
    assert.doesNotMatch(query.text, /a.state/);
  }
  assert.equal(app.calls.length, 0); assert.equal(app.state.benefits, 0); assert.equal(app.state.attempt, null);
});
test('cancel preserves paid, other rejected, and all attempt states including a claim committed while waiting', async () => {
  for (const status of ['PAID', 'REJECTED']) {
    const app = setup(); Object.assign(app.state.order, { status, rejection_reason: status === 'REJECTED' ? 'OTHER' : null, paid_at: 'preserved' });
    const before = { ...app.state.order };
    assert.equal((await app.cancelOrder(cancelRequest(), orderId)).status, 409);
    assert.deepEqual(app.state.order, before);
  }
  for (const state of ['PROCESSING', 'UNKNOWN', 'VERIFIED', 'REJECTED']) {
    for (const cancelled of [false, true]) {
      const app = setup(); app.state.attempt = { state, evidence: { preserved: true } };
      if (cancelled) Object.assign(app.state.order, { status: 'REJECTED', rejection_reason: 'CUSTOMER_CANCELLED' });
      const before = JSON.stringify(app.state);
      assert.equal((await app.cancelOrder(cancelRequest(), orderId)).status, 409);
      assert.equal(app.state.attempt.evidence.preserved, true);
      assert.equal(JSON.stringify({ ...app.state, transactions: undefined, transactionOptions: undefined }), before);
    }
  }
  const racing = setup(); racing.state.claimWhileWaiting = true;
  assert.equal((await racing.cancelOrder(cancelRequest(), orderId)).status, 409);
  assert.equal(racing.state.order.status, 'PENDING');
});
test('cancel denies invalid SQL session and other members; transaction failure is unavailable', async () => {
  const invalid = setup(); invalid.state.invalidSession = true;
  assert.equal((await invalid.cancelOrder(cancelRequest(), orderId)).status, 401);
  assert.equal(invalid.state.order.status, 'PENDING');
  const other = setup(); other.state.order.member_id = 2;
  assert.equal((await other.cancelOrder(cancelRequest(), orderId)).status, 404);
  assert.equal(other.state.order.status, 'PENDING');
  const failed = setup(); failed.state.failTransaction = true;
  assert.equal((await failed.cancelOrder(cancelRequest(), orderId)).status, 503);
  assert.equal(failed.state.order.status, 'PENDING'); assert.equal(failed.queries.length, 0);
});
test('POST route delegates cancellation with awaited params; installed claim locks the order before inserting attempts', () => {
  const route = fs.readFileSync(new URL('../app/api/payments/orders/[orderId]/route.ts', import.meta.url), 'utf8');
  assert.match(route, /export async function POST/); assert.match(route, /cancelOrder\(request, \(await context.params\).orderId\)/);
  const migration = fs.readFileSync(new URL('../db/migrations/20261010_payment_promptpay.sql', import.meta.url), 'utf8');
  const claim = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION claim_package_payment_attempt'), migration.indexOf('CREATE OR REPLACE FUNCTION finalize_package_payment'));
  assert.match(claim, /SELECT \* INTO o FROM package_payment_orders WHERE id=p_order AND member_id=p_member FOR UPDATE/);
  assert.ok(claim.indexOf('FOR UPDATE') < claim.indexOf('INSERT INTO package_payment_attempts'));
  assert.match(claim, /IF o.status<>'PENDING' THEN RAISE EXCEPTION/);
});

test('account selects active package separately and keeps cancelled PAID history; absent schema keeps legacy behavior', async () => {
  const app = setup();
  const order = app.state.order;
  order.status = 'PAID';
  const baseline = await app.paymentAccount();
  assert.equal(baseline.package.name, order.package_snapshot.name);
  assert.equal(app.queries.length, 1);
  app.env.ENABLE_ONLINE_CANCELLATION_READS = 'true';
  app.state.schema = { history: false, active: false, points: false, cutover: false };
  assert.deepEqual(await app.paymentAccount(), baseline);
  app.state.schema.history = true;
  assert.equal((await app.getPaymentAccount()).status, 503);
  app.state.schema = { history: true, active: true, points: true, cutover: true };
  const cancelled_at = '2026-11-26T02:00:00+00:00';
  app.state.snapshot = { status: 'PENDING', expire_date: null, points: 2, package: null,
    orders: [{ ...order, cancelled_at, refund_satang: order.amount_satang }] };
  const account = await app.paymentAccount();
  assert.equal(account.package, null);
  assert.equal(account.status, 'PENDING');
  assert.equal(account.points, 2);
  assert.equal(account.purchases[0].status, 'PAID');
  assert.equal(account.purchases[0].cancelledAt, cancelled_at);
  assert.equal(account.purchases[0].refundSatang, order.amount_satang);
  assert.match(app.queries.at(-1).text, /active_paid_orders[\s\S]+LEFT JOIN r4_online_private.cancellations/);
  assert.deepEqual(app.queries.at(-1).values, [1]);
  assert.equal(app.calls.length, 0);
});
