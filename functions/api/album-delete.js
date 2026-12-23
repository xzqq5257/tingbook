// Cloudflare Pages Function: 删除 photos/ 下的一个文件。
// body: { path: "photos/2026-08-19-xxx.jpg", sha: "<blob sha>", message?: "..." }
//
// 鉴权：需要 /api/gate 下发的签名 Cookie（见 _lib/auth.js）。旧版没有鉴权，
//       任何人都能删你仓库里的照片。

import { requireUnlocked, json } from "../_lib/auth.js";

const API = "https://api.github.com";
const OWNER = "xzqq5257";
const REPO = "tingbook";
const PREFIX = "photos/";

function bad(error, status = 400) {
  return json({ ok: false, error }, status);
}

function ghAuth(token) {
  return {
    Authorization: `token ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "tingbook-album",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

async function removeByPath(env, path, sha, message) {
  const owner = (env.REPO_OWNER && env.REPO_OWNER.trim()) || OWNER;
  const repo = (env.REPO_NAME && env.REPO_NAME.trim()) || REPO;
  const token = (env.GH_TOKEN && env.GH_TOKEN.trim()) || "";
  if (!token) return bad("missing env: GH_TOKEN", 500);

  if (!path || !sha) return bad("path / sha 必填", 400);
  if (!path.startsWith(PREFIX)) return bad("仅可删除 photos/ 下的文件", 400);
  if (path.includes("..")) return bad("非法路径", 400);

  const r = await fetch(`${API}/repos/${owner}/${repo}/contents/${path}`, {
    method: "DELETE",
    headers: ghAuth(token),
    body: JSON.stringify({ message, sha, branch: "main" }),
  });
  if (!r.ok) {
    const t = await r.text();
    return bad(`GitHub 删除失败: ${r.status} ${t.slice(0, 240)}`, r.status === 401 ? 500 : 502);
  }
  return json({ ok: true });
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const denied = await requireUnlocked(request, env);
  if (denied) return denied;

  let body;
  try {
    body = await request.json();
  } catch {
    return bad("bad json body", 400);
  }
  const path = (body && body.path) || "";
  const sha = (body && body.sha) || "";
  const message = (body && body.message) || "chore: delete album file";
  return removeByPath(env, path, sha, message);
}

// 兼容：某些前端用 query ?path=&sha= 调 GET（已同样要求解锁）
export async function onRequestGet(context) {
  const { request, env } = context;
  const denied = await requireUnlocked(request, env);
  if (denied) return denied;

  const u = new URL(request.url);
  return removeByPath(
    env,
    u.searchParams.get("path") || "",
    u.searchParams.get("sha") || "",
    "chore: delete album file"
  );
}
