// Cloudflare Pages Function: 站点口令网关。
// POST   /api/gate { pwd }  -> 校验环境变量 SITE_PASSWORD，成功下发签名 Cookie（HttpOnly + Secure）
// DELETE /api/gate          -> 主动登出（清除 Cookie）
//
// 为什么要有它：原先把口令和 ADMIN_KEY 直接写在 index.html 引用的 JS 里，
// 任何人查看源码即可拿到「删除音频 / 覆盖参考音 / 写仓库」的暗号。
// 现在口令只在服务端比对，浏览器只拿到一个 HMAC 签名、HttpOnly 的 Cookie，JS 读不到也伪造不了。
//
// 需要的环境变量：
//   SITE_PASSWORD   站点口令
//   SESSION_SECRET  Cookie 签名密钥（32+ 位随机串）
//   TINGBOOK_KV     可选，用于口令失败次数限流

import {
  json,
  safeEqual,
  issueToken,
  gateCookie,
  clearGateCookie,
  gateLocked,
  recordGateFailure,
  clearGateFailures,
} from "../_lib/auth.js";

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "";
}

export async function onRequestPost({ request, env }) {
  const password = (env.SITE_PASSWORD || "").trim();
  const secret = (env.SESSION_SECRET || "").trim();
  if (!password || !secret) {
    return json({ ok: false, error: "服务端未配置 SITE_PASSWORD / SESSION_SECRET" }, 500);
  }

  const ip = clientIp(request);
  if (await gateLocked(env, ip)) {
    return json({ ok: false, error: "尝试次数过多，请 10 分钟后再试" }, 429);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "请求体不是合法 JSON" }, 400);
  }

  if (!safeEqual((body && body.pwd) || "", password)) {
    await recordGateFailure(env, ip);
    return json({ ok: false, error: "口令错误" }, 403);
  }

  const token = await issueToken(env);
  if (!token) return json({ ok: false, error: "签发失败，请检查 SESSION_SECRET" }, 500);
  await clearGateFailures(env, ip);
  return json({ ok: true }, 200, { "set-cookie": gateCookie(token) });
}

export async function onRequestDelete() {
  return json({ ok: true }, 200, { "set-cookie": clearGateCookie() });
}
