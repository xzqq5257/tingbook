// 相册上传的共享工具：文件类型嗅探 + 命名 + 编码。
//
// 为什么不用 file.type / 文件扩展名：两者都由客户端提供，可以随便伪造。
// 旧实现直接用 `file.name` 的后缀当落地文件名，等于允许把 evil.html 写成 photos/*.html，
// 再被 Pages 以 text/html 同源返回 —— 那就是一个自己家的存储型 XSS 挂马点。
// 这里改成读文件头（magic bytes）判断真实类型，落地扩展名只由嗅探结果决定。

export const MAX_PHOTO = 15 * 1024 * 1024; // 15 MB
export const MAX_VIDEO = 50 * 1024 * 1024; // 50 MB

function ascii(u8, off, len) {
  let s = "";
  for (let i = 0; i < len; i++) s += String.fromCharCode(u8[off + i] || 0);
  return s;
}

// 返回 { kind: 'image'|'video', ext } 或 null（不认识的格式一律拒绝）
export function sniff(u8) {
  if (!u8 || u8.length < 12) return null;
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return { kind: "image", ext: "jpg" };
  if (u8[0] === 0x89 && ascii(u8, 1, 3) === "PNG") return { kind: "image", ext: "png" };
  if (ascii(u8, 0, 3) === "GIF") return { kind: "image", ext: "gif" };
  if (ascii(u8, 0, 4) === "RIFF" && ascii(u8, 8, 4) === "WEBP") return { kind: "image", ext: "webp" };
  if (ascii(u8, 0, 2) === "BM") return { kind: "image", ext: "bmp" };
  if (ascii(u8, 4, 4) === "ftyp") {
    const brand = ascii(u8, 8, 4).toLowerCase();
    if (brand.startsWith("avif")) return { kind: "image", ext: "avif" };
    if (brand.startsWith("heic") || brand.startsWith("heix") || brand.startsWith("hevc") || brand.startsWith("mif1"))
      return { kind: "image", ext: "heic" };
    if (brand.startsWith("qt")) return { kind: "video", ext: "mov" };
    return { kind: "video", ext: "mp4" };
  }
  if (u8[0] === 0x1a && u8[1] === 0x45 && u8[2] === 0xdf && u8[3] === 0xa3) return { kind: "video", ext: "webm" };
  return null;
}

// 只保留安全字符作为文件名主干（去掉点，避免再拼出 .html 之类）
export function safeBase(name) {
  const base = String(name || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[^\w\-一-龥]/g, "_")
    .slice(0, 32);
  return base || "media";
}

export function ymd() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export async function sha1Hex(buf, bytes = 8) {
  const d = await crypto.subtle.digest("SHA-1", buf);
  const a = new Uint8Array(d);
  let s = "";
  for (let i = 0; i < bytes; i++) s += a[i].toString(16).padStart(2, "0");
  return s;
}

export function b64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

// 统一命名：photos/YYYY-MM-DD-<base>-<hash8>.<ext>，ext 只来自嗅探结果
export function photoName(base, hash, ext) {
  return `photos/${ymd()}-${safeBase(base)}-${hash}.${ext}`;
}
