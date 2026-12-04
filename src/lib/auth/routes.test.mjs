import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Module } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

function loadRoute(relative, server = {}) {
  const filename = fileURLToPath(new URL(relative, import.meta.url));
  const compiled = ts.transpileModule(readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = new Module(filename);
  loaded.filename = filename;
  loaded.require = name => {
    if (name === "@/lib/auth/http") return {
      readBody: async request => request.body,
      json: (body, status = 200) => ({ body, status, cookieWrites: [], cookies: { set() { throw new Error("OTP must never create a session cookie"); } } }),
    };
    if (name === "node:crypto") return { randomBytes: () => ({ toString: () => "a".repeat(32) }) };
    if (name === "@/lib/auth/policy") return {
      normalizePhone: value => typeof value === "string" && /^0[689]\d{8}$/.test(value) ? value : null,
      validChallengeId: value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value),
      validCode: value => typeof value === "string" && /^\d{6}$/.test(value),
    };
    if (name === "@/lib/auth/server") return server;
    throw new Error(`Unexpected dependency ${name}`);
  };
  loaded._compile(compiled, filename);
  return loaded.exports;
}

test("legacy LOGIN OTP request is permanently closed without sending SMS", async () => {
  const route = loadRoute("../../app/api/auth/request/route.ts");
  assert.equal((await route.POST({ body: { phone: "0891234567" } })).status, 410);
});

test("temporary outage skips signup OTP but blocks password recovery without sending SMS", async () => {
  let sms = 0;
  const server = { registrationOtpBypass: true, sendOtp: async () => { sms++; }, requestRegistration: async () => ({ ticket: "b".repeat(64) }) };
  const signup = loadRoute("../../app/api/auth/register/request/route.ts", server);
  const result = await signup.POST({ body: { phone: "0891234567" } });
  assert.equal(result.status, 202);
  assert.equal(result.body.ticket, "b".repeat(64));
  const password = loadRoute("../../app/api/auth/password/request/route.ts", server);
  for (const purpose of ["PASSWORD_SETUP", "PASSWORD_RESET"]) {
    const response = await password.POST({ body: { phone: "0891234567", purpose } });
    assert.equal(response.status, 503);
    assert.match(response.body.error, /Owner/);
    assert.equal(response.body.ticket, undefined);
  }
  assert.equal(sms, 0);
});

test("OTP verification returns a scoped ticket and never writes a session", async () => {
  for (const purpose of ["REGISTER", "PASSWORD_SETUP", "PASSWORD_RESET"]) {
    const route = loadRoute("../../app/api/auth/verify/route.ts", { verifyOtp: async () => ({ purpose, ticket: "b".repeat(64) }) });
    const response = await route.POST({ body: { challengeId: "a".repeat(32), code: "123456" } });
    assert.equal(response.status, 200);
    assert.equal(response.body.purpose, purpose);
    assert.equal(response.body.ticket, "b".repeat(64));
    assert.deepEqual(response.cookieWrites, []);
  }
});

test("OTP verification rejects malformed, consumed or expired challenges", async () => {
  let calls = 0;
  const route = loadRoute("../../app/api/auth/verify/route.ts", { verifyOtp: async () => { calls++; return null; } });
  assert.equal((await route.POST({ body: { challengeId: "bad", code: "123456" } })).status, 400);
  assert.equal(calls, 0);
  assert.equal((await route.POST({ body: { challengeId: "a".repeat(32), code: "123456" } })).status, 401);
  assert.equal(calls, 1);
});
