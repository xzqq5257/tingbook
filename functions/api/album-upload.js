// Cloudflare Pages Function: 接收照片 / 视频，写入 GitHub 仓库 xzqq5257/tingbook 的 photos/ 目录。
//
// 鉴权：需要 /api/gate 下发的签名 Cookie（见 _lib/auth.js）。旧版没有任何鉴权，
//       等于对外开放了一个「用你的 GH_TOKEN 往你仓库提交任意文件」的接口。
// 类型：只认文件头嗅探结果（_lib/media.js），不再信任客户端给的 MIME 与扩展名。
//
// 环境变量：GH_TOKEN（Contents 写权限）、REPO_OWNER / REPO_NAME（可选）、
//           SITE_PASSWORD + SESSION_SECRET（鉴权）

import { requireUnlocked, overLimit, json } from "../_lib/auth.js";
import { MAX_PHOTO, MAX_VIDEO, sniff, safeBase, sha1Hex, b64, photoName } from "../_lib/media.js";

const API = "https://api.github.com";
const OWNER = "xzqq5257";
const REPO = "tingbook";

function bad(error, status = 400) {
  return json({ ok: false, error }, status);
}

function auth(token) {
  return {
    Authorization: `token ${token}`,
    Accept: "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "tingbook-album",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const denied = await requireUnlocked(request, env);
  if (denied) return denied;

  const ip = request.headers.get("CF-Connecting-IP") || "";
  if (await overLimit(env, "upload", ip, 60, 60)) return bad("上传太频繁，请稍后再试", 429);

  const owner = (env.REPO_OWNER && env.REPO_OWNER.trim()) || OWNER;
  const repo = (env.REPO_NAME && env.REPO_NAME.trim()) || REPO;
  const token = (env.GH_TOKEN && env.GH_TOKEN.trim()) || "";
  if (!token) return bad("missing env: GH_TOKEN", 500);

  let form;
  try {
    form = await request.formData();
  } catch (e) {
    return bad("bad form data", 400);
  }
  const file = form.get("file");
  if (!file || typeof file === "string") return bad("no file", 400);

  const limit = MAX_VIDEO;
  if (file.size > limit) {
    return bad(`文件超过 ${limit / 1024 / 1024}MB 限制（实际 ${(file.size / 1024 / 1024).toFixed(2)}MB）`, 400);
  }

  const buf = await file.arrayBuffer();
  const kind = sniff(new Uint8Array(buf.slice(0, 32)));
  if (!kind) return bad("只支持常见图片（jpg/png/webp/gif/heic）与视频（mp4/mov/webm）", 415);
  if (kind.kind === "image" && file.size > MAX_PHOTO) {
    return bad(`照片超过 ${MAX_PHOTO / 1024 / 1024}MB 限制`, 400);
  }

  const hash = await sha1Hex(buf, 8);
  const filename = photoName(file.name, hash, kind.ext);
  const content = b64(buf);

  const body = {
    message: `album: add ${safeBase(file.name)}.${kind.ext}`,
    content,
    branch: "main",
  };
  // 不做预检 GET（省一次 API 往返）：直接 PUT，撞 422（已存在）时再取 sha 覆盖

  let tries = 0;
  let lastErr = null;
  while (tries < 4) {
    tries++;
    const r = await fetch(`${API}/repos/${owner}/${repo}/contents/${filename}`, {
      method: "PUT",
      headers: auth(token),
      body: JSON.stringify(body),
    });
    if (r.ok) {
      const j = await r.json();
      const name = filename.slice("photos/".length);
      return json({
        ok: true,
        file: {
          name,
          path: filename,
          size: file.size,
          sha: j.content && j.content.sha,
          type: kind.kind,
          rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/main/${filename}`,
          htmlUrl: j.content ? j.content.html_url : "",
        },
      });
    }
    const t = await r.text();
    lastErr = t.slice(0, 240);
    if (r.status === 422 && !body.sha) {
      try {
        const check = await fetch(`${API}/repos/${owner}/${repo}/contents/${filename}`, {
          headers: auth(token),
        });
        if (check.ok) {
          const j = await check.json();
          body.sha = j.sha;
          continue;
        }
      } catch {}
    }
    if (r.status === 409) {
      await new Promise((rr) => setTimeout(rr, 400));
      continue;
    }
    if (r.status >= 500) {
      await new Promise((rr) => setTimeout(rr, 600 * tries));
      continue;
    }
    return bad(`GitHub 拒绝: ${r.status} ${lastErr}`, r.status === 401 ? 500 : 502);
  }
  return bad("GitHub 多次失败：" + (lastErr || ""), 502);
}
