import axios from "axios";
import { sendRich, h } from "../../src/lib/rich.js";

const API = "https://apiii-xrina.my.id/search/cc-search";

export default {
  command: ["ccsearch"],
  category: "search",
  description: "Cari template CapCut. Contoh: /ccsearch anime edit",
  cooldown: 8000,
  run: async (ctx, { text }) => {
    const q = (text || "").trim();
    if (!q) return ctx.reply("Contoh: /ccsearch anime edit");
    const wait = await ctx.reply("<tg-emoji emoji-id=\"5454415424319931791\">⏳</tg-emoji> Mencari template...", { parse_mode: "HTML" });
    try {
      const { data } = await axios.get(API, { params: { q }, timeout: 20000, validateStatus: () => true });
      const items = Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []);
      if (!items.length) throw new Error(data?.message || "Tidak ada hasil");
      const show = items.slice(0, 5);
      let rich = `<div><h2><tg-emoji emoji-id="6120946172010959542">🎬</tg-emoji> CapCut Search</h2><p>Query: <b>${h(q)}</b> • ${items.length} hasil</p>`;
      let legacy = `<b>CapCut Search</b> — ${h(q)} (${items.length})\n\n`;
      for (const it of show) {
        const title = h(it.title || it.name || "Untitled");
        const cover = it.cover || it.thumbnail || "";
        const video = it.data || it.video || it.url || "";
        const dur = it.duration ? Math.round(Number(it.duration) / 1000) + "s" : "-";
        rich += `<div>${cover ? `<img src="${h(cover)}"/>` : ""}<p><b>${title}</b></p><p>Durasi: ${dur}</p>${video ? `<p><a href="${h(video)}">▶️ Video</a></p>` : ""}</div>`;
        legacy += `• <b>${title}</b> (${dur})\n  ${video ? h(video) : ""}\n\n`;
      }
      rich += `</div>`;
      await sendRich(ctx.telegram, ctx.chat.id, { rich, legacy });
    } catch (e) {
      await ctx.reply(`<tg-emoji emoji-id="5210952531676504517">❌</tg-emoji> Gagal: ${h(e.message)}`, { parse_mode: "HTML" });
    } finally {
      ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    }
  },
};