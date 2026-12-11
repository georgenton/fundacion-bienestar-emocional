// Synthetic staging check: a disabled account cannot obtain a new provider
// session, and the response does not reveal whether the password was right.
// Runs inside the active API container via staging-api-exec.sh.
import { randomBytes, randomUUID } from "node:crypto";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { loadConfig } from "@fbe/config";
import * as database from "@fbe/database";
const prisma = database.foundationOperationalClient?.() ?? database.prisma;
import { getAuth, getEnrollmentAuth, closeAuthPool } from "./apps/api/dist/auth/auth.js";

const config = loadConfig();
if (!config.syntheticDataOnly || config.allowSyntheticSeed || config.appEnv !== "production") throw Error("SYNTHETIC_GUARD");
const origin = new URL(config.webOrigin).origin;
const api = new URL(config.authUrl).origin;
const id = randomUUID().slice(0, 8);
const created = [];
const cookies = headers => headers.getSetCookie().map(cookie => cookie.split(";", 1)[0]).join("; ");
function assert(condition, code) { if (!condition) throw Error(code); }
const raw = (path, method, body, cookie) => fetch(api + "/api/" + path, { method,
  headers: { origin, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000) });

async function staff(role) {
  const email = `fbe-sesion-${role.toLowerCase()}-${id}-${created.length + 1}@example.test`;
  const password = "FBE!Synthetic-" + randomBytes(24).toString("base64url");
  const identity = await getEnrollmentAuth().api.signUpEmail({ body: { email, name: `FBE prueba de sesión ${role} ${id}`, password } });
  const account = await prisma.$transaction(async db => {
    const person = await db.person.create({ data: { displayName: `FBE prueba de sesión ${role} ${id}`, contactEmail: email, synthetic: true } });
    const roleRecord = await db.role.findUniqueOrThrow({ where: { code: role } });
    return db.userAccount.create({ data: { authUserId: identity.user.id, personId: person.id, status: "ACTIVE", mfaRequired: true,
      roles: { create: { roleId: roleRecord.id } } } });
  });
  created.push({ id: account.id, authUserId: identity.user.id });
  const auth = getAuth();
  const headers = new Headers({ host: new URL(api).host, origin });
  const login = await auth.api.signInEmail({ returnHeaders: true, headers, body: { email, password, rememberMe: false } });
  headers.set("cookie", cookies(login.headers));
  const factor = await auth.api.enableTwoFactor({ returnHeaders: true, headers, body: { password, method: "totp" } });
  const secret = new URL(factor.response.totpURI).searchParams.get("secret");
  const code = await createOTP(base32.decode(secret)).totp();
  const verified = await auth.api.verifyTOTP({ returnHeaders: true, headers, body: { code, trustDevice: false } });
  return { ...account, email, password, cookie: cookies(verified.headers) };
}

let phase = "accounts";
try {
  const administrator = await staff("OPERATIONS_ADMIN");
  const target = await staff("PROFESSIONAL");
  assert((await raw("me", "GET", undefined, target.cookie)).status === 200, "TARGET_ACTIVE");
  phase = "disable";
  const disabled = await raw("accounts/" + target.id + "/disable", "POST", {}, administrator.cookie);
  assert([200, 201].includes(disabled.status), "DISABLE_" + disabled.status);
  assert((await raw("me", "GET", undefined, target.cookie)).status === 401, "OPEN_SESSION_NOT_REVOKED");
  phase = "sign_in";
  const results = [];
  for (const password of [target.password, target.password + "-wrong"]) {
    const response = await raw("auth/sign-in/email", "POST", { email: target.email, password });
    const body = await response.json().catch(() => ({}));
    results.push({ status: response.status, code: body.code, cookie: response.headers.getSetCookie().length });
  }
  assert(results.every(r => r.status === 401 && r.code === "INVALID_EMAIL_OR_PASSWORD" && r.cookie === 0), "DISABLED_SIGN_IN_" + results.map(r => r.status).join("_"));
  const sessions = await prisma.authSession.count({ where: { userId: created[1].authUserId } });
  assert(sessions === 0, "SESSION_CREATED");
  console.log("check=disabled_account_sign_in result=ok open_session=401 correct_password=401 wrong_password=401 same_code=INVALID_EMAIL_OR_PASSWORD cookies=0 sessions=0");
  console.log("FBE_DISABLED_SIGNIN_CHECK=passed");
} catch (error) {
  const reason = typeof error?.message === "string" && /^[a-z0-9_]+$/i.test(error.message) ? error.message : "unexpected_error";
  console.error("FBE_DISABLED_SIGNIN_CHECK=failed phase=" + phase + " reason=" + reason);
  process.exitCode = 1;
} finally {
  if (created.length) await prisma.$transaction(async db => {
    await db.userAccount.updateMany({ where: { id: { in: created.map(v => v.id) } }, data: { status: "DISABLED", disabledAt: new Date() } });
    await db.authSession.deleteMany({ where: { userId: { in: created.map(v => v.authUserId) } } });
  });
  console.log("cleanup=accounts_disabled count=" + created.length + " sessions_removed=true");
  await closeAuthPool();
  await database.prisma.$disconnect();
}
