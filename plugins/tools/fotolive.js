import axios from "axios";
import fs from "fs";
import path from "path";
import os from "os";
import FormData from "form-data";
import { formatBytes } from "../../src/lib/util.js";
import { sendRich, h } from "../../src/lib/rich.js";
import { Agent as HttpsAgent } from "https";

const API = "https://api.ikyyxd.my.id/tools/fotolive-iphone";
const MAX_SIZE = 50 * 1024 * 1024; // 50MB
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

// Force IPv4 untuk hindari ENETUNREACH IPv6
const ipv4Agent = new HttpsAgent({ family: 4 });

function tempPath(ext = "mp4") {
  return path.join(os.tmpdir(), `fotolive-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`);
}

async function downloadToFile(ctx, fileId) {
  const link = await ctx.telegram.getFileLink(fileId);
  const dest = tempPath("mp4");

  const res = await axios.get(link.href, {
    responseType: "arraybuffer",
    timeout: 120000,
    maxContentLength: MAX_SIZE + 1024 * 1024,
    httpsAgent: ipv4Agent,
    headers: { "User-Agent": UA },
  });

  const buffer = Buffer.from(res.data);
  if (buffer.length > MAX_SIZE) throw new Error("Video terlalu besar (maks 50MB)");
  if (buffer.length < 1000) throw new Error("File video tidak valid");

  fs.writeFileSync(dest, buffer);
  return dest;
}

const UPLOADERS = [
  {
    name: "tmpfiles",
    async upload(filePath) {
      const form = new FormData();
      form.append("file", fs.createReadStream(filePath), {
        filename: "video.mp4",
        contentType: "video/mp4",
      });
      const { data } = await axios.post("https://tmpfiles.org/api/v1/upload", form, {
        timeout: 180000,
        maxBodyLength: Infinity,
        httpsAgent: ipv4Agent,
        headers: { ...form.getHeaders(), "User-Agent": UA },
      });
      let url = data?.data?.url || "";
      if (url) url = url.replace("tmpfiles.org/", "tmpfiles.org/dl/");
      return url;
    },
  },
  {
    name: "litterbox",
    async upload(filePath) {
      const form = new FormData();
      form.append("reqtype", "fileupload");
      form.append("time", "1h");
      form.append("fileToUpload", fs.createReadStream(filePath), {
        filename: "video.mp4",
        contentType: "video/mp4",
      });
      const { data } = await axios.post("https://litterbox.catbox.moe/resources/internals/api.php", form, {
        timeout: 180000,
        maxBodyLength: Infinity,
        httpsAgent: ipv4Agent,
        headers: { ...form.getHeaders(), "User-Agent": UA },
      });
      return typeof data === "string" ? data.trim() : "";
    },
  },
  {
    name: "catbox",
    async upload(filePath) {
      const form = new FormData();
      form.append("reqtype", "fileupload");
      form.append("fileToUpload", fs.createReadStream(filePath), {
        filename: "video.mp4",
        contentType: "video/mp4",
      });
      const { data } = await axios.post("https://catbox.moe/user/api.php", form, {
        timeout: 180000,
        maxBodyLength: Infinity,
        httpsAgent: ipv4Agent,
        headers: { ...form.getHeaders(), "User-Agent": UA },
      });
      return typeof data === "string" ? data.trim() : "";
    },
  },
];

async function callFotoliveApi(publicUrl) {
  const apiUrl = `${API}?url=${encodeURIComponent(publicUrl)}`;

  const res = await axios.get(apiUrl, {
    responseType: "arraybuffer",
    timeout: 180000,
    maxContentLength: 100 * 1024 * 1024,
    httpsAgent: ipv4Agent,
    headers: { "User-Agent": UA },
    validateStatus: () => true,
  });

  let buf = Buffer.from(res.data);
  const contentType = String(res.headers["content-type"] || "").toLowerCase();
  const looksJson = contentType.includes("json") || buf.subarray(0, 1).toString() === "{";

  if (looksJson) {
    let json;
    try {
      json = JSON.parse(buf.toString("utf8"));
    } catch {
      throw new Error("Respons API tidak valid");
    }

    if (json.success === false || json.status === false || json.error) {
      throw new Error(json.message || json.error || "API mengembalikan error");
    }

    const resultUrl =
      json.result?.url ||
      json.result?.download ||
      json.data?.url ||
      json.data?.download ||
      json.url ||
      json.download ||
      (typeof json.result === "string" ? json.result : null) ||
      (typeof json.data === "string" ? json.data : null);

    if (!resultUrl) throw new Error("API tidak memberikan link hasil");

    const dl = await axios.get(resultUrl, {
      responseType: "arraybuffer",
      timeout: 120000,
      maxContentLength: 100 * 1024 * 1024,
      httpsAgent: ipv4Agent,
      headers: { "User-Agent": UA },
    });
    buf = Buffer.from(dl.data);
  } else if (res.status >= 400) {
    throw new Error(`API error HTTP ${res.status}`);
  }

  if (buf.length < 500) throw new Error("Hasil terlalu kecil / tidak valid");
  return buf;
}

async function processFotolive(inputPath) {
  let lastErr = null;

  for (const up of UPLOADERS) {
    let url;
    try {
      url = await up.upload(inputPath);
      if (!/^https?:\/\//i.test(url)) throw new Error(`upload ${up.name} gagal`);
    } catch (e) {
      console.error(`[FOTOLIVE] uploader ${up.name}:`, e.message);
      lastErr = e;
      continue;
    }

    try {
      return await callFotoliveApi(url);
    } catch (e) {
      console.error(`[FOTOLIVE] API via ${up.name}:`, e.message);
      lastErr = e;
      if (!/unduh|download|link|url|fetch|timeout|ECONN|ENOTFOUND|EAI_AGAIN/i.test(String(e.message))) throw e;
    }
  }

  throw lastErr || new Error("Semua server upload gagal");
}

export default {
  command: ["fotolive"],
  category: "tools",
  description: "Ubah video jadi Foto Live iPhone (reply video / caption video)",
  cooldown: 20000,
  run: async (ctx) => {
    const msg = ctx.message;
    const sources = [msg, msg?.reply_to_message].filter(Boolean);
    let fileId = null;

    for (const src of sources) {
      if (src.video) fileId = src.video.file_id;
      else if (src.animation) fileId = src.animation.file_id;
      else if (src.document?.mime_type?.startsWith("video/")) fileId = src.document.file_id;
      if (fileId) break;
    }

    if (!fileId) {
      const view = {
        rich: `<div>
          <h2>📸 Foto Live iPhone</h2>
          <p>Reply sebuah video atau kirim video + caption dengan perintah <code>/fotolive</code></p>
          <p><i>Video akan diubah menjadi Live Photo iPhone.</i><br>
          <i>Maksimal 50MB.</i></p>
        </div>`,
        legacy: `<b>📸 Foto Live iPhone</b>\n\nReply sebuah video atau kirim video + caption dengan /fotolive\n\n<i>Video akan diubah menjadi Live Photo iPhone.</i>\n<i>Maksimal 50MB.</i>`,
      };
      return sendRich(ctx.telegram, ctx.chat.id, view);
    }

    let inputPath = null;
    let resultPath = null;

    const waitView = {
      rich: `<div><h2>⏳ Sedang membuat Foto Live iPhone</h2><p>Mohon tunggu...</p></div>`,
      legacy: `⏳ Sedang membuat Foto Live iPhone...\nMohon tunggu...`,
    };
    const wait = await sendRich(ctx.telegram, ctx.chat.id, waitView);

    const typing = setInterval(() => ctx.sendChatAction("upload_document").catch(() => {}), 4000);

    try {
      inputPath = await downloadToFile(ctx, fileId);
      const resultBuf = await processFotolive(inputPath);

      try { fs.unlinkSync(inputPath); } catch {}
      inputPath = null;

      let filename = "fotolive.zip";
      let ext = "zip";
      if (resultBuf.slice(0, 4).toString() === "PK\x03\x04") {
        filename = "fotolive-iphone.zip";
        ext = "zip";
      } else if (resultBuf.slice(4, 8).toString().includes("ftyp")) {
        filename = "fotolive.mov";
        ext = "mov";
      } else {
        filename = "fotolive.heic";
        ext = "heic";
      }

      resultPath = tempPath(ext);
      fs.writeFileSync(resultPath, resultBuf);

      const captionView = {
        rich: `<div>
          <h2>✅ Foto Live iPhone Selesai</h2>
          <p>Ukuran: <b>${h(formatBytes(resultBuf.length))}</b></p>
          <p><i>Simpan file ini lalu import ke Photos di iPhone untuk Live Photo.</i></p>
        </div>`,
        legacy: `✅ <b>Foto Live iPhone Selesai</b>\nUkuran: ${formatBytes(resultBuf.length)}\n\n<i>Simpan file ini lalu import ke Photos di iPhone untuk Live Photo.</i>`,
      };

      await ctx.replyWithDocument(
        { source: resultPath, filename },
        { caption: captionView.legacy, parse_mode: "HTML" }
      );
    } catch (err) {
      console.error("[FOTOLIVE ERROR]", err);
      const errView = {
        rich: `<div><h2>❌ Gagal membuat Foto Live</h2><p>${h(err.message)}</p></div>`,
        legacy: `❌ Gagal membuat Foto Live: ${h(err.message)}`,
      };
      await sendRich(ctx.telegram, ctx.chat.id, errView);
    } finally {
      clearInterval(typing);
      if (wait?.message_id) {
        ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
      }
      if (inputPath) try { fs.unlinkSync(inputPath); } catch {}
      if (resultPath) try { fs.unlinkSync(resultPath); } catch {}
    }
  },
};
