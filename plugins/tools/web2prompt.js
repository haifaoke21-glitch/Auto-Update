import axios from "axios";
import { sendRich, h } from "../../src/lib/rich.js";

const API = "https://apiii-xrina.my.id/tools/web2prompt";

export default {
  command: ["web2prompt"],
  category: "tools",
  description: "Ubah website menjadi prompt AI + design system. Contoh: /web2prompt https://example.com",
  cooldown: 20000,
  run: async (ctx, { text }) => {
    const url = (text || "").trim();
    if (!url || !/^https?:\/\//i.test(url)) return ctx.reply("Contoh: /web2prompt https://example.com");
    const wait = await ctx.reply("<tg-emoji emoji-id=\"5454415424319931791\">⏳</tg-emoji> Menganalisis website...", { parse_mode: "HTML" });
    try {
      const { data } = await axios.get(API, { params: { url }, timeout: 90000, validateStatus: () => true });
      const d = data?.data || data || {};
      const prompt = String(d.prompt || d.result || "").trim();
      if (!prompt) throw new Error(data?.message || "Gagal generate prompt");
      const cut = prompt.length > 3800 ? prompt.slice(0, 3790) + "…" : prompt;
      const view = {
        rich: `<div><h2><tg-emoji emoji-id="6095843123252957701">✨</tg-emoji> Web to Prompt</h2><p><b>Target:</b> ${h(d.target || url)}</p><blockquote>${h(cut)}</blockquote><p><i>Prompt siap dipakai untuk recreate tampilan website.</i></p></div>`,
        legacy: `<b>Web to Prompt</b>\n\nTarget: ${h(d.target || url)}\n\n<pre>${h(cut)}</pre>`,
      };
      await sendRich(ctx.telegram, ctx.chat.id, view);
    } catch (e) {
      await ctx.reply(`<tg-emoji emoji-id="5210952531676504517">❌</tg-emoji> Gagal: ${h(e.message)}`, { parse_mode: "HTML" });
    } finally {
      ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    }
  },
};
