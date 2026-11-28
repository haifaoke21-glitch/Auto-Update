import axios from "axios";
import { sendRich, h, richTable } from "../../src/lib/rich.js";

const API = "https://apiii-xrina.my.id/search/cekplat";

export default {
  command: ["cekplat"],
  category: "search",
  description: "Cek wilayah, daerah, dan kantor Samsat dari plat nomor. Contoh: /cekplat B1234ABC",
  cooldown: 5000,
  run: async (ctx, { text }) => {
    const plat = (text || "").trim().toUpperCase().replace(/\s+/g, "");
    if (!plat || plat.length < 3) return ctx.reply("Contoh: /cekplat B1234ABC");
    const wait = await ctx.reply("<tg-emoji emoji-id=\"5454415424319931791\">⏳</tg-emoji> Mengecek plat...", { parse_mode: "HTML" });
    try {
      const { data } = await axios.get(API, { params: { plat }, timeout: 15000, validateStatus: () => true });
      const d = data?.data || data || {};
      if (!d.plat_nomor && !d.provinsi) throw new Error(data?.message || "Plat tidak ditemukan");
      const table = richTable(
        ["Info", "Detail"],
        [
          ["Plat", h(d.plat_nomor || plat)],
          ["Provinsi", h(d.provinsi || "-")],
          ["Daerah", h(d.daerah || "-")],
          ["Samsat", h(d.samsat || "-")],
          ["Alamat", h(d.alamat || "-")],
        ]
      );
      const view = {
        rich: `<div><h2><tg-emoji emoji-id="6120946172010959542">🚗</tg-emoji> Cek Plat</h2>${table}</div>`,
        legacy: `<b>Cek Plat</b>\n\n• Plat: ${h(d.plat_nomor)}\n• Provinsi: ${h(d.provinsi)}\n• Daerah: ${h(d.daerah)}\n• Samsat: ${h(d.samsat)}\n• Alamat: ${h(d.alamat)}`,
      };
      await sendRich(ctx.telegram, ctx.chat.id, view);
    } catch (e) {
      await ctx.reply(`<tg-emoji emoji-id="5210952531676504517">❌</tg-emoji> Gagal: ${h(e.message)}`, { parse_mode: "HTML" });
    } finally {
      ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    }
  },
};
