import axios from "axios";
import fs from "fs";
import os from "os";
import path from "path";
import { spawn } from "child_process";
import { createRequire } from "module";
import AdmZip from "adm-zip";
import config from "../../config.js";
import { getBuffer, formatBytes, escH } from "../../src/lib/util.js";
import { telegrafOptions } from "../../src/lib/net.js";

// ─────────────────────────────────────────────────────────────────────────────
// /fotolive  —  ubah video jadi Foto Live / Foto Motion (bersuara)
//
//  • Cara pakai : reply video dengan /fotolive, atau kirim video dengan caption /fotolive
//  • API        : https://api.ikyyxd.my.id/tools/fotolive-iphone
//  • Dikirim    : sendLivePhoto (Bot API 10.x) → pesan "Foto Live" bersuara
//  • Android    : Foto Live tersimpan sebagai gambar (sampul); tombol "Simpan MP4" mengirim versi video
//  • iPhone     : Telegram menyimpan Foto Live ke Foto sebagai Live Photo
//    (penyimpanan ke galeri dilakukan aplikasi Telegram di HP penerima; bot hanya
//     perlu mengirim format yang benar: video H.264+AAC ≤10 detik ≤10 MB + foto sampul)
// ─────────────────────────────────────────────────────────────────────────────

const API = "https://api.ikyyxd.my.id/tools/fotolive-iphone";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const TG_DOWNLOAD_LIMIT = 20 * 1024 * 1024; // batas getFile Bot API standar
const LIVE_MAX_SEC = 10; // batas sendLivePhoto
const LIVE_MAX_BYTES = Math.floor(9.6 * 1024 * 1024); // batas 10 MB, sisakan ruang

// Efek khusus versi MP4 (tombol "Simpan MP4") — diukur frame-per-frame dari contoh.mp4 (28 fps), dibandingkan dengan foto sampul (1.0x):
//   • frame 1–27 (≈1.0 dtk)  : video diam di zoom 1.41x
//   • frame 28–57 (≈1.07 dtk): zoom-out ease-out (cepat di awal, melambat) 1.41x → 1.10x
//   • frame 54–65 (≈0.4 dtk) : cross-dissolve ke foto sampul 1.0x (zoom video sudah berhenti di 1.10x)
//   • frame 65–92 (≈1.0 dtk) : foto sampul ditahan (freeze), tajam & diam
const MP4_ZOOM_START = 1.41;   // zoom awal video (diukur dari contoh.mp4)
const MP4_ZOOM_END = 1.10;     // zoom akhir video; dissolve ke foto freeze 1.0x menghasilkan efek "ghost" saat mau freeze
const MP4_ZOOM_SEC = 1.07;     // lama zoom-out
const MP4_ZOOM_POW = 2.5;      // kelengkungan ease-out (hasil fit kurva contoh)
const MP4_ZOOM_END_GAP = 0.25; // zoom selesai sekian detik SEBELUM akhir video (dissolve masih jalan)
const MP4_DISSOLVE_SEC = 0.43; // lama dissolve video → foto freeze (12 frame @28fps)
const MP4_FREEZE_SEC = 1.0;    // lama foto sampul ditahan setelah dissolve
const MP4_STILL_BEFORE_SEC = 0.1; // foto freeze diambil dari sekian detik sebelum akhir video
const MP4_STILL_ZOOM = 1.0;    // foto sampul tanpa pembesaran

// ─── ffmpeg ──────────────────────────────────────────────────────────────────
// Urutan: @ffmpeg-installer/ffmpeg → ffmpeg-static → ffmpeg sistem → pasang otomatis @ffmpeg-installer/ffmpeg.
const require = createRequire(path.join(process.cwd(), "package.json"));
const FF_PKG = "@ffmpeg-installer/ffmpeg";
let FFMPEG = "ffmpeg";
let ffReady = null;

function pathFromPackages() {
  for (const pkg of [FF_PKG, "ffmpeg-static"]) {
    try {
      const m = require(pkg);
      const p = typeof m === "string" ? m : m?.path;
      if (p && fs.existsSync(p)) { try { fs.chmodSync(p, 0o755); } catch {} return p; }
    } catch { /* belum terpasang */ }
  }
  return null;
}

function systemFfmpegOk() {
  return new Promise((resolve) => {
    const p = spawn("ffmpeg", ["-version"], { stdio: "ignore" });
    p.on("error", () => resolve(false));
    p.on("close", (c) => resolve(c === 0));
  });
}

function npmInstall(pkg) {
  return new Promise((resolve) => {
    const c = spawn(process.platform === "win32" ? "npm.cmd" : "npm",
      ["i", pkg, "--no-audit", "--no-fund", "--ignore-scripts"], { cwd: process.cwd(), stdio: "ignore" });
    const t = setTimeout(() => { c.kill("SIGKILL"); resolve(); }, 180000);
    c.on("error", () => { clearTimeout(t); resolve(); });
    c.on("close", () => { clearTimeout(t); resolve(); });
  });
}

/** Pastikan ffmpeg tersedia; kalau belum ada, pasang otomatis lewat npm (sekali saja). */
function ensureFfmpeg() {
  return (ffReady ||= (async () => {
    let p = pathFromPackages();
    if (p) return (FFMPEG = p);
    if (await systemFfmpegOk()) return (FFMPEG = "ffmpeg");
    console.log(`[FOTOLIVE] ffmpeg tidak ditemukan, memasang ${FF_PKG} otomatis...`);
    await npmInstall(FF_PKG);
    p = pathFromPackages();
    if (p) { console.log("[FOTOLIVE] ffmpeg berhasil dipasang."); return (FFMPEG = p); }
    ffReady = null; // coba lagi pada pemakaian berikutnya
    throw new Error(`ffmpeg belum terpasang dan install otomatis gagal (jalankan \`npm i ${FF_PKG}\`)`);
  })());
}
// Mulai di belakang layar saat bot start supaya siap sebelum ada yang memakai fitur
ensureFfmpeg().catch((e) => console.error("[FOTOLIVE]", e.message));

function ff(args, timeout = 180000) {
  return ensureFfmpeg().then(() => new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ["-hide_banner", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    const timer = setTimeout(() => p.kill("SIGKILL"), timeout);
    p.stderr.on("data", (d) => { err += d.toString(); if (err.length > 20000) err = err.slice(-10000); });
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(e.code === "ENOENT" ? new Error(`ffmpeg tidak bisa dijalankan (jalankan \`npm i ${FF_PKG}\`)`) : e);
    });
    p.on("close", (code) => { clearTimeout(timer); resolve({ code, stderr: err }); });
  }));
}

async function probe(file) {
  const { stderr } = await ff(["-i", file], 30000); // exit code 1 itu normal (tanpa output)
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const d = /Video:.*?[\s,](\d{2,5})x(\d{2,5})[\s,\[]/.exec(stderr);
  return {
    width: d ? Number(d[1]) : 0,
    height: d ? Number(d[2]) : 0,
    duration: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0,
    hasVideo: /Stream #\d+:\d+.*Video:/.test(stderr),
    hasAudio: /Stream #\d+:\d+.*Audio:/.test(stderr),
  };
}

/**
 * Encode ke MP4 H.264 + AAC yang pasti diterima sendLivePhoto (≤10 dtk, ≤10 MB).
 * `audioSources` = daftar file yang punya suara (dicoba berurutan). Kalau encoder AAC gagal pada
 * satu sumber, dicoba sumber lain, dan terakhir tanpa suara (supaya Foto Live tetap terkirim).
 */
async function encodeLive(videoPath, audioSources, outPath) {
  const qualities = [
    { dim: 1280, crf: 23 },
    { dim: 1080, crf: 26 },
    { dim: 854, crf: 29 },
    { dim: 640, crf: 32 },
    { dim: 480, crf: 35 },
  ];
  const modes = [...audioSources, null]; // null = tanpa suara
  let lastErr = "";

  for (const audioSrc of modes) {
    let tooBig = false;
    for (const q of qualities) {
      // rumus skala kompatibel ffmpeg lama (tanpa force_divisible_by): perkecil proporsional, lalu bulatkan ke genap
      const k = `min(1,min(${q.dim}/iw,${q.dim}/ih))`;
      const vf = `fps=30,scale='trunc(${k}*iw/2)*2':'trunc(${k}*ih/2)*2',format=yuv420p`;
      const args = ["-i", videoPath];
      const sameFile = audioSrc === videoPath;
      if (audioSrc && !sameFile) args.push("-i", audioSrc);
      args.push("-map", "0:v:0");
      if (audioSrc) args.push("-map", sameFile ? "0:a:0" : "1:a:0");
      args.push(
        "-t", String(LIVE_MAX_SEC),
        "-vf", vf,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", String(q.crf),
        "-profile:v", "high", "-movflags", "+faststart",
        "-max_muxing_queue_size", "9999"
      );
      if (audioSrc) {
        // aresample membereskan timestamp/sample audio yang janggal (penyebab "frames left in the queue")
        args.push("-af", "aresample=44100:async=1:first_pts=0", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "44100", "-shortest");
      } else {
        args.push("-an");
      }
      args.push(outPath);

      try { fs.rmSync(outPath, { force: true }); } catch {}
      const r = await ff(args);
      if (r.code !== 0 || !fs.existsSync(outPath)) {
        lastErr = r.stderr.split("\n").filter(Boolean).slice(-3).join(" ").trim();
        console.error(`[FOTOLIVE] ffmpeg gagal (${audioSrc ? "dengan suara" : "tanpa suara"}):`, lastErr);
        break; // ganti sumber audio
      }
      if (fs.statSync(outPath).size <= LIVE_MAX_BYTES) return;
      tooBig = true; // terlalu besar -> turunkan kualitas
    }
    if (tooBig && fs.existsSync(outPath) && fs.statSync(outPath).size > LIVE_MAX_BYTES && audioSrc === modes[modes.length - 1]) break;
  }
  if (fs.existsSync(outPath) && fs.statSync(outPath).size <= LIVE_MAX_BYTES) return;
  throw new Error("Gagal memproses video (ffmpeg): " + (lastErr || "video terlalu besar untuk Foto Live (maks 10 MB / 10 detik)"));
}

async function extractCover(videoPath, outPath, duration) {
  const at = Math.max(0, Math.min((duration || 1) / 2, 1.5));
  const r = await ff(["-ss", at.toFixed(2), "-i", videoPath, "-frames:v", "1", "-q:v", "2", outPath]);
  if (r.code !== 0 || !fs.existsSync(outPath)) {
    // fallback: frame pertama
    const r2 = await ff(["-i", videoPath, "-frames:v", "1", "-q:v", "2", outPath]);
    if (r2.code !== 0 || !fs.existsSync(outPath)) throw new Error("Gagal mengambil foto sampul dari video");
  }
}

/**
 * Versi MP4 meniru Foto Live: video + zoom-out halus → dissolve ke foto sampul → freeze di foto sampul.
 * Coba xfade (ffmpeg ≥ 4.3); kalau tidak didukung, pakai potongan langsung (tanpa dissolve).
 */
async function encodeEffectMp4(srcPath, coverPath, outPath, info) {
  const W = Math.floor(info.width / 2) * 2;
  const H = Math.floor(info.height / 2) * 2;
  if (!W || !H) throw new Error("ukuran video tidak terbaca");
  const dur = Math.min(info.duration || LIVE_MAX_SEC, LIVE_MAX_SEC);
  const D = Math.min(MP4_DISSOLVE_SEC, dur / 2);
  const frames = Math.max(1, Math.round(dur * 30));
  // tahan di ZOOM_START → zoom-out ease-out selama ZOOM_SEC → berhenti di ZOOM_END sampai dissolve selesai
  const zf = Math.min(MP4_ZOOM_SEC, Math.max(0.3, dur - MP4_ZOOM_END_GAP)) * 30;
  const zEnd = (dur - MP4_ZOOM_END_GAP) * 30;
  const v = `clip((on-${(zEnd - zf).toFixed(2)})/${zf.toFixed(2)},0,1)`;
  const z = `${MP4_ZOOM_START}+(${(MP4_ZOOM_END - MP4_ZOOM_START).toFixed(3)})*(1-pow(1-${v},${MP4_ZOOM_POW}))`;
  // foto freeze = frame terakhir video (sesaat sebelum freeze), bukan frame tengah → dissolve & freeze menyambung mulus
  let stillPath = coverPath;
  try {
    const endPath = outPath.replace(/\.mp4$/i, "") + "-end.jpg";
    fs.rmSync(endPath, { force: true });
    const re = await ff(["-ss", Math.max(0, dur - MP4_STILL_BEFORE_SEC).toFixed(2), "-i", srcPath, "-frames:v", "1", "-q:v", "2", endPath]);
    if (re.code === 0 && fs.existsSync(endPath) && fs.statSync(endPath).size > 0) stillPath = endPath;
  } catch { /* pakai foto sampul biasa */ }
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  const sw = even(W * MP4_STILL_ZOOM), sh = even(H * MP4_STILL_ZOOM);

  const build = (dissolve) => {
    const stillLen = dissolve ? D + MP4_FREEZE_SEC : MP4_FREEZE_SEC;
    const total = dur + MP4_FREEZE_SEC;
    const fc =
      // video: diperbesar 2x dulu supaya zoom halus, zoom-out smoothstep di tengah bingkai
      `[0:v]fps=30,scale=${W * 2}:${H * 2},` +
      `zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=30,` +
      `setsar=1,format=yuv420p,settb=AVTB[a];` +
      // foto sampul sedikit diperbesar dari tengah, lalu ditahan
      `[1:v]scale=${sw}:${sh}:out_range=tv,crop=${W}:${H},setsar=1,fps=30,format=yuv420p,settb=AVTB[b];` +
      (dissolve
        ? `[a][b]xfade=transition=fade:duration=${D.toFixed(3)}:offset=${(dur - D).toFixed(3)},format=yuv420p[v]`
        : `[a][b]concat=n=2:v=1:a=0[v]`);
    const args = ["-t", String(dur), "-i", srcPath, "-loop", "1", "-framerate", "30", "-t", String(stillLen), "-i", stillPath,
      "-filter_complex", fc, "-map", "[v]"];
    if (info.hasAudio) args.push("-map", "0:a:0", "-af", "apad", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "44100");
    else args.push("-an");
    args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-profile:v", "high", "-movflags", "+faststart",
      "-t", total.toFixed(2), outPath);
    return args;
  };

  let lastErr = "";
  for (const dissolve of [true, false]) {
    try { fs.rmSync(outPath, { force: true }); } catch {}
    const r = await ff(build(dissolve), 240000);
    if (r.code === 0 && fs.existsSync(outPath)) return;
    lastErr = r.stderr.split("\n").filter(Boolean).slice(-3).join(" ").trim();
    console.error(`[FOTOLIVE] efek MP4 ${dissolve ? "(dissolve)" : "(potong langsung)"} gagal:`, lastErr);
  }
  throw new Error(lastErr || "ffmpeg gagal");
}

// ─── Jaringan ────────────────────────────────────────────────────────────────
// Pakai agent yang sama dengan Telegraf (paksa IPv4 / proxy bila diset) supaya tidak EAI_AGAIN / ENETUNREACH
let _agent;
async function net() {
  try { _agent ||= (await telegrafOptions()).telegram.agent; } catch { /* tanpa agent */ }
  return _agent ? { httpsAgent: _agent, httpAgent: _agent, proxy: false } : {};
}

// ─── Upload sementara (API butuh link publik) ───────────────────────────────
const UPLOADERS = [
  {
    name: "litterbox",
    async upload(buf) {
      const f = new FormData();
      f.append("reqtype", "fileupload");
      f.append("time", "1h");
      f.append("fileToUpload", new Blob([buf], { type: "video/mp4" }), "video.mp4");
      const { data } = await axios.post("https://litterbox.catbox.moe/resources/internals/api.php", f, {
        timeout: 120000, maxBodyLength: Infinity, headers: { "User-Agent": UA }, ...(await net()),
      });
      return typeof data === "string" ? data.trim() : "";
    },
  },
  {
    name: "catbox",
    async upload(buf) {
      const f = new FormData();
      f.append("reqtype", "fileupload");
      if (process.env.CATBOX_USERHASH) f.append("userhash", process.env.CATBOX_USERHASH);
      f.append("fileToUpload", new Blob([buf], { type: "video/mp4" }), "video.mp4");
      const { data } = await axios.post("https://catbox.moe/user/api.php", f, {
        timeout: 120000, maxBodyLength: Infinity, headers: { "User-Agent": UA }, ...(await net()),
      });
      return typeof data === "string" ? data.trim() : "";
    },
  },
  {
    name: "uguu",
    async upload(buf) {
      const f = new FormData();
      f.append("files[]", new Blob([buf], { type: "video/mp4" }), "video.mp4");
      const { data } = await axios.post("https://uguu.se/upload?output=json", f, {
        timeout: 120000, maxBodyLength: Infinity, headers: { "User-Agent": UA }, ...(await net()),
      });
      return data?.files?.[0]?.url || "";
    },
  },
  {
    name: "0x0",
    async upload(buf) {
      const f = new FormData();
      f.append("file", new Blob([buf], { type: "video/mp4" }), "video.mp4");
      const { data } = await axios.post("https://0x0.st", f, {
        timeout: 120000, maxBodyLength: Infinity, headers: { "User-Agent": "curl/8.5.0" }, ...(await net()),
      });
      return typeof data === "string" ? data.trim() : "";
    },
  },
  {
    name: "tmpfiles",
    async upload(buf) {
      const f = new FormData();
      f.append("file", new Blob([buf], { type: "video/mp4" }), "video.mp4");
      const { data } = await axios.post("https://tmpfiles.org/api/v1/upload", f, {
        timeout: 120000, maxBodyLength: Infinity, headers: { "User-Agent": UA }, ...(await net()),
      });
      return (data?.data?.url || "").replace("tmpfiles.org/", "tmpfiles.org/dl/");
    },
  },
];

// ─── Panggil API ─────────────────────────────────────────────────────────────
function findUrl(v, depth = 0) {
  if (depth > 4 || v == null) return null;
  if (typeof v === "string") return /^https?:\/\//i.test(v.trim()) ? v.trim() : null;
  if (Array.isArray(v)) { for (const x of v) { const u = findUrl(x, depth + 1); if (u) return u; } return null; }
  if (typeof v === "object") {
    for (const k of ["result", "url", "video", "mp4", "output", "data", "download", "livephoto"]) {
      const u = findUrl(v[k], depth + 1);
      if (u) return u;
    }
    for (const x of Object.values(v)) { const u = findUrl(x, depth + 1); if (u) return u; }
  }
  return null;
}

const isMp4Like = (b) => b.length > 12 && b.subarray(4, 8).toString("latin1") === "ftyp"; // mp4 / mov
const isZip = (b) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b;
const isJpegPng = (b) => b.length > 4 && ((b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50));

async function callApi(publicUrl) {
  const cfg = config.apis?.ikyyxd || {};
  const key = (process.env.IKYYXD_API_KEY || cfg.apiKey || "").trim();
  const params = { url: publicUrl };
  if (key) params.apikey = key;

  const res = await axios.get(API, {
    params,
    responseType: "arraybuffer",
    timeout: 240000,
    maxContentLength: 120 * 1024 * 1024,
    headers: { "User-Agent": UA, ...(key ? { "x-apikey": key } : {}) },
    validateStatus: () => true,
    ...(await net()),
  });

  let buf = Buffer.from(res.data);
  const type = String(res.headers["content-type"] || "").toLowerCase();
  const looksJson = type.includes("json") || buf.subarray(0, 1).toString() === "{";

  if (looksJson) {
    let json;
    try { json = JSON.parse(buf.toString("utf8")); } catch { throw new Error("Respons API tidak valid"); }
    if (res.status >= 400 || json.status === false || json.success === false || json.error) {
      console.error("[FOTOLIVE] respons API:", res.status, JSON.stringify(json).slice(0, 400));
      throw new Error(json.message || json.msg || json.error || `API error HTTP ${res.status}`);
    }
    const out = findUrl(json);
    if (!out) throw new Error("API tidak memberikan link hasil");
    const dl = await axios.get(out, {
      responseType: "arraybuffer", timeout: 120000, maxContentLength: 120 * 1024 * 1024, headers: { "User-Agent": UA }, ...(await net()),
    });
    buf = Buffer.from(dl.data);
  } else if (res.status >= 400) {
    throw new Error(`API error HTTP ${res.status}`);
  }

  // Hasil berupa ZIP (mis. paket foto+video)? ambil videonya
  if (isZip(buf)) {
    const entry = new AdmZip(buf).getEntries().find((e) => /\.(mp4|mov|m4v)$/i.test(e.entryName));
    if (!entry) throw new Error("Hasil API (zip) tidak berisi video");
    buf = entry.getData();
  }
  if (isJpegPng(buf)) throw new Error("API mengembalikan gambar, bukan video");
  if (!isMp4Like(buf)) throw new Error("Hasil API bukan video yang valid");
  return buf;
}

async function processViaApi(inputBuf) {
  let lastErr = null;
  for (const up of UPLOADERS) {
    let url;
    try {
      url = await up.upload(inputBuf);
      if (!/^https?:\/\//i.test(url)) throw new Error(`upload ${up.name} gagal`);
    } catch (e) {
      console.error(`[FOTOLIVE] uploader ${up.name}:`, e.message);
      lastErr = e;
      continue;
    }
    try {
      return await callApi(url);
    } catch (e) {
      console.error(`[FOTOLIVE] API via ${up.name}:`, e.message);
      lastErr = e;
      // coba host lain hanya kalau masalahnya API tidak bisa mengunduh link
      if (!/unduh|download|link|url|fetch|timeout|ECONN|ENOTFOUND|HTTP 5/i.test(String(e.message))) throw e;
    }
  }
  throw lastErr || new Error("Semua server upload gagal");
}

// ─── Tombol "Simpan MP4" (untuk Android) ────────────────────────────────────
// Foto Live dikirim sebagai pesan foto, jadi Android menyimpan sampulnya (JPG).
// Tombol ini mengirim versi video biasa supaya bisa disimpan sebagai MP4.
// MP4 disimpan di disk sementara (bukan memori) supaya tetap ada walau modul dimuat ulang.
const MP4_TTL = 30 * 60 * 1000; // 30 menit
const CACHE_DIR = path.join(os.tmpdir(), "fotolive-mp4");
try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch {}
try { // bersihkan sisa file lama saat bot start
  for (const f of fs.readdirSync(CACHE_DIR)) {
    const fp = path.join(CACHE_DIR, f);
    if (Date.now() - fs.statSync(fp).mtimeMs > MP4_TTL) fs.rmSync(fp, { force: true });
  }
} catch {}

function cacheMp4(buf) {
  const key = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const fp = path.join(CACHE_DIR, `${key}.mp4`);
  fs.writeFileSync(fp, buf);
  setTimeout(() => fs.rmSync(fp, { force: true }), MP4_TTL).unref?.();
  return key;
}

// cadangan kalau Rich Message ditolak: inline keyboard biasa
const mp4Markup = (key) => ({
  inline_keyboard: [[{ text: "📥 Simpan MP4", callback_data: `flmp4:${key}` }]],
});

/** Inti: dipanggil saat tombol "Simpan MP4" ditekan → bot langsung kirim video MP4 ke chat. */
async function sendMp4ForCallback(tg, cq) {
  const m = /^flmp4:([a-z0-9]+)$/.exec(String(cq?.data || ""));
  if (!m) return;
  console.log("[FOTOLIVE] tombol Simpan MP4 ditekan:", m[1]);

  const answer = (text, alert = false) =>
    tg.callApi("answerCallbackQuery", { callback_query_id: cq.id, text, show_alert: alert }).catch(() => {});

  const fp = path.join(CACHE_DIR, `${m[1]}.mp4`);
  if (!fs.existsSync(fp)) return answer("Sudah kedaluwarsa, buat ulang ya", true);
  await answer("Mengirim MP4...");

  const msg = cq.message;
  const chatId = msg?.chat?.id ?? cq.from?.id;
  const thread = msg?.is_topic_message && msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {};
  const file = () => ({ source: fs.readFileSync(fp), filename: "fotolive.mp4" });

  try {
    try {
      await tg.sendVideo(chatId, file(), {
        supports_streaming: true,
        ...thread,
        ...(msg?.message_id ? { reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } } : {}),
      });
    } catch (e1) {
      console.error("[FOTOLIVE] sendVideo (reply) gagal, coba tanpa reply:", e1.response?.description || e1.message);
      await tg.sendVideo(chatId, file(), { supports_streaming: true, ...thread });
    }
    console.log("[FOTOLIVE] MP4 terkirim ke chat", chatId);
  } catch (e) {
    console.error("[FOTOLIVE] kirim MP4 gagal:", e.response?.description || e.message);
    await tg.sendMessage(chatId, `❌ Gagal mengirim MP4: ${String(e.response?.description || e.message).slice(0, 150)}`).catch(() => {});
  }
}

// Cara pasang manual (opsional, hanya jika hook otomatis di bawah gagal):
//   bot.use(fotoliveCallback);   // taruh paling atas di file utama bot
export const fotoliveMp4Action = (ctx) => sendMp4ForCallback(ctx.telegram, ctx.callbackQuery);
export async function fotoliveCallback(ctx, next) {
  const data = ctx.callbackQuery?.data;
  if (typeof data === "string" && data.startsWith("flmp4:")) return fotoliveMp4Action(ctx);
  return next();
}

// ─── Pasang otomatis (tanpa edit file utama bot) ────────────────────────────
// Menyisipkan pemeriksa di Telegraf.handleUpdate: update tombol "flmp4:" langsung ditangani di sini,
// sebelum handler lain, jadi tidak ada lagi langkah "daftarkan handler" di file utama.
try {
  const { Telegraf } = require("telegraf");
  if (Telegraf?.prototype?.handleUpdate && !Telegraf.prototype.__fotoliveMp4Hook) {
    const origHandleUpdate = Telegraf.prototype.handleUpdate;
    Telegraf.prototype.handleUpdate = function (update, ...rest) {
      const cq = update?.callback_query;
      if (typeof cq?.data === "string" && cq.data.startsWith("flmp4:")) {
        sendMp4ForCallback(this.telegram, cq).catch((e) => console.error("[FOTOLIVE] handler tombol error:", e.message));
        return Promise.resolve();
      }
      return origHandleUpdate.call(this, update, ...rest);
    };
    Telegraf.prototype.__fotoliveMp4Hook = true;
    console.log("[FOTOLIVE] hook tombol Simpan MP4 terpasang");
  }
} catch (e) {
  console.warn(`[FOTOLIVE] hook otomatis gagal (${e.message}); pasang manual: bot.use(fotoliveCallback)`);
}

// ─── Kirim ───────────────────────────────────────────────────────────────────
async function sendLive(ctx, videoBuf, coverBuf) {
  const msg = ctx.message;
  const payload = {
    chat_id: ctx.chat.id,
    live_photo: { source: videoBuf, filename: "livephoto.mp4" },
    photo: { source: coverBuf, filename: "livephoto.jpg" },
    reply_parameters: JSON.stringify({ message_id: msg.message_id, allow_sending_without_reply: true }),
  };
  if (msg.is_topic_message && msg.message_thread_id) payload.message_thread_id = msg.message_thread_id;
  return ctx.telegram.callApi("sendLivePhoto", payload);
}

function pickVideo(ctx) {
  const msg = ctx.message;
  for (const src of [msg, msg?.reply_to_message].filter(Boolean)) {
    if (src.video) return src.video;
    if (src.animation) return src.animation;
    if (src.video_note) return src.video_note;
    if (src.document?.mime_type?.startsWith("video/")) return src.document;
  }
  return null;
}

// ─── Teks Rich Message ───────────────────────────────────────────────────────
// Format mengikuti lib/richReply.js: baris judul <b>..</b> → heading, baris "Label: nilai" → tabel,
// sisanya → paragraf/kartu. Balasan lewat ctx.reply otomatis dikirim sebagai Rich Message
// (dan otomatis jatuh ke teks biasa kalau Telegram menolak).
// Catatan: awalan "Cara Pakai" / ❌ membuat koin otomatis dikembalikan (lib/coin.js).
const HTML = { parse_mode: "HTML" };

const helpText = () =>
  "<b>Cara Pakai Foto Live 📸</b>\n\n" +
  "Cara 1: Reply video dengan /fotolive\n" +
  "Cara 2: Kirim video dengan caption /fotolive\n" +
  "Hasil: Foto Live (Foto Motion) bersuara\n" +
  "Android: Tekan tombol Simpan MP4 untuk video\n" +
  "iPhone: Tersimpan sebagai Foto Live\n" +
  `Durasi: Maks ${LIVE_MAX_SEC} detik pertama video\n` +
  "Ukuran: Maks 20 MB\n\n" +
  "Alias: /livephoto dan /fotomotion";

const statusText = (step, via) =>
  "<b>⏳ Membuat Foto Live</b>\n\n" +
  `Status: ${escH(step)}\n` +
  `Proses: ${via}`;

const resultText = ({ duration, size, audio, viaApi }) =>
  "<b>✅ Foto Live Siap</b>\n\n" +
  `Durasi: ${escH(duration.toFixed(1))} detik\n` +
  `Ukuran: ${escH(formatBytes(size))}\n` +
  `Suara: ${audio ? "Aktif 🔊" : "Tidak ada"}\n` +
  `Diproses: ${viaApi ? "API Foto Live iPhone" : "Lokal (API sedang bermasalah)"}\n\n` +
  "💡 iPhone: simpan seperti biasa (Foto Live). Android: tekan tombol Simpan MP4 untuk mendapat videonya.";

// Versi Rich HTML (Bot API 10.3): hanya tag yang didukung (h3, table, p, tg-button-row).
// Tombol memakai <tg-button-row align="center"> supaya tepat di tengah.
const resultHtml = ({ duration, size, audio, viaApi }, key) => {
  const row = (k, v) => `<tr><td><b>${k}</b></td><td>${escH(v)}</td></tr>`;
  return (
    "<h3>✅ Foto Live Siap</h3>" +
    "<table bordered>" +
    row("Durasi", `${duration.toFixed(1)} detik`) +
    row("Ukuran", formatBytes(size)) +
    row("Suara", audio ? "Aktif 🔊" : "Tidak ada") +
    row("Diproses", viaApi ? "API Foto Live iPhone" : "Lokal (API sedang bermasalah)") +
    "</table>" +
    "<p>💡 iPhone: simpan seperti biasa (Foto Live). Android: tekan tombol Simpan MP4 untuk mendapat videonya.</p>" +
    (key
      ? `<tg-button-row align="center"><tg-button type="callback_data" style="primary" data="flmp4:${key}">📥 Simpan MP4</tg-button></tg-button-row>`
      : "")
  );
};

/** Kirim hasil sebagai Rich Message + tg-button; kalau ditolak, jatuh ke teks + inline keyboard biasa. */
async function sendResult(ctx, stats, replyTo, key) {
  const reply_parameters = { message_id: replyTo, allow_sending_without_reply: true };
  const msg = ctx.message;
  const thread = msg.is_topic_message && msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {};
  try {
    return await ctx.telegram.callApi("sendRichMessage", {
      chat_id: ctx.chat.id,
      rich_message: { html: resultHtml(stats, key) },
      reply_parameters,
      ...thread,
    });
  } catch (e) {
    console.error("[FOTOLIVE] sendRichMessage gagal, pakai teks + inline keyboard:", e.response?.description || e.message);
  }
  return ctx.reply(resultText(stats), { ...HTML, reply_parameters, ...(key ? { reply_markup: mp4Markup(key) } : {}) });
}

const errorText = (msg) =>
  "<b>❌ Gagal Membuat Foto Live</b>\n\n" +
  `Penyebab: ${escH(String(msg).slice(0, 200))}\n` +
  "Saran: Coba lagi, atau kirim video lain yang lebih pendek";

export default {
  command: ["fotolive"],
  category: "tools",
  description: "Ubah video jadi Foto Live/Foto Motion bersuara (reply atau caption video)",
  loading: false, // pesan tunggu sendiri
  cooldown: 20000,
  run: async (ctx) => {
    const vid = pickVideo(ctx);
    if (!vid) return ctx.reply(helpText(), HTML);
    if (vid.file_size && vid.file_size > TG_DOWNLOAD_LIMIT) {
      return ctx.reply(errorText("Video terlalu besar (maks 20 MB)"), HTML);
    }

    const wait = await ctx.reply(statusText("Mengunduh video", "Menyiapkan"), HTML);
    // edit pesan tunggu (ikut jadi Rich Message); error "not modified" dll diabaikan
    const setStatus = (step, via = "API Foto Live iPhone") =>
      ctx.telegram.editMessageText(ctx.chat.id, wait.message_id, undefined, statusText(step, via), HTML).catch(() => {});
    const typing = setInterval(() => ctx.sendChatAction("upload_video").catch(() => {}), 4500);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fotolive-"));

    try {
      const link = await ctx.telegram.getFileLink(vid.file_id);
      const inputBuf = await getBuffer(link.href, 90000);
      if (inputBuf.length < 1000) throw new Error("File video tidak valid");

      const inPath = path.join(dir, "input.mp4");
      fs.writeFileSync(inPath, inputBuf);
      const inInfo = await probe(inPath);
      if (!inInfo.hasVideo) throw new Error("File yang dikirim bukan video");

      // 1) normalisasi: H.264+AAC, ≤10 dtk, ≤10 MB (file kecil & standar → lebih mudah diproses API)
      await setStatus("Menyiapkan video", "Normalisasi");
      const prePath = path.join(dir, "pre.mp4");
      await encodeLive(inPath, inInfo.hasAudio ? [inPath] : [], prePath);
      const preInfo = await probe(prePath);

      // 2) proses lewat API; kalau API gagal total, pakai hasil normalisasi (lokal)
      await setStatus("Memproses lewat API");
      const livePath = path.join(dir, "live.mp4");
      let viaApi = true;
      try {
        const apiBuf = await processViaApi(fs.readFileSync(prePath));
        const apiPath = path.join(dir, "api.mp4");
        fs.writeFileSync(apiPath, apiBuf);
        const apiInfo = await probe(apiPath);
        if (!apiInfo.hasVideo) throw new Error("Hasil API tidak punya video");
        // pastikan format Telegram dan suara tidak hilang (cadangan: suara dari video normalisasi)
        await setStatus("Menyiapkan Foto Live");
        const audioSources = [];
        if (apiInfo.hasAudio) audioSources.push(apiPath);
        if (preInfo.hasAudio) audioSources.push(prePath);
        await encodeLive(apiPath, audioSources, livePath);
      } catch (e) {
        console.error("[FOTOLIVE] API gagal, pakai hasil lokal:", e.message);
        viaApi = false;
        fs.copyFileSync(prePath, livePath);
      }

      // 3) foto sampul
      const info = await probe(livePath);
      const coverPath = path.join(dir, "cover.jpg");
      await extractCover(livePath, coverPath, info.duration);

      const videoBuf = fs.readFileSync(livePath);

      // versi MP4 untuk tombol: ditambah efek zoom + freeze (Foto Live tetap memakai video asli)
      let mp4Buf = videoBuf;
      try {
        await setStatus("Membuat versi MP4 (zoom + dissolve + freeze)", viaApi ? "API Foto Live iPhone" : "Lokal");
        const effPath = path.join(dir, "effect.mp4");
        await encodeEffectMp4(livePath, coverPath, effPath, info);
        mp4Buf = fs.readFileSync(effPath);
      } catch (e) {
        console.error("[FOTOLIVE] efek MP4 gagal, pakai video asli:", e.message);
      }
      const coverBuf = fs.readFileSync(coverPath);

      // 4) kirim Foto Live (tanpa caption; info lengkap dikirim sebagai Rich Message)
      await setStatus("Mengirim Foto Live", viaApi ? "API Foto Live iPhone" : "Lokal");
      let sent;
      let isLive = true; // false kalau jatuh ke video biasa (sudah MP4, tombol tidak perlu)
      try {
        sent = await sendLive(ctx, videoBuf, coverBuf);
      } catch (e) {
        isLive = false;
        // Server Bot API / Telegram belum mendukung sendLivePhoto → kirim video biasa (tetap bersuara)
        console.error("[FOTOLIVE] sendLivePhoto gagal:", e.message);
        sent = await ctx.replyWithVideo(
          { source: videoBuf, filename: "fotolive.mp4" },
          { supports_streaming: true }
        );
      }

      await sendResult(
        ctx,
        { duration: info.duration, size: videoBuf.length, audio: info.hasAudio, viaApi },
        sent?.message_id || ctx.message.message_id,
        isLive ? cacheMp4(mp4Buf) : null
      );
    } catch (err) {
      console.error("[FOTOLIVE ERROR]", err);
      await ctx.reply(errorText(err.response?.data?.message || err.message), HTML);
    } finally {
      clearInterval(typing);
      ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  },
};