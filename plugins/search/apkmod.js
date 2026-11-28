import axios from "axios";
import { sendRich, h, richTable } from "../../src/lib/rich.js";

const API = "https://apiii-xrina.my.id/search/apkmod";

export default {
  command: ["apkmod"],
  category: "search",
  description: "Cari aplikasi/game MOD APK di liteapks. Contoh: /apkmod whatsapp atau link liteapks",
  cooldown: 8000,
  run: async (ctx, { text }) => {
    const q = (text || "").trim();
    if (!q) return ctx.reply("Contoh: /apkmod whatsapp");
    const wait = await ctx.reply("<tg-emoji emoji-id=\"5454415424319931791\">⏳</tg-emoji> Mencari MOD APK...", { parse_mode: "HTML" });
    try {
      const params = /^https?:\/\//i.test(q) ? { url: q } : { text: q };
      const { data } = await axios.get(API, { params, timeout: 25000, validateStatus: () => true });
      const payload = data?.data || data || {};
      const apps = payload.apps || (payload.top ? [payload.top] : (Array.isArray(payload) ? payload : []));
      if (!apps.length) throw new Error(data?.message || "Tidak ada aplikasi ditemukan");
      const top = apps[0] || {};
      const table = richTable(
        ["Field", "Value"],
        [
          ["Judul", h(top.title || top.name || "-")],
          ["Versi", h(top.version || top.versionClean || "-")],
          ["Ukuran", h(top.size || "-")],
          ["Rating", h(String(top.rating || "-"))],
          ["MOD", h(top.mods || top.mod || "-")],
          ["URL", h(top.url || "-")],
        ]
      );
      let list = "";
      if (apps.length > 1) {
        list = "<p><b>Hasil lain:</b></p><ul>" +
          apps.slice(1, 6).map(a => `<li>${h(a.title || a.name || "-")} (${h(a.version || "")})</li>`).join("") +
          "</ul>";
      }
      const view = {
        rich: `<div><h2><tg-emoji emoji-id="6120946172010959542">📱</tg-emoji> APK MOD</h2>${table}${list}</div>`,
        legacy: `<b>APK MOD</b>\n\n• ${h(top.title)}\n• Versi: ${h(top.version)}\n• Size: ${h(top.size)}\n• ${h(top.url)}`,
      };
      await sendRich(ctx.telegram, ctx.chat.id, view);
    } catch (e) {
      await ctx.reply(`<tg-emoji emoji-id="5210952531676504517">❌</tg-emoji> Gagal: ${h(e.message)}`, { parse_mode: "HTML" });
    } finally {
      ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    }
  },
};