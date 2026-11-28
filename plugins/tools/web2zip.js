import axios from "axios";
import { sendRich, h, richTable } from "../../src/lib/rich.js";

const API = "https://apiii-xrina.my.id/tools/webtozip";

export default {
  command: ["web2zip"],
  category: "tools",
  description: "Ubah seluruh isi website menjadi file ZIP. Contoh: /web2zip https://example.com",
  cooldown: 15000,
  run: async (ctx, { text }) => {
    const url = (text || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) return ctx.reply("Contoh: /web2zip https://example.com");
    const wait = await ctx.reply("<tg-emoji emoji-id=\"5454415424319931791\">⏳</tg-emoji> Mengunduh website...", { parse_mode: "HTML" });
    try {
      const { data } = await axios.get(API, { params: { url }, timeout: 60000, validateStatus: () => true });
      const d = data?.data || data || {};
      if (!d.download_url) throw new Error(data?.message || "Gagal membuat ZIP");
      const table = richTable(
        ["Info", "Value"],
        [
          ["Domain", h(d.domain || "-")],
          ["File", h(d.file_name || "-")],
          ["Total Files", String(d.total_files || 0)],
        ]
      );
      const view = {
        rich: `<div><h2><tg-emoji emoji-id="6120946172010959542">✅</tg-emoji> Web to ZIP</h2>${table}<p><a href="${h(d.download_url)}">⬇️ Download ZIP</a></p></div>`,
        legacy: `<b>Web to ZIP</b>\n\n• Domain: ${h(d.domain)}\n• File: ${h(d.file_name)}\n• Total: ${d.total_files}\n\n<a href="${h(d.download_url)}">Download ZIP</a>`,
      };
      await sendRich(ctx.telegram, ctx.chat.id, view);
    } catch (e) {
      await ctx.reply(`<tg-emoji emoji-id="5210952531676504517">❌</tg-emoji> Gagal: ${h(e.message)}`, { parse_mode: "HTML" });
    } finally {
      ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    }
  },
};
