import { say, esc } from "../../src/lib/groupUtil.js";
import { listGroupMembers, fallbackHint } from "../../src/lib/groupMembers.js";
import { sendTagMT } from "../../src/lib/mtproto.js";

const MAX_MENTIONS = 100;

export default {
  command: ["all"],
  category: "group",
  description: "Tag semua member yang dapat diambil dari Telegram, termasuk yang belum pernah chat atau /start bot. Contoh: /tagall Meeting jam 8",
  adminOnly: true,
  groupOnly: true,
  cooldown: 30000,
  run: async (ctx, { text }) => {
    const chatId = ctx.chat.id;
    const list = await listGroupMembers(ctx);
    if (list.source !== "gramjs") {
      return say(ctx, `<tg-emoji emoji-id="5210952531676504517">❌</tg-emoji> Tidak bisa mengambil daftar member.\n${fallbackHint(list.reason)}`);
    }
    const members = list.members.filter((m) => !m.bot && !m.deleted);
    if (!members.length) return say(ctx, "<tg-emoji emoji-id=\"5210952531676504517\">❌</tg-emoji> Belum ada member yang bisa ditandai.");

    const reply = ctx.message.reply_to_message;
    const body = text?.trim() || reply?.text || reply?.caption || "";
    const chunks = [];
    for (let i = 0; i < members.length; i += MAX_MENTIONS) chunks.push(members.slice(i, i + MAX_MENTIONS));
    let sent = 0;
    for (let i = 0; i < chunks.length; i++) {
      const head = i === 0
        ? "📢 Perhatian semua member!" + (body ? `\n\n${body}` : "")
        : `📢 Lanjutan (${i + 1}/${chunks.length})`;
      try {
        // sendTagMT uses zero access hash for bot-visible users without a full hash.
        await sendTagMT(chatId, head, chunks[i], { replyTo: i === 0 && reply ? reply.message_id : null });
        sent += chunks[i].length;
      } catch (e) {
        return say(ctx, `<tg-emoji emoji-id="5210952531676504517">❌</tg-emoji> Gagal mengirim tagall setelah ${sent}/${members.length} member: ${esc(e?.description || e?.message)}`);
      }
      if (i < chunks.length - 1) await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  },
};
