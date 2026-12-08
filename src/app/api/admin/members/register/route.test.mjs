import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { PGlite } = createRequire(new URL("../../../../../../.local-db/payment-sql-tests/package.json", import.meta.url))("@electric-sql/pglite");
function load(path, imports = {}) {
  const exports = {};
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, require: key => { assert.ok(key in imports, key); return imports[key]; },
    process: { env: { DATABASE_URL: "OFFLINE" } }, Buffer, URL,
  });
  return exports;
}
const authPath = "../../../../../lib/auth/";
const payload = () => ({ phone: "+66 81 234 5678", profile: {
  fullName: " Example Customer ", password: "Synthetic Password 123", gender: "OTHER", birthDay: 29, birthMonth: 2,
} });
const url = "https://offline.invalid/api/admin/members/register";
const request = (body = payload(), origin = "https://offline.invalid") => new Request(url, {
  method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body),
});
function harness(query = async () => []) {
  const { POST } = load("./route.ts", {
    "@neondatabase/serverless": { neon: () => (parts, ...values) => {
      assert.ok(!values.includes(payload().profile.password));
      return query(parts.reduce((text, part, i) => text + (i ? `$${i}` : "") + part, ""), values);
    } },
    "@/lib/auth/http": load(authPath + "http.ts", { "server-only": {}, "next/server": { NextResponse: { json: Response.json } } }),
    "@/lib/auth/policy": load(authPath + "policy.ts"),
    "@/lib/auth/registration": load(authPath + "registration.ts", { zod: require("zod") }),
    "@/lib/auth/password": { hashPassword: async () => { harnessState.hashes++; return "synthetic-hash"; }, PasswordWorkLimitError: class extends Error {} },
    "@/lib/auth/server": { getCurrentSession: async () => harnessState.current },
  });
  const harnessState = { POST, hashes: 0, current: { member: { id: 1, role: "ADMIN" }, session: { id: 1, mode: "NORMAL" } } };
  return harnessState;
}

test("rejects cross-origin, unsigned, kiosk, MEMBER and invalid registration before hashing", async () => {
  const h = harness(async () => assert.fail("unauthorized database write"));
  assert.equal((await h.POST(request(payload(), "https://other.invalid"))).status, 403);
  assert.equal((await h.POST(request({ ...payload(), role: "OWNER" }))).status, 400);
  const invalid = payload();
  invalid.profile.birthDay = 30;
  assert.equal((await h.POST(request(invalid))).status, 400);
  h.current.member.role = "MEMBER";
  assert.equal((await h.POST(request())).status, 403);
  h.current.session.mode = "KIOSK";
  assert.equal((await h.POST(request())).status, 401);
  h.current = null;
  assert.equal((await h.POST(request())).status, 401);
  assert.equal(h.hashes, 0);
});

test("real SQL: ADMIN and OWNER can only create MEMBERs; safe duplicates and no session changes", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TYPE profile_gender AS ENUM ('MALE','FEMALE','OTHER');
      CREATE TYPE member_role AS ENUM ('MEMBER','ADMIN','OWNER');
      CREATE TYPE member_status AS ENUM ('PENDING','ACTIVE','SUSPENDED');
      CREATE TABLE members (id serial PRIMARY KEY, phone text UNIQUE, password_hash text, full_name text, nickname text,
        gender profile_gender, birth_day int, birth_month int, emergency_name text, emergency_phone text, emergency_relation text,
        member_code text UNIQUE, status member_status, role member_role);
      CREATE TABLE auth_sessions (id serial PRIMARY KEY, member_id int REFERENCES members(id), mode text, expires_at timestamptz, revoked_at timestamptz);
      CREATE TABLE coupons (member_id int REFERENCES members(id), type text, source text, title text, total_quota int, expire_date timestamptz);
      INSERT INTO members (full_name, role, status) VALUES ('Admin', 'ADMIN','ACTIVE'), ('Owner', 'OWNER','ACTIVE');
      INSERT INTO auth_sessions (member_id, mode, expires_at) SELECT id, 'NORMAL', now() + interval '1 hour' FROM members;
    `);
    const h = harness(async (sql, values) => (await db.query(sql, values)).rows);
    const customer = payload();
    customer.profile.role = "OWNER";
    const first = await h.POST(request(customer));
    assert.equal(first.status, 201);
    assert.equal(first.headers.get("set-cookie"), null);
    assert.deepEqual(await first.json(), { memberCode: "BLU-3" });
    assert.equal((await h.POST(request(customer))).status, 409);
    h.current = { member: { id: 2, role: "OWNER" }, session: { id: 2, mode: "NORMAL" } };
    assert.equal((await h.POST(request({ ...customer, phone: "0822345678" }))).status, 201);
    await db.exec("UPDATE auth_sessions SET revoked_at = now() WHERE id = 2");
    assert.equal((await h.POST(request({ ...customer, phone: "0832345678" }))).status, 403);
    const { rows } = await db.query("SELECT phone, full_name, role, status, password_hash FROM members WHERE phone IS NOT NULL ORDER BY id");
    assert.deepEqual(rows, ["0812345678", "0822345678"].map(phone => ({ phone, full_name: "Example Customer", role: "MEMBER", status: "PENDING", password_hash: "synthetic-hash" })));
    assert.equal((await db.query("SELECT * FROM auth_sessions")).rows.length, 2);
    assert.equal((await db.query("SELECT * FROM coupons WHERE source = 'WELCOME_REGISTRATION'")).rows.length, 2);
  } finally { await db.close(); }
});
