// Cloudflare Pages Function: 登录记录（口令解锁日志）。
// POST /api/login-log   -> 记录一次解锁（时间/IP/归属地/设备）
// GET  /api/login-log   -> 返回最近 200 条记录（倒序）
//
// 鉴权：改用 /api/gate 下发的签名 Cookie（_lib/auth.js），口令不再硬编码在代码里。
// 存储：TINGBOOK_KV，key = loginlog:<16位补零毫秒时间戳>:<随机后缀>，TTL 90 天。

import { json, requireUnlocked } from "../_lib/auth.js";

const TTL_SECONDS = 90 * 24 * 60 * 60; // 90 天
const PREFIX = "loginlog:";

function pad(n) {
  let s = String(n);
  while (s.length < 16) s = "0" + s;
  return s;
}

function randSuffix() {
  return (typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36)
  ).slice(0, 8);
}

function deviceOf(ua) {
  // 粗略设备识别
  const u = ua || "";
  const os = /Windows/i.test(u) ? "Windows"
    : /iPhone|iPad|iPod/i.test(u) ? "iOS"
    : /Android/i.test(u) ? "Android"
    : /Mac OS X|Macintosh/i.test(u) ? "macOS"
    : /Linux/i.test(u) ? "Linux"
    : "未知";
  const br = /Edg\//i.test(u) ? "Edge"
    : /OPR\//i.test(u) ? "Opera"
    : /Chrome\//i.test(u) ? "Chrome"
    : /Firefox\//i.test(u) ? "Firefox"
    : /Safari\//i.test(u) ? "Safari"
    : /MicroMessenger/i.test(u) ? "微信"
    : "未知";
  return os + " · " + br;
}

export async function onRequestPost({ request, env }) {
  const kv = env.TINGBOOK_KV;
  if (!kv) return json({ ok: false, error: "服务端未绑定 TINGBOOK_KV" }, 500);
  const denied = await requireUnlocked(request, env);
  if (denied) return denied;

  const h = request.headers;
  const cf = request.cf || {};
  const now = Date.now();
  const rec = {
    t: now,
    ip: h.get("CF-Connecting-IP") || "",
    country: cf.country || "",
    city: cf.city || "",
    ua: (h.get("user-agent") || "").slice(0, 200),
    device: deviceOf(h.get("user-agent") || ""),
  };

  const key = PREFIX + pad(now) + ":" + randSuffix();
  await kv.put(key, JSON.stringify(rec), { expirationTtl: TTL_SECONDS });
  return json({ ok: true, key });
}

export async function onRequestGet({ request, env }) {
  const kv = env.TINGBOOK_KV;
  if (!kv) return json({ ok: false, error: "服务端未绑定 TINGBOOK_KV" }, 500);
  const denied = await requireUnlocked(request, env);
  if (denied) return denied;

  // KV key 按字典序 = 时间序，取最新的若干条
  const keys = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: PREFIX, limit: 200, cursor });
    keys.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && keys.length < 400);

  keys.sort((a, b) => (a.name < b.name ? 1 : -1)); // 新→旧
  const recent = keys.slice(0, 200);
  const records = await Promise.all(
    recent.map(async (k) => {
      try { return JSON.parse(await kv.get(k.name)); } catch { return null; }
    })
  );
  const list = records.filter(Boolean);
  return json({ ok: true, count: list.length, records: list });
}
