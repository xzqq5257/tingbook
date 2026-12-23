// Cloudflare Pages Function: 返回当前「是否已解锁」。
// GET /api/me -> { authed: true, user } 或 { authed: false }
//
// 说明：原先靠 _lib/session.js 的 readSession() 判定，而 readSession 在"取消账号登录"后
// 对所有匿名访客都返回一个合成管理员会话 —— 等于 /api/me 永远 authed:true。
// 现在改为按 /api/gate 下发的签名 Cookie 判断，前端「我的」页也就只在真正解锁后展开。

import { isUnlocked, json } from "../_lib/auth.js";

export async function onRequestGet({ request, env }) {
  if (await isUnlocked(request, env)) return json({ authed: true, user: "本人" });
  return json({ authed: false });
}
