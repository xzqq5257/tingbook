// 共享「访问口令」鉴权工具（替代原先硬编码在前端/后端的明文密码与 ADMIN_KEY）。
//
// 设计要点：
//   1. 口令只存在 Cloudflare 环境变量 SITE_PASSWORD 里，前端代码不再出现任何密码字符串。
//   2. 校验通过后下发 HMAC 签名 Cookie（tb_gate），无状态、不依赖 KV，Functions 冷启动也不受影响。
//   3. 签名密钥来自环境变量 SESSION_SECRET；缺失时所有写接口一律拒绝（fail-closed），
//      避免"忘了配置变量 = 站点裸奔"。
//   4. 写接口统一调用 requireUnlocked()；顺带在 gate.js 里做失败次数限流。
//
// 需要在 Cloudflare Pages 配置的环境变量：
//   SITE_PASSWORD   站点口令（原来的 1396788686 请换掉，且不要再写进代码）
//   SESSION_SECRET  任意 32+ 位随机串，用于 Cookie 签名
//
// Cookie 内容：tb_gate=<过期时间戳>.<HMAC-SHA256 前 32 位 hex>

const COOKIE = "tb_gate";
export const GATE_TTL = 60 * 60 * 24 * 90; // 90 天

const CTRL = new TextEncoder();

export function json(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function hexFromBuf(buf) {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmac(env, text) {
  const secret = (env.SESSION_SECRET || "").trim();
  if (!secret) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    CTRL.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return hexFromBuf(await crypto.subtle.sign("HMAC", key, CTRL.encode(text)));
}

// 定长比较，避免时序侧信道
export function safeEqual(a, b) {
  const x = String(a == null ? "" : a);
  const y = String(b == null ? "" : b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export function parseCookies(request) {
  const h = request.headers.get("cookie") || "";
  const out = {};
  h.split(";").forEach((c) => {
    const i = c.indexOf("=");
    if (i > -1) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}

export async function issueToken(env) {
  const exp = Date.now() + GATE_TTL * 1000;
  const sig = await hmac(env, String(exp));
  if (!sig) return null;
  return `${exp}.${sig.slice(0, 32)}`;
}

export async function verifyToken(env, token) {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const exp = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  const want = await hmac(env, exp);
  if (!want) return false;
  return safeEqual(sig, want.slice(0, 32));
}

export function gateCookie(token) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${GATE_TTL}`;
}

export function clearGateCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function isUnlocked(request, env) {
  const token = parseCookies(request)[COOKIE];
  return verifyToken(env, token);
}

// 返回 null 表示已解锁；否则返回一个可直接 return 的 Response
export async function requireUnlocked(request, env) {
  if (!(env.SESSION_SECRET || "").trim()) {
    return json({ ok: false, error: "服务端未配置 SESSION_SECRET，写接口已禁用" }, 500);
  }
  if (await isUnlocked(request, env)) return null;
  return json({ ok: false, error: "未解锁，请先输入访问口令" }, 401);
}

// ---- 口令暴力破解的粗粒度限流（KV，尽力而为）----
export async function gateLocked(env, ip) {
  const kv = env.TINGBOOK_KV;
  if (!kv || !ip) return false;
  try {
    const n = Number((await kv.get(`gate:fail:${ip}`)) || 0);
    return n >= 10;
  } catch {
    return false;
  }
}

export async function recordGateFailure(env, ip) {
  const kv = env.TINGBOOK_KV;
  if (!kv || !ip) return;
  try {
    const key = `gate:fail:${ip}`;
    const n = Number((await kv.get(key)) || 0) + 1;
    await kv.put(key, String(n), { expirationTtl: 600 });
  } catch {}
}

export async function clearGateFailures(env, ip) {
  const kv = env.TINGBOOK_KV;
  if (!kv || !ip) return;
  try {
    await kv.delete(`gate:fail:${ip}`);
  } catch {}
}

// ---- 通用按 IP 限流：windowSec 内最多 limit 次 ----
export async function overLimit(env, scope, ip, limit, windowSec) {
  const kv = env.TINGBOOK_KV;
  if (!kv) return false;
  const bucket = Math.floor(Date.now() / (windowSec * 1000));
  const key = `rl:${scope}:${ip || "na"}:${bucket}`;
  try {
    const n = Number((await kv.get(key)) || 0);
    if (n >= limit) return true;
    await kv.put(key, String(n + 1), { expirationTtl: windowSec * 2 });
    return false;
  } catch {
    return false;
  }
}

export { COOKIE };
