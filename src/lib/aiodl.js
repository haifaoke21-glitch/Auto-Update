import axios from "axios";

const UA = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36";

// ── Parser respons yang dioptimalkan ──
const URL_KEYS = /^(url|download[_]?url|download|dl|link|href|src|play[_]?url|play|hdplay|wmplay|nowm|video|videos?|audio|audios?|music|image|images?|photo|photos?|picture|pictures?|mp4|mp3|file|links?)$/i;
const SKIP_KEYS = /^(thumb|thumbnail|cover|avatar|poster|preview|icon|logo|origin|profile|banner|flag)$/i;
const TITLE_KEYS = ["title", "caption", "desc", "description", "text", "name", "author"];
const isHttp = (s) => typeof s === "string" && /^https?:\/\/\S+/i.test(s.trim());
const AUDIO_HINT = /audio|music|mp3|m4a|aac|opus|ogg|wav|sound/i;
const VIDEO_HINT = /video|mp4|webm|mov|mkv/i;
const IMAGE_HINT = /image|photo|jpe?g|png|webp|gif|picture/i;

function kindOf(url, node = {}, key = "") {
  const hint = `${key} ${node?.type || ""} ${node?.mime || ""} ${node?.mimeType || ""} ${node?.format || ""} ${node?.ext || ""} ${node?.extension || ""} ${node?.quality || ""}`.toLowerCase();
  if (AUDIO_HINT.test(hint) || /\.(mp3|m4a|aac|opus|ogg|wav)(\?|$)/i.test(url)) return "audio";
  if (IMAGE_HINT.test(hint) || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(url)) return "image";
  if (VIDEO_HINT.test(hint) || /\.(mp4|webm|mov|mkv)(\?|$)/i.test(url)) return "video";
  return "video"; // default
}

function qualityOf(node = {}) {
  const raw = `${node.quality || ""} ${node.label || ""} ${node.resolution || ""} ${node.height || ""} ${node.size || ""}`;
  const m = raw.match(/(\d{3,4})\s*p?/i);
  if (m) return Number(m[1]);
  if (/hd|720|1080|4k|2160|high/i.test(raw)) return 720;
  if (/sd|480|360|low/i.test(raw)) return 480;
  return 0;
}

function isWatermark(key, node = {}) {
  const s = `${key} ${node.label || ""} ${node.quality || ""} ${node.format || ""}`;
  return /(^|[^a-z])(wm|watermark)/i.test(s) && !/no.?wm|no.?watermark|without|tanpa|clean/i.test(s);
}

/** Optimized media extractor. Prioritizes known structures then deep walk. */
export function parseMedia(data, inputUrl = "") {
  const medias = [];
  const seen = new Set();
  let title = "";

  const add = (url, node = {}, key = "") => {
    if (!isHttp(url) || SKIP_KEYS.test(key) || url === inputUrl || seen.has(url)) return;
    seen.add(url);
    medias.push({
      url: url.trim(),
      kind: kindOf(url, node, key),
      quality: qualityOf(node),
      wm: isWatermark(key, node),
    });
  };

  // 1. Fast path: common direct keys (xrina aio / aio3 style)
  const tryDirect = (obj) => {
    if (!obj || typeof obj !== "object") return;
    // title
    if (!title) {
      for (const k of TITLE_KEYS) {
        if (typeof obj[k] === "string" && obj[k].trim() && !isHttp(obj[k])) {
          title = obj[k].trim();
          break;
        }
      }
    }
    // direct media urls
    for (const k of ["video", "audio", "music", "mp4", "mp3", "download", "url", "play", "hdplay"]) {
      if (typeof obj[k] === "string") add(obj[k], obj, k);
    }
    // arrays
    for (const arrKey of ["videos", "audios", "music", "images", "photos", "links", "medias"]) {
      const arr = obj[arrKey];
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (typeof item === "string") add(item, {}, arrKey);
          else if (item && typeof item === "object") {
            const u = item.url || item.link || item.download || item.src || item.play;
            if (u) add(u, item, arrKey);
          }
        }
      }
    }
  };

  // Try on root and common nested data
  tryDirect(data);
  if (data?.data && typeof data.data === "object") tryDirect(data.data);
  if (data?.result && typeof data.result === "object") tryDirect(data.result);

  // 2. Fallback deep walk only if still empty
  if (!medias.length) {
    const walk = (node, key = "", depth = 0) => {
      if (depth > 6 || node == null) return;
      if (typeof node === "string") return add(node, null, key);
      if (Array.isArray(node)) return node.forEach((n) => walk(n, key, depth + 1));
      if (typeof node !== "object") return;
      if (!title) {
        for (const k of TITLE_KEYS) {
          if (typeof node[k] === "string" && node[k].trim() && !isHttp(node[k])) {
            title = node[k].trim();
            break;
          }
        }
      }
      for (const [k, v] of Object.entries(node)) {
        if (typeof v === "string") add(v, node, k);
        else walk(v, k, depth + 1);
      }
    };
    walk(data);
  }

  // Dedup by url, keep best quality per url
  const best = new Map();
  for (const m of medias) {
    const prev = best.get(m.url);
    if (!prev || m.quality > prev.quality) best.set(m.url, m);
  }
  return { title: title.slice(0, 300), medias: [...best.values()] };
}

// ── API downloader ──
const XRINA_APIS = [
  "https://apiii-xrina.my.id/download/aio",
  "https://apiii-xrina.my.id/download/aio2",
  "https://apiii-xrina.my.id/download/aio3",
];
const AIO_TIMEOUT = 40000;

async function fetchFromXrina(apiUrl, targetUrl) {
  const res = await axios.get(apiUrl, {
    params: { url: targetUrl },
    headers: { "User-Agent": UA, Accept: "application/json" },
    timeout: AIO_TIMEOUT,
    validateStatus: () => true,
  });

  let d = res.data;
  if (typeof d === "string") {
    try { d = JSON.parse(d); } catch { throw new Error("Respons bukan JSON valid"); }
  }
  if (!d || typeof d !== "object") throw new Error("Respons API kosong / tidak valid");

  if (d.status === false || d.success === false || res.status >= 400) {
    const msg = d.message || d.error || d.msg || `HTTP ${res.status}`;
    throw new Error(typeof msg === "string" ? msg.slice(0, 200) : "API error");
  }

  const parsed = parseMedia(d, targetUrl);
  if (!parsed.medias.length) throw new Error("Tidak ada media yang bisa diekstrak");
  return parsed;
}

/** Coba aio → aio2 → aio3 dengan timeout singkat per request */
export async function fetchDownload(targetUrl) {
  const errors = [];
  for (const api of XRINA_APIS) {
    try {
      return await fetchFromXrina(api, targetUrl);
    } catch (e) {
      errors.push(`${api.split("/").pop()}: ${e.message}`);
    }
  }
  throw new Error(errors.join(" | "));
}

/** Pilih media terbaik: no-wm dulu, lalu quality tertinggi ≤ 720p */
export function pickBest(medias, kind) {
  const list = medias.filter((m) => m.kind === kind);
  if (!list.length) return null;
  const clean = list.filter((m) => !m.wm);
  const pool = clean.length ? clean : list;
  pool.sort((a, b) => b.quality - a.quality);
  return pool.find((m) => !m.quality || m.quality <= 720) || pool[pool.length - 1] || pool[0];
}
