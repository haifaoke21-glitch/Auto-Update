import axios from "axios";
import { sendRich, h, richTable } from "../../src/lib/rich.js";

const API = "https://apiii-xrina.my.id/tools/trackip";

const safe = (v, def = "-") => (v == null || v === "" ? def : String(v));

const view = (d = {}) => {
  const rows = [
    ["IP", safe(d.ip)],
    ["Tipe", safe(d.type)],
    ["Negara", `${safe(d.country)} (${safe(d.country_code, "")})`.trim()],
    ["Region", safe(d.region)],
    ["Kota", safe(d.city)],
    ["Koordinat", d.latitude != null && d.longitude != null ? `${d.latitude}, ${d.longitude}` : "-"],
    ["ISP / Org", safe(d.isp || d.org)],
    ["ASN", safe(d.asn)],
    ["Timezone", safe(d.timezone)],
    ["Mata Uang", safe(d.currency || d.currency_name)],
    ["Bahasa", safe(d.languages || d.language)],
  ];
  const table = richTable(["Field", "Value"], rows.map(([k, v]) => [h(k), h(v)]));
  const mapLink = d.map || (d.latitude != null && d.longitude != null ? `https://www.google.com/maps?q=${d.latitude},${d.longitude}` : "");
  const map = mapLink ? `<p><a href="${h(mapLink)}">📍 Buka di Peta</a></p>` : "";
  const flag = d.flag_emoji || (d.country_code ? "🏳️" : "");
  return {
    rich: `<div><h2>${flag} Track IP</h2>${table}${map}</div>`,
    legacy: `<b>Track IP</b>\n\n${rows.map(([k, v]) => `• <b>${h(k)}:</b> ${h(v)}`).join("\n")}${map ? `\n\n${map}` : ""}`,
  };
};

export default {
  command: ["trackip"],
  category: "tools",
  description: "Lacak informasi alamat IP. Contoh: /trackip 8.8.8.8",
  cooldown: 5000,
  run: async (ctx, { text }) => {
    const ip = (text || "").trim();
    if (!ip || !/^[\d.:a-fA-F]+$/.test(ip)) return ctx.reply("Contoh: /trackip 8.8.8.8");
    const wait = await ctx.reply("<tg-emoji emoji-id=\"5454415424319931791\">⏳</tg-emoji> Melacak IP...", { parse_mode: "HTML" });
    try {
      const { data } = await axios.get(API, { params: { ip }, timeout: 15000, validateStatus: () => true });
      const payload = data?.data || data;
      if (!data?.status && !payload?.ip) throw new Error(data?.message || "IP tidak valid / API error");
      await sendRich(ctx.telegram, ctx.chat.id, view(payload));
    } catch (e) {
      await ctx.reply(`<tg-emoji emoji-id="5210952531676504517">❌</tg-emoji> Gagal: ${h(e.message)}`, { parse_mode: "HTML" });
    } finally {
      ctx.telegram.deleteMessage(ctx.chat.id, wait.message_id).catch(() => {});
    }
  },
};