// Tes menu Tools: alur lengkap dengan Telegram palsu + fetch palsu (tanpa jaringan).  Jalankan: npm test
import { createToolViews } from "../lib/tools/views.js";
import { createToolFlow } from "../lib/tools/flow.js";
import { parseRchwa } from "../lib/tools/rchwa.js";
import { isEmail, isMagicLink, findLink } from "../lib/tools/camprem.js";
import { enhanceVideo, videoOf } from "../lib/tools/hdvid.js";
import { formatBytes, isUrl } from "../lib/tools/util.js";
import { resolveCb, renderButtons, sendView, sendRichPhoto, setScratchChats } from "../lib/ui.js";
import { createScreens } from "../lib/screens.js";
import { buildMemberIdCardSvg, renderIdCard } from "../lib/tools/idcard.js";

let bad = 0;
const ok = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) bad++; };
const flat = (v) => v.rows.flat();
const actsOf = (html) => [...html.matchAll(/data="([^"]+)"/g)].map((m) => resolveCb(m[1]));

// ───────── fetch palsu ─────────
const hits = [];           // { url, method, body }
const fetchLog = [];       // semua payload keluar (untuk cek tidak ada reply_markup)
const VIDEO = Buffer.alloc(5000, 7);
let satriamFail = false;
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  hits.push({ url: u, method: opts.method || "GET", body: opts.body });
  if (opts.body instanceof FormData) fetchLog.push([...opts.body.entries()].map(([k, v]) => (typeof v === "string" ? v : `[file:${k}]`)).join("|"));
  else if (opts.body) fetchLog.push(String(opts.body));
  const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json" } });
  if (u.includes("amfind2")) {
    return u.includes("empty")
      ? json({ status: true, result: { video: { title: "Vid" }, author: {}, presets: [] } })
      : json({ status: true, result: { video: { title: 'Edit <keren> "AM"', platform: "tiktok", views: 12345 }, author: { nickname: "Budi" }, presets: ["https://alight.link/a1", { url: "https://alight.link/a2" }, "bukan-url"], scanned: { comments: 10, replies: 2 } } });
  }
  if (u.includes("rchv2")) return json({ status: true });
  if (u.includes("/api/satriam/send-link")) return satriamFail ? json({ message: "email ditolak" }, 400) : json({ success: true, link: "https://magic.example/x?token=1" });
  if (u.includes("/api/satriam/verify-link")) return json({ success: true, uid: "U123", planName: "Premium", validUntil: "2027-01-01" });
  if (u.includes("litterbox")) return new Response("https://litter.catbox.moe/x.mp4", { status: 200 });
  if (u.includes("apiii-xrina")) return new Response(VIDEO, { status: 200, headers: { "content-type": "video/mp4" } });
  if (u.startsWith("https://files.tg/video")) return new Response(Buffer.alloc(3000, 1), { status: 200 });
  if (u.startsWith("https://files.tg/avatar")) return new Response(Buffer.alloc(800, 2), { status: 200 });
  if (u.includes("api.telegram.org") && u.includes("sendRichMessage")) return json({ ok: true, result: { message_id: 900 } });
  return json({ error: "unhandled " + u }, 404);
};

// ───────── Telegram palsu ─────────
function fakeTg() {
  let id = 100;
  const t = { calls: [], deleted: [], docs: [], videos: [], actions: [] };
  const rec = (m, a) => t.calls.push({ m, a });
  const fresh = () => (t.lastId = ++id);
  t.callApi = async (m, a) => { rec(m, a); return m.startsWith("send") ? { message_id: fresh() } : true; };
  t.sendMessage = async (c, txt, o) => { rec("sendMessage", { c, txt, o }); return { message_id: fresh() }; };
  t.editMessageText = async (c, mid, x, txt, o) => { rec("editMessageText", { c, mid, txt, o }); return true; };
  t.deleteMessage = async (c, mid) => { t.deleted.push(mid); return true; };
  t.sendChatAction = async (c, a) => { t.actions.push(a); return true; };
  t.sendVideo = async (c, f, o) => { t.videos.push({ f, o }); rec("sendVideo", { o }); return { message_id: fresh() }; };
  t.sendDocument = async (c, f, o) => { t.docs.push({ f, o }); rec("sendDocument", { o }); return { message_id: fresh() }; };
  t.getFileLink = async (fid) => ({ href: `https://files.tg/${fid}` });
  t.getChat = async (k) => (String(k).includes("nobody") ? Promise.reject(new Error("chat not found")) : String(k).includes("grup") ? { id: -100, type: "supergroup", title: "Grup Seru" } : { id: 777, type: "private", first_name: "Sari", username: "sari", photo: {} });
  t.getUserProfilePhotos = async () => ({ photos: [[{ file_id: "avatar1" }]] });
  /** html rich terakhir (kirim atau edit) */
  t.lastHtml = () => { for (let i = t.calls.length - 1; i >= 0; i--) { const h = t.calls[i].a?.rich_message?.html; if (h) return h; } return ""; };
  return t;
}
const mkMsg = (o) => ({ message_id: 1, ...o });
const msgCtx = (tg, { text, from = { id: 5, first_name: "Andi" }, chat = { id: 5, type: "private" }, extra = {} } = {}) => ({
  telegram: tg, from, chat, message: mkMsg({ text, ...extra }), deleted: false,
  deleteMessage() { this.deleted = true; return Promise.resolve(true); },
});
const cbCtx = (tg, { from = { id: 5, first_name: "Andi" }, chat = { id: 5, type: "private" }, mid = 100 } = {}) => {
  const c = { telegram: tg, from, chat, alerts: [], callbackQuery: { message: { message_id: mid, chat } }, answerCbQuery(text, o) { c.alerts.push({ text, o }); return Promise.resolve(); } };
  return c;
};
const pressBtn = (html, pred) => actsOf(html).find(pred);

const TV = createToolViews();
const PNG = Buffer.from("PNGDATA");
const flow = (o = {}) => createToolFlow({ TV, botToken: "TOKEN", renderCard: async () => PNG, ...o });

// ───────── 1. layar: semua tombol = <tg-button> ─────────
const uid = 5;
const views = [
  TV.toolsView(), ...TV.TOOLS.map((t) => TV.promptView(t.id)), TV.procView(), TV.failView("amfind", "x", "y"), TV.noteView("i", "h", "b", "id"),
  TV.amfindView({ video: {}, author: {}, presets: ["https://a.b/c"], scanned: null }), TV.rchwaUsage("link"), TV.rchwaView("https://whatsapp.com/channel/x", ["❤️"]),
  TV.hdModeView(uid), TV.hdProcView("hd2x"), TV.hdDoneView("hd4x", "1 MB"),
  TV.idView({ id: "1", username: "-", name: "n", type: "User", premium: "-", language: "-", at: "x" }), TV.idChatView({ name: "g", type: "Grup", id: -1 }), TV.idNotFoundView("zz"),
  TV.cpEmailView(uid), TV.cpConfirmView(uid, "a@b.co"), TV.cpSendingView("a@b.co"), TV.cpSentView(uid, "a@b.co"), TV.cpFailSendView(uid, "a@b.co", "e"),
  TV.cpLinkView(uid, "a@b.co", "https://x"), TV.cpLinkView(uid, "a@b.co", null), TV.cpVerifyPromptView(uid), TV.cpVerifyFailView(uid, "e"), TV.cpDoneView("a@b.co", { uid: 1 }), TV.cpCancelledView(),
];
ok("menu Tools: tanpa tombol tool, hanya Kembali + Tutup", flat(TV.toolsView()).length === 2 && !flat(TV.toolsView()).some((b) => resolveCb(b.callback_data)?.t === "tool") && TV.TOOLS.length === 5);
ok("menu Tools: teks perintah memuat 5 command", ["/amfind", "/rchwa", "/hdvid", "/id", "/camprem"].every((c) => TV.toolsView().rich.includes(c)));
ok("semua layar Tools: tiap tombol = satu <tg-button>, callback_data valid ≤64 byte",
  views.every((v) => { const r = renderButtons(v.rows); return (r.match(/<tg-button /g) || []).length === flat(v).length && [...r.matchAll(/data="([^"]+)"/g)].every((m) => resolveCb(m[1]) && Buffer.byteLength(m[1]) <= 64); }));
ok("semua layar Tools: tanpa tag di luar yang sudah dipakai bot (tanpa <u>/<i>/<tg-spoiler>)", views.every((v) => !/<u>|<i>|<tg-spoiler|<tg-emoji/.test(v.rich)));
ok("hdModeView: tombol mode HD 2× / HD 4× / Cinematic", ["hd2x", "hd4x", "cinematic"].every((m) => actsOf(renderButtons(TV.hdModeView(uid).rows)).some((a) => a?.t === "hd" && a.m === m && a.u === uid)));
{
  const v = TV.amfindView({ video: { title: "<b>x</b>" }, author: {}, presets: ["bukan-url", "https://ok.id/a"], scanned: null }).rich;
  ok("amfindView: judul di-escape, preset non-URL bukan link, URL jadi link", v.includes("&lt;b&gt;x&lt;/b&gt;") && !/<a href="bukan-url"/.test(v) && /<a href="https:\/\/ok\.id\/a">/.test(v));
}

// ───────── 2. screens: Tools di menu utama ─────────
const S = createScreens({ ops: { pluginsDir: "plugins" }, gh: { repo: "o/r", branch: "main" }, autoBump: true });
ok("menu utama owner & non-owner punya tombol Tools", [S.homeView(true), S.homeView(false)].every((v) => flat(v).some((b) => resolveCb(b.callback_data)?.t === "tools" && /Tools/.test(b.text))));

// ───────── 3. parser & util ─────────
ok("parseRchwa: link + 1 emoji", JSON.stringify(parseRchwa("https://whatsapp.com/channel/abc ❤️")) === JSON.stringify({ link: "https://whatsapp.com/channel/abc", emojis: ["❤️"] }));
ok("parseRchwa: beberapa emoji (spasi / koma / |)", parseRchwa("https://whatsapp.com/channel/abc ❤️ 🔥,😂|👍").emojis.length === 4);
ok("parseRchwa: format emoji=", parseRchwa("https://whatsapp.com/channel/abc emoji=❤️,🔥").emojis.join() === "❤️,🔥");
ok("parseRchwa: error link / channel / emoji", parseRchwa("halo").error === "link" && parseRchwa("https://google.com ❤️").error === "channel" && parseRchwa("https://whatsapp.com/channel/abc").error === "emoji");
ok("isEmail / isMagicLink / isUrl / formatBytes", isEmail("a@b.co") && !isEmail("a@b") && isMagicLink("https://x.y/z") && !isMagicLink("x y") && isUrl("http://a.b") && formatBytes(2048) === "2.0 KB");
ok("findLink: cari link di respons bersarang", findLink({ a: { magicLink: "https://m.x/1" } }) === "https://m.x/1" && findLink({ ok: true }) === null);
ok("videoOf: video / animation / dokumen video / bukan video", videoOf({ video: { file_id: "a", file_size: 1 } }).fileId === "a" && videoOf({ animation: { file_id: "b" } }).fileId === "b" && videoOf({ document: { mime_type: "video/mp4", file_id: "c" } }).fileId === "c" && videoOf({ document: { mime_type: "text/plain", file_id: "d" } }) === null && videoOf(null) === null);

// enhanceVideo: pindah uploader bila API tak bisa unduh link
{
  const used = [];
  const ups = [{ name: "a", upload: async () => { used.push("a"); return "https://a/1.mp4"; } }, { name: "b", upload: async () => { used.push("b"); return "https://b/1.mp4"; } }];
  const api = async (url) => { if (url.startsWith("https://a")) throw new Error("API tidak bisa unduh link"); return Buffer.from("ok"); };
  const out = await enhanceVideo(Buffer.alloc(10), "hd2x", ups, api);
  ok("enhanceVideo: uploader pertama gagal diunduh -> pakai uploader berikutnya", used.join() === "a,b" && out.toString() === "ok");
  let err; try { await enhanceVideo(Buffer.alloc(10), "hd2x", ups, async () => { throw new Error("mode tidak valid"); }); } catch (e) { err = e; }
  ok("enhanceVideo: error bukan soal unduh -> langsung berhenti", err?.message === "mode tidak valid");
}

// ───────── 4. alur: /tools ─────────
{
  const tg = fakeTg(), f = flow();
  await f.commands.tools(msgCtx(tg), [], "");
  const c = tg.calls[0];
  ok("/tools: rich message, hanya 2 tg-button (Kembali, Tutup), tanpa reply_markup", c.m === "sendRichMessage" && (c.a.rich_message.html.match(/<tg-button /g) || []).length === 2 && !c.a.reply_markup);
}

// ───────── 5. alur: AM Find (tombol -> input -> hasil) ─────────
{
  const tg = fakeTg(), f = flow();
  const cb = cbCtx(tg);
  await f.onAction(cb, { t: "tool", n: "amfind" });
  const prompt = tg.calls.at(-1);
  ok("AM Find: tombol tool membuka layar prompt (edit pesan menu)", prompt.m === "editMessageText" && /AM Find/.test(prompt.a.rich_message.html) && /Kirim link/.test(prompt.a.rich_message.html));
  const consumed = await f.onMessage(msgCtx(tg, { text: "https://www.tiktok.com/@u/video/1" }));
  const html = tg.lastHtml();
  ok("AM Find: input URL diproses & hasil berisi preset", consumed && /Preset Alight Motion ditemukan \(3\)/.test(html) && /href="https:\/\/alight\.link\/a1"/.test(html) && /href="https:\/\/alight\.link\/a2"/.test(html));
  ok("AM Find: judul di-escape, views format id-ID", /Edit &lt;keren&gt; "AM"/.test(html) && /12\.345/.test(html));
  ok("AM Find: pesan prompt lama dihapus & hasil punya tombol Cari Lagi / Tools", tg.deleted.includes(100) && /Cari Lagi/.test(html) && actsOf(html).some((a) => a?.t === "tools"));
  ok("AM Find: sesi selesai (pesan berikutnya tidak dipakai)", (await f.onMessage(msgCtx(tg, { text: "https://x.y" }))) === false);
  const tg2 = fakeTg(), f2 = flow();
  await f2.commands.amfind(msgCtx(tg2, { text: "/amfind https://empty.example/v" }), ["https://empty.example/v"], "https://empty.example/v");
  ok("/amfind <url>: tanpa preset -> pesan 'tidak ada preset'", /Tidak ada preset/.test(tg2.lastHtml()));
  const tg3 = fakeTg(), f3 = flow();
  await f3.commands.amfind(msgCtx(tg3, { text: "/amfind halo" }), ["halo"], "halo");
  ok("/amfind bukan URL: pesan bantuan", /valid/.test(tg3.lastHtml()));
  const tg4 = fakeTg(), f4 = flow();
  await f4.commands.amfind(msgCtx(tg4, { text: "/amfind" }), [], "");
  ok("/amfind tanpa argumen: layar prompt + menunggu input", /Kirim link/.test(tg4.lastHtml()) && (await f4.onMessage(msgCtx(tg4, { text: "https://x.y/z" }))) === true);
}

// ───────── 6. alur: React CH WA ─────────
{
  const tg = fakeTg(), f = flow();
  await f.commands.rchwa(msgCtx(tg), ["https://whatsapp.com/channel/abc", "❤️", "🔥"], "https://whatsapp.com/channel/abc ❤️ 🔥");
  const call = hits.findLast((h) => h.url.includes("rchv2"));
  ok("/rchwa: API dipanggil dengan emoji digabung '|'", call && decodeURIComponent(call.url).includes("emoji=❤️|🔥"));
  ok("/rchwa: hasil sukses", /React Channel WA/.test(tg.lastHtml()) && /❤️ 🔥/.test(tg.lastHtml()));
  const tg2 = fakeTg(), f2 = flow();
  await f2.commands.rchwa(msgCtx(tg2), ["https://whatsapp.com/channel/abc"], "https://whatsapp.com/channel/abc");
  ok("/rchwa tanpa emoji: minta emoji", /minimal satu emoji/.test(tg2.lastHtml()));
}

// ───────── 7. alur: Info ID ─────────
{
  const tg = fakeTg(), f = flow();
  await f.commands.id(msgCtx(tg, { text: "/id" }), [], "");
  const photoReq = hits.findLast((h) => h.url.includes("api.telegram.org") && h.url.includes("sendRichMessage"));
  const rm = photoReq?.body instanceof FormData ? JSON.parse(photoReq.body.get("rich_message")) : null;
  ok("/id: kartu = rich message + gambar kartu (multipart) + tombol <tg-button>", rm && /tg:\/\/photo\?id=idcard/.test(rm.html) && /<tg-button /.test(rm.html) && /ID Pengguna/.test(rm.html) && photoReq.body.get("idcard") instanceof Blob && photoReq.body.get("idcard").type === "image/png");
  ok("/id: ID dalam <code> (ketuk untuk salin) & tabel ringkas 4 baris (tanpa Tipe Akun / Bahasa)", rm && /<code>5<\/code>/.test(rm.html) && /Premium/.test(rm.html) && !/Tipe Akun|Bahasa/.test(rm.html));
  const rmk = photoReq?.body instanceof FormData ? JSON.parse(photoReq.body.get("reply_markup")) : null;
  ok("/id: tombol Copy ID (copy_text = ID user, gaya danger)", rmk?.inline_keyboard?.[0]?.[0]?.copy_text?.text === "5" && rmk.inline_keyboard[0][0].style === "danger" && rmk.inline_keyboard[0][0].text === "Copy ID");
  // kartu gagal dibuat (mis. sharp belum terpasang) -> foto profil + tabel lengkap
  {
    const tgF = fakeTg(), fF = flow({ renderCard: async () => { throw new Error("sharp tidak ada"); } });
    await fF.commands.id(msgCtx(tgF, { text: "/id" }), [], "");
    const req = hits.findLast((h) => h.url.includes("sendRichMessage"));
    const m = JSON.parse(req.body.get("rich_message"));
    ok("/id: kartu gagal -> fallback foto profil + tabel lengkap", /tg:\/\/photo\?id=avatar/.test(m.html) && /Tipe Akun/.test(m.html) && /Bahasa/.test(m.html) && req.body.get("avatar") instanceof Blob);
  }
  // server menolak Copy ID -> kirim ulang tanpa tombol
  {
    const realFetch = globalThis.fetch; let n = 0;
    globalThis.fetch = async (u, o) => (String(u).includes("sendRichMessage") && o?.body instanceof FormData && o.body.get("reply_markup") && ++n
      ? new Response(JSON.stringify({ ok: false, description: "Bad Request: copy_text button not supported" }), { status: 400 })
      : realFetch(u, o));
    const tgR = fakeTg(), fR = flow();
    await fR.commands.id(msgCtx(tgR, { text: "/id" }), [], "");
    const last = hits.findLast((h) => h.url.includes("sendRichMessage"));
    globalThis.fetch = realFetch;
    ok("/id: Copy ID ditolak server -> kartu tetap terkirim tanpa tombol Copy ID (2x coba)", n === 2 && last.body instanceof FormData && !last.body.get("reply_markup") && last.body.get("idcard") instanceof Blob);
  }
  // pembangun kartu: SVG valid + isi field
  {
    const r = { id: "5", username: "@andi", name: "Andi <&> Budi", type: "User", premium: "YA", language: "ID", at: "x", avatar: Buffer.from("jpg") };
    let seen = null;
    await renderIdCard(r, { render: async (o) => (seen = o, PNG) });
    ok("renderIdCard: 6 field kartu (ID, Tipe, Username, Premium, Nama, Bahasa) + avatar data URI + tema crimson",
      seen.fields.map((f) => f.label).join() === "ID Pengguna,Tipe Akun,Username,Premium,Nama Akun,Bahasa" && seen.avatarBase64.startsWith("data:image/jpeg;base64,") && seen.theme === "crimson" && seen.title === "ID TELEGRAM");
    const svg = buildMemberIdCardSvg(seen);
    ok("buildMemberIdCardSvg: SVG 1000×560, teks di-escape, avatar tertanam", svg.includes('width="1000" height="560"') && svg.includes("Andi &lt;&amp;&gt; Budi") && !svg.includes("Andi <&>") && svg.includes("<image href=\"data:image/jpeg"));
    const svg2 = buildMemberIdCardSvg({ ...seen, avatarBase64: null });
    ok("buildMemberIdCardSvg: tanpa foto -> inisial nama", !svg2.includes("<image") && />A<\/text>/.test(svg2));
  }
  const tg2 = fakeTg(), f2 = flow();
  await f2.commands.id(msgCtx(tg2, { text: "/id @nobody" }), ["@nobody"], "@nobody");
  ok("/id user tidak ada: pesan tidak ditemukan", /Tidak Ditemukan/.test(tg2.lastHtml()));
  const tg3 = fakeTg(), f3 = flow();
  await f3.commands.id(msgCtx(tg3, { text: "/id @grup" }), ["@grup"], "@grup");
  ok("/id grup: info grup", /Info Grup/.test(tg3.lastHtml()) && /-100/.test(tg3.lastHtml()));
  // tombol "Info Saya" + cooldown 5 dtk
  const tg4 = fakeTg(), f4 = flow();
  await f4.onAction(cbCtx(tg4), { t: "tool", n: "id" });
  ok("Info ID: layar prompt punya tombol Info Saya", actsOf(tg4.lastHtml()).some((a) => a?.t === "idme"));
  await f4.onAction(cbCtx(tg4), { t: "idme" });
  ok("Info Saya: kartu terkirim & pesan menu dihapus", tg4.deleted.includes(100) && hits.findLast((h) => h.url.includes("sendRichMessage")));
  await f4.onAction(cbCtx(tg4), { t: "idme" });
  ok("Info ID: cooldown 5 detik", /Tunggu \d detik/.test(tg4.lastHtml()));
}

// ───────── 8. alur: HD Video ─────────
{
  const tg = fakeTg(), f = flow();
  const m = msgCtx(tg, { text: "", extra: { video: { file_id: "video1", file_size: 3000 } } });
  await f.commands.hdvid(m);
  const html = tg.lastHtml();
  ok("/hdvid + video: pilihan mode lewat tg-button", /Pilih Mode HD Video/.test(html) && actsOf(html).filter((a) => a?.t === "hd").length === 3);
  const modeMsgId = tg.lastId;
  const hdAct = pressBtn(html, (a) => a?.t === "hd" && a.m === "hd4x");
  const other = cbCtx(tg, { from: { id: 99 }, mid: modeMsgId });
  await f.onAction(other, hdAct);
  ok("HD Video: user lain ditolak", other.alerts[0]?.text === "Ini bukan sesi kamu!" && tg.videos.length === 0);
  const c = cbCtx(tg, { mid: modeMsgId });
  await f.onAction(c, hdAct);
  ok("HD Video: video diunduh, diupload, diproses, dikirim", tg.videos.length === 1 && tg.videos[0].f.source.length === VIDEO.length && !("caption" in tg.videos[0].o) && tg.videos[0].o.supports_streaming === true);
  ok("HD Video: mode & ukuran lewat rich message (bukan caption video)", /HD 4×/.test(tg.lastHtml()) && /Ukuran/.test(tg.lastHtml()));
  ok("HD Video: hasil akhir berupa tg-button & pesan pilihan mode dihapus", /HD Video Selesai/.test(tg.lastHtml()) && tg.deleted.includes(modeMsgId));
  const c2 = cbCtx(tg, { mid: modeMsgId });
  await f.onAction(c2, hdAct);
  ok("HD Video: sesi habis setelah selesai", /expired/.test(c2.alerts[0]?.text || ""));
  // video terlalu besar
  const tg2 = fakeTg(), f2 = flow();
  await f2.commands.hdvid(msgCtx(tg2, { text: "", extra: { video: { file_id: "big", file_size: 500 * 1024 * 1024 } } }));
  ok("HD Video: video terlalu besar ditolak", /Terlalu Besar/.test(tg2.lastHtml()));
  // alur tombol: prompt -> kirim video
  const tg3 = fakeTg(), f3 = flow();
  await f3.onAction(cbCtx(tg3), { t: "tool", n: "hdvid" });
  const took = await f3.onMessage(msgCtx(tg3, { text: "", extra: { video: { file_id: "v2", file_size: 2000 } } }));
  ok("HD Video: kirim video setelah tekan tombol -> pilihan mode", took && /Pilih Mode/.test(tg3.lastHtml()));
}

// ───────── 9. alur: Camprem (login Satriam) ─────────
{
  const tg = fakeTg(), f = flow();
  const grp = cbCtx(tg, { chat: { id: -5, type: "supergroup" } });
  await f.onAction(grp, { t: "tool", n: "camprem" });
  ok("Camprem: ditolak di grup", /pribadi/.test(grp.alerts[0]?.text || ""));
  const g2 = msgCtx(tg, { chat: { id: -5, type: "supergroup" }, text: "/camprem" });
  await f.commands.camprem(g2);
  ok("/camprem di grup: pesan hanya chat pribadi", /chat pribadi/.test(tg.lastHtml()));

  const act = (html, a) => pressBtn(html, (x) => x?.t === "cp" && x.a === a);
  await f.onAction(cbCtx(tg), { t: "tool", n: "camprem" });
  ok("Camprem: layar email + tombol Batal", /Login Satriam AMP/.test(tg.lastHtml()) && actsOf(tg.lastHtml()).some((a) => a?.t === "cp" && a.a === "batal"));
  await f.onMessage(msgCtx(tg, { text: "bukan email" }));
  ok("Camprem: email tidak valid ditolak", /tidak valid/.test(tg.lastHtml()));
  await f.onMessage(msgCtx(tg, { text: "nama@gmail.com" }));
  let cf = tg.lastId; const confirm = tg.lastHtml();
  ok("Camprem: konfirmasi email (Lanjutkan / Kembali / Batal)", /Konfirmasi Email/.test(confirm) && actsOf(confirm).filter((a) => a?.t === "cp").map((a) => a.a).join() === "ok,back,batal");
  await f.onAction(cbCtx(tg, { mid: cf }), act(confirm, "back"));
  ok("Camprem: Kembali -> minta email lagi", /Login Satriam AMP/.test(tg.lastHtml()));
  await f.onMessage(msgCtx(tg, { text: "nama@gmail.com" }));
  cf = tg.lastId; const confirm2 = tg.lastHtml();
  await f.onAction(cbCtx(tg, { mid: cf }), act(confirm2, "ok"));
  const sent = tg.lastHtml();
  ok("Camprem: Lanjutkan -> magic link diminta (API dipanggil)", hits.some((h) => h.url.includes("send-link")) && /Magic Link berhasil diminta/.test(sent));
  const stale = cbCtx(tg, { mid: 12345 });
  await f.onAction(stale, act(sent, "view"));
  ok("Camprem: tombol dari pesan lama ditolak", /Sesi berakhir/.test(stale.alerts[0]?.text || ""));
  await f.onAction(cbCtx(tg, { mid: cf }), act(sent, "view"));
  ok("Camprem: Lanjutkan -> magic link ditampilkan", /Magic Link kamu/.test(tg.lastHtml()) && /magic\.example/.test(tg.lastHtml()));
  await f.onAction(cbCtx(tg, { mid: cf }), act(tg.lastHtml(), "verify"));
  ok("Camprem: minta kirim URL magic link", /Kirim Magic Link/.test(tg.lastHtml()));
  await f.onMessage(msgCtx(tg, { text: "bukan url" }));
  ok("Camprem: input bukan URL ditolak", /bukan URL/.test(tg.lastHtml()));
  const linkMsg = msgCtx(tg, { text: "https://magic.example/x?token=1" });
  await f.onMessage(linkMsg);
  ok("Camprem: verifikasi sukses -> ringkasan + JSON dikirim", /Verifikasi berhasil/.test(tg.lastHtml()) && /U123/.test(tg.lastHtml()) && tg.docs.length === 1 && /Satriam_nama_gmail_com\.json/.test(tg.docs[0].f.filename));
  ok("Camprem: pesan berisi magic link dihapus", linkMsg.deleted === true);
  ok("Camprem: file JSON tanpa caption, keterangan di rich message", !("caption" in (tg.docs[0].o || {})) && /Simpan baik-baik/.test(tg.lastHtml()));
  ok("Camprem: JSON berisi data lengkap", JSON.parse(tg.docs[0].f.source.toString()).planName === "Premium");

  // gagal kirim link -> tombol Coba lagi
  satriamFail = true;
  const tg2 = fakeTg(), f2 = flow();
  await f2.onAction(cbCtx(tg2), { t: "tool", n: "camprem" });
  await f2.onMessage(msgCtx(tg2, { text: "a@b.co" }));
  await f2.onAction(cbCtx(tg2, { mid: tg2.lastId }), pressBtn(tg2.lastHtml(), (x) => x?.t === "cp" && x.a === "ok"));
  ok("Camprem: gagal kirim -> pesan error + Coba lagi", /Gagal kirim link/.test(tg2.lastHtml()) && /email ditolak/.test(tg2.lastHtml()) && actsOf(tg2.lastHtml()).some((a) => a?.a === "ok"));
  satriamFail = false;

  // batal
  const tg3 = fakeTg(), f3 = flow();
  await f3.onAction(cbCtx(tg3), { t: "tool", n: "camprem" });
  await f3.onAction(cbCtx(tg3), pressBtn(tg3.lastHtml(), (x) => x?.a === "batal"));
  ok("Camprem: Batal -> dibatalkan & sesi bersih", /Dibatalkan/.test(tg3.lastHtml()) && (await f3.onMessage(msgCtx(tg3, { text: "a@b.co" }))) === false);
}

// ───────── 10. sesi: grup, kedaluwarsa, navigasi ─────────
{
  const tg = fakeTg(), f = flow();
  const grpChat = { id: -9, type: "supergroup" };
  await f.onAction(cbCtx(tg, { chat: grpChat, mid: 100 }), { t: "tool", n: "amfind" });
  ok("grup: layar prompt menyuruh balas pesan bot", /balas pesan ini/.test(tg.lastHtml()));
  ok("grup: pesan biasa (bukan balasan) tidak dipakai", (await f.onMessage(msgCtx(tg, { chat: grpChat, text: "https://x.y/z" }))) === false);
  ok("grup: balasan ke pesan bot dipakai", (await f.onMessage(msgCtx(tg, { chat: grpChat, text: "https://x.y/z", extra: { reply_to_message: { message_id: 100 } } }))) === true);
  const tg2 = fakeTg(), f2 = flow();
  await f2.onAction(cbCtx(tg2), { t: "tool", n: "rchwa" });
  f2.clear(5);
  ok("navigasi: clear() membatalkan sesi input", (await f2.onMessage(msgCtx(tg2, { text: "https://whatsapp.com/channel/a ❤️" }))) === false);
  const tg3 = fakeTg(), f3 = flow();
  await f3.onAction(cbCtx(tg3), { t: "tool", n: "amfind" });
  await f3.onAction(cbCtx(tg3), { t: "tools" });
  ok("navigasi: tombol Tools membatalkan sesi & kembali ke menu", /Ketik perintahnya/.test(tg3.lastHtml()) && (await f3.onMessage(msgCtx(tg3, { text: "https://x.y/z" }))) === false);
  const realNow = Date.now; const tg4 = fakeTg(), f4 = flow();
  await f4.onAction(cbCtx(tg4), { t: "tool", n: "amfind" });
  Date.now = () => realNow() + 11 * 60 * 1000;
  const expired = await f4.onMessage(msgCtx(tg4, { text: "https://x.y/z" }));
  Date.now = realNow;
  ok("sesi kedaluwarsa setelah 10 menit", expired === false);
  ok("handles(): hanya aksi Tools", f.handles("tools") && f.handles("cp") && f.handles("hd") && !f.handles("cats") && !f.handles("home"));
}

// ───────── 11. HANYA tg-button: tidak ada reply_markup / inline_keyboard di mana pun ─────────
{
  const tg = fakeTg(), f = flow();
  await f.commands.tools(msgCtx(tg), [], "");
  await f.onAction(cbCtx(tg), { t: "tool", n: "id" });
  await f.commands.hdvid(msgCtx(tg, { text: "", extra: { video: { file_id: "v", file_size: 10 } } }));
  await f.commands.camprem(msgCtx(tg, { text: "/camprem" }));
  const dump = JSON.stringify(tg.calls) + fetchLog.filter((x) => !x.includes("copy_text")).join("\n"); // kartu /id: satu-satunya pesan dengan reply_markup (tombol Copy ID)
  ok("tidak ada reply_markup / inline_keyboard di semua panggilan Telegram (kecuali tombol Copy ID di kartu /id)", !/reply_markup|inline_keyboard/.test(dump));
  ok("semua pesan menu = sendRichMessage / editMessageText rich (tombol di dalam html)", tg.calls.filter((c) => c.m !== "sendChatAction").every((c) => ["sendRichMessage", "editMessageText"].includes(c.m)) && tg.calls.every((c) => /<tg-button/.test(c.a.rich_message?.html || "")));
  // rich ditolak -> cadangan teks biasa tanpa keyboard
  const tgBad = { callApi: async () => { throw new Error("Bad Request: can't parse"); }, sendMessage: async (c, t, o) => { tgBad.o = o; tgBad.t = t; return { message_id: 1 }; } };
  await sendView(tgBad, 1, TV.toolsView());
  ok("rich ditolak: teks biasa tanpa tombol & tanpa keyboard inline", !tgBad.o.reply_markup && !/tg-button/.test(tgBad.t));
}

// ───────── Premium: YA / TIDAK (bukan "-") ─────────
{
  const { lookup } = await import("../lib/tools/idinfo.js");
  const tgp = fakeTg();
  const a = await lookup(tgp, { from: { id: 5, first_name: "Andi", is_premium: true } });
  const b = await lookup(tgp, { from: { id: 6, first_name: "Budi" } });
  ok("Premium: pengirim premium = YA, bukan premium (field tidak ada) = TIDAK", a.premium === "YA" && b.premium === "TIDAK");
  const c = await lookup(tgp, { from: { id: 5 }, replied: { id: 8, first_name: "Cici", is_premium: true } });
  ok("Premium: user yang dibalas dibaca dari pesan", c.premium === "YA");
  tgp.getChatMember = async () => ({ user: { id: 777, is_premium: true, language_code: "id" } });
  const d = await lookup(tgp, { from: { id: 5 }, raw: "@sari", chatId: -100 });
  ok("Premium: lookup ID/@username dibaca via getChatMember di chat ini", d.premium === "YA" && d.language === "ID");
  tgp.getChatMember = async () => { throw new Error("user not found"); };
  const e = await lookup(tgp, { from: { id: 5 }, raw: "@sari", chatId: 5 });
  ok("Premium: tidak terbaca -> TIDAK (tidak pernah '-')", e.premium === "TIDAK");
}

// ───────── 12. rich message + logo: jalur multipart -> file_id ─────────
{
  const realFetch = globalThis.fetch;
  let seen = [];
  let formMode = "reject-media"; // reject-media | reject-button
  globalThis.fetch = async (u, o = {}) => {
    u = String(u);
    const isForm = o.body instanceof FormData;
    seen.push({ u, isForm, body: o.body });
    const res = (x, st = 200) => new Response(JSON.stringify(x), { status: st });
    if (u.includes("sendRichMessage") && isForm) return res({ ok: false, description: formMode === "reject-button" ? "Bad Request: copy_text button not supported" : "Bad Request: wrong media" }, 400);
    if (u.includes("sendPhoto")) return res({ ok: true, result: { message_id: 55, photo: [{ file_id: "SMALL" }, { file_id: "BIGFID" }] } });
    if (u.includes("deleteMessage")) return res({ ok: true, result: true });
    if (u.includes("sendRichMessage")) return res({ ok: true, result: { message_id: 77 } });
    return realFetch(u, o);
  };
  const PNGB = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(100)]); // isi PNG, tapi dinamai .jpg (seperti asset/logo.jpg)
  const view = { rich: "<p>x</p>", rows: [] };
  const jsonRich = () => seen.filter((x) => x.u.includes("sendRichMessage") && !x.isForm).map((x) => JSON.parse(x.body));
  setScratchChats(["999"]);

  // galat tombol (bukan soal media) -> langsung dilempar, tanpa upload sia-sia
  formMode = "reject-button";
  let threw = null;
  try { await sendRichPhoto("TOKEN", 5, view, { buffer: PNGB, filename: "x.jpg", id: "kartu1", cache: false }); } catch (e) { threw = e; }
  ok("rich foto: galat tombol dilempar tanpa upload file_id", threw && /copy_text/.test(threw.message) && !seen.some((x) => x.u.includes("sendPhoto")));

  // multipart ditolak (media) -> file_id lewat chat penampung owner
  seen = []; formMode = "reject-media";
  const r1 = await sendRichPhoto("TOKEN", 5, view, { buffer: PNGB, filename: "logo.jpg", id: "logo" });
  const mp = seen[0].body.get("logo");
  ok("rich foto: tipe gambar dari isi file (PNG berlabel .jpg -> image/png + logo.png)", seen[0].isForm && mp.type === "image/png" && mp.name === "logo.png");
  const up = seen.find((x) => x.u.includes("sendPhoto"));
  ok("rich foto: multipart ditolak -> upload ke chat penampung owner, pesan penampung dihapus", up.body.get("chat_id") === "999" && up.body.get("disable_notification") === "true" && seen.some((x) => x.u.includes("deleteMessage") && /"message_id":55/.test(x.body)));
  const j1 = jsonRich().at(-1);
  ok("rich foto: dikirim ulang dengan file_id (media + <img tg://photo>)", r1.message_id === 77 && j1.rich_message.media[0].media.media === "BIGFID" && /tg:\/\/photo\?id=logo/.test(j1.rich_message.html));

  // panggilan berikutnya: file_id logo di-cache -> hanya satu permintaan
  seen = [];
  await sendRichPhoto("TOKEN", 5, view, { buffer: PNGB, filename: "logo.jpg", id: "logo" });
  ok("rich foto: file_id logo di-cache (tanpa multipart / upload ulang)", seen.length === 1 && !seen[0].isForm && /BIGFID/.test(seen[0].body));

  // gambar lain: multipart sudah diketahui ditolak -> langsung jalur file_id
  seen = [];
  await sendRichPhoto("TOKEN", 5, view, { buffer: Buffer.concat([PNGB, Buffer.from("beda")]), id: "kartu2", cache: false });
  ok("rich foto: setelah terbukti ditolak, tidak mencoba multipart lagi", !seen.some((x) => x.u.includes("sendRichMessage") && x.isForm) && seen.some((x) => x.u.includes("sendPhoto")));

  globalThis.fetch = realFetch;
  setScratchChats([]);
}

console.log(bad ? `\n${bad} GAGAL` : "\nSemua tes Tools lulus");
process.exit(bad ? 1 : 0);
