import {
  BTN,
  MIN_WITHDRAW,
  REFERRAL_BONUS,
  TEXT,
  accountKeyboard,
  accountText,
  backKeyboard,
  canWithdraw,
  decisionKeyboard,
  earnText,
  escapeHtml,
  formatSum,
  isPlatform,
  mainKeyboard,
  parseReferrer,
  phoneKeyboard,
  platformsKeyboard,
  referralLink,
  shareKeyboard,
  subscribeKeyboard,
} from "./rules";

export type BotUser = {
  tg_id: number;
  first_name: string | null;
  username: string | null;
  phone: string | null;
  referrer_id: number | null;
  registered: boolean;
  balance: number;
  withdrawn: number;
  referrals_count: number;
  state: string | null;
};
export type BotWithdrawal = {
  id: string;
  tg_id: number;
  platform: string;
  account: string;
  amount: number;
};
export type BotChannel = { chat_id: string; url: string };

/** Calls one Telegram Bot API method and returns its result. */
export type TgCall = <T = unknown>(method: string, body?: Record<string, unknown>) => Promise<T>;

/** Everything the bot stores. Balance changes must be atomic inside the store. */
export type BotStore = {
  /** False when this update was already processed. */
  claimUpdate(updateId: number): Promise<boolean>;
  settings(): Promise<{ key: string; value: string }[]>;
  setSetting(key: string, value: string): Promise<void>;
  deleteSetting(key: string): Promise<void>;
  findUser(tgId: number): Promise<BotUser | null>;
  /** Does nothing when the user already exists. */
  insertUser(
    user: Pick<BotUser, "tg_id" | "first_name" | "username" | "referrer_id">,
  ): Promise<void>;
  updateUser(tgId: number, patch: { state?: string | null; phone?: string }): Promise<void>;
  channels(): Promise<BotChannel[]>;
  upsertChannel(chatId: string, url: string): Promise<void>;
  deleteChannel(chatId: string): Promise<void>;
  stats(): Promise<{ users: number; registered: number; pending: number }>;
  /** Marks the user registered and pays the referrer once; returns the referrer's id if paid. */
  completeRegistration(tgId: number, bonus: number): Promise<number | null>;
  /** Moves the whole balance into a pending request; null when below the minimum. */
  requestWithdrawal(
    tgId: number,
    platform: string,
    account: string,
    min: number,
  ): Promise<BotWithdrawal | null>;
  /** Null when the request was already decided. */
  decideWithdrawal(id: string, paid: boolean): Promise<BotWithdrawal | null>;
};

type TgUser = { id: number; first_name?: string; username?: string };
type TgMessage = {
  message_id: number;
  from?: TgUser;
  chat: { id: number; type: string };
  text?: string;
  contact?: { phone_number: string; user_id?: number };
  reply_to_message?: { text?: string };
};
type TgCallback = {
  id: string;
  from: TgUser;
  data?: string;
  message?: { message_id: number; chat: { id: number }; text?: string };
};
type TgUpdate = { update_id: number; message?: TgMessage; callback_query?: TgCallback };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUpdate(value: unknown): value is TgUpdate {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { update_id?: unknown }).update_id === "number"
  );
}

/** Builds the update handler on top of a store and a Telegram caller. */
export function createBot(store: BotStore, tg: TgCall) {
  function send(chatId: number, text: string, extra: Record<string, unknown> = {}) {
    return tg("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  }

  /** For messages to someone other than the sender: they may have blocked the bot. */
  async function sendSafe(chatId: number, text: string, extra: Record<string, unknown> = {}) {
    try {
      await send(chatId, text, extra);
    } catch (error) {
      console.error(`Could not message ${chatId}`, error);
    }
  }

  async function getSettings() {
    const rows = await store.settings();
    const map = new Map(rows.map((row) => [row.key, row.value]));
    const adminIds = (map.get("admin_ids") ?? "")
      .split(",")
      .map((part) => Number(part.trim()))
      .filter((id) => Number.isSafeInteger(id) && id > 0);
    return { adminIds, payChannel: map.get("pay_channel") ?? null };
  }

  const findUser = (tgId: number) => store.findUser(tgId);

  async function createUser(from: TgUser, referrerId: number | null): Promise<BotUser> {
    let referrer: number | null = null;
    if (referrerId !== null && (await findUser(referrerId))) referrer = referrerId;
    await store.insertUser({
      tg_id: from.id,
      first_name: from.first_name ?? null,
      username: from.username ?? null,
      referrer_id: referrer,
    });
    const user = await findUser(from.id);
    if (!user) throw new Error("Could not create bot user");
    return user;
  }

  function setState(tgId: number, state: string | null) {
    return store.updateUser(tgId, { state });
  }

  async function checkSubscription(userId: number) {
    const data = await store.channels();
    const results = await Promise.all(
      data.map(async (channel) => {
        try {
          const member = await tg<{ status: string; is_member?: boolean }>("getChatMember", {
            chat_id: channel.chat_id,
            user_id: userId,
          });
          return (
            ["creator", "administrator", "member"].includes(member.status) ||
            (member.status === "restricted" && member.is_member === true)
          );
        } catch (error) {
          // The bot is not an admin of this channel, so it cannot check: do not lock everyone out.
          console.error(`Cannot check channel ${channel.chat_id}`, error);
          return true;
        }
      }),
    );
    return { ok: results.every(Boolean), channels: data };
  }

  async function completeRegistration(tgId: number) {
    const data = await store.completeRegistration(tgId, REFERRAL_BONUS);
    if (data !== null) {
      await sendSafe(
        data,
        `🎉 Yangi taklif to'liq ro'yxatdan o'tdi!\n\n💵 Hisobingizga ${formatSum(REFERRAL_BONUS)} qo'shildi.`,
      );
    }
  }

  /** True when the user may use the menu; otherwise sends the step they still owe. */
  async function gate(user: BotUser, chatId: number): Promise<boolean> {
    if (!user.phone) {
      await send(chatId, TEXT.askPhone, { reply_markup: phoneKeyboard });
      return false;
    }
    const subscription = await checkSubscription(user.tg_id);
    if (!subscription.ok) {
      await send(chatId, TEXT.subscribe, {
        reply_markup: subscribeKeyboard(subscription.channels),
      });
      return false;
    }
    if (!user.registered) await completeRegistration(user.tg_id);
    return true;
  }

  function mainMenu(chatId: number) {
    return send(chatId, TEXT.mainMenu, { reply_markup: mainKeyboard });
  }

  async function adminCommand(chatId: number, text: string): Promise<boolean> {
    const [command = "", arg1, arg2] = text.split(/\s+/);
    switch (command.toLowerCase()) {
      case "/admin": {
        const stats = await store.stats();
        await send(
          chatId,
          `👑 <b>Admin panel</b>\n\n` +
            `👥 Foydalanuvchilar: ${stats.users}\n` +
            `✅ To'liq ro'yxatdan o'tgan: ${stats.registered}\n` +
            `⏳ Kutilayotgan to'lovlar: ${stats.pending}\n\n` +
            `<b>Buyruqlar:</b>\n` +
            `/channels — majburiy kanallar ro'yxati\n` +
            `/addchannel @kanal — kanal qo'shish (bot kanalda admin bo'lishi kerak)\n` +
            `/delchannel @kanal — kanalni olib tashlash\n` +
            `/setpay https://t.me/kanal — to'lovlar kanali (/setpay off — o'chirish)\n\n` +
            `Murojaat yoki so'rovga javob berish uchun o'sha xabarga reply qiling.`,
        );
        return true;
      }
      case "/channels": {
        const data = await store.channels();
        await send(
          chatId,
          data.length
            ? `📢 <b>Majburiy kanallar:</b>\n\n${data.map((c) => `${escapeHtml(c.chat_id)} — ${escapeHtml(c.url)}`).join("\n")}`
            : "📢 Majburiy kanallar yo'q. Qo'shish: /addchannel @kanal",
        );
        return true;
      }
      case "/addchannel": {
        if (!arg1 || !/^(@[A-Za-z0-9_]{4,}|-100\d+)$/.test(arg1)) {
          await send(
            chatId,
            "Namuna: /addchannel @kanal\nYopiq kanal uchun: /addchannel -1001234567890 https://t.me/+havola",
          );
          return true;
        }
        const url = arg2 ?? (arg1.startsWith("@") ? `https://t.me/${arg1.slice(1)}` : null);
        if (!url || !/^https:\/\/t\.me\//.test(url)) {
          await send(chatId, "Yopiq kanal uchun taklif havolasini ham yozing: https://t.me/+...");
          return true;
        }
        await store.upsertChannel(arg1, url);
        await send(
          chatId,
          `✅ Kanal qo'shildi: ${escapeHtml(arg1)}\n\nBotni shu kanalga admin qilishni unutmang.`,
        );
        return true;
      }
      case "/delchannel": {
        if (!arg1) {
          await send(chatId, "Namuna: /delchannel @kanal");
          return true;
        }
        await store.deleteChannel(arg1);
        await send(chatId, `✅ Kanal olib tashlandi: ${escapeHtml(arg1)}`);
        return true;
      }
      case "/setpay": {
        if (arg1 === "off") {
          await store.deleteSetting("pay_channel");
          await send(chatId, "✅ To'lovlar kanali o'chirildi.");
          return true;
        }
        if (!arg1 || !/^https:\/\/t\.me\//.test(arg1)) {
          await send(chatId, "Namuna: /setpay https://t.me/kanal");
          return true;
        }
        await store.setSetting("pay_channel", arg1);
        await send(chatId, "✅ To'lovlar kanali saqlandi.");
        return true;
      }
      default:
        return false;
    }
  }

  async function handleMessage(message: TgMessage) {
    const from = message.from;
    if (!from || message.chat.type !== "private") return;
    const chatId = message.chat.id;
    const text = message.text?.trim() ?? "";
    const isStart = /^\/start(\s|@|$)/.test(text);

    const settings = await getSettings();
    const isAdmin = settings.adminIds.includes(from.id);

    let user = await findUser(from.id);
    if (!user) user = await createUser(from, isStart ? parseReferrer(text, from.id) : null);

    if (isAdmin && text.startsWith("/") && !isStart && (await adminCommand(chatId, text))) return;

    const repliedTo = message.reply_to_message?.text;
    if (isAdmin && repliedTo && text && !text.startsWith("/")) {
      const target = /ID: (\d+)/.exec(repliedTo)?.[1];
      if (target) {
        await sendSafe(Number(target), `📩 <b>Admin javobi:</b>\n\n${escapeHtml(text)}`);
        await send(chatId, "✅ Javob yuborildi.");
        return;
      }
    }

    if (message.contact) {
      if (message.contact.user_id !== from.id) {
        await send(chatId, TEXT.ownPhoneOnly, { reply_markup: phoneKeyboard });
        return;
      }
      const phone = message.contact.phone_number;
      await store.updateUser(from.id, { phone });
      user = { ...user, phone };
    }

    if (!(await gate(user, chatId))) return;

    if (isStart || message.contact || text === BTN.back) {
      await setState(from.id, null);
      await mainMenu(chatId);
      return;
    }

    switch (text) {
      case BTN.earn: {
        await setState(from.id, null);
        const me = await tg<{ username: string }>("getMe");
        const link = referralLink(me.username, from.id);
        await send(chatId, earnText(link, user.referrals_count), {
          reply_markup: shareKeyboard(link),
        });
        return;
      }
      case BTN.withdraw:
        await setState(from.id, null);
        await send(chatId, TEXT.choosePlatform, { reply_markup: platformsKeyboard() });
        return;
      case BTN.account:
        await setState(from.id, null);
        await send(chatId, accountText(user), { reply_markup: accountKeyboard() });
        return;
      case BTN.support:
        await setState(from.id, "support");
        await send(chatId, TEXT.askSupport, { reply_markup: backKeyboard });
        return;
      case BTN.history:
        await setState(from.id, null);
        if (settings.payChannel) {
          await send(chatId, "🧾 To'lovlar tarixi kanalimizda:", {
            reply_markup: {
              inline_keyboard: [
                [{ text: "🧾 Kanalni ochish", url: settings.payChannel, style: "primary" }],
              ],
            },
          });
        } else {
          await send(chatId, TEXT.noPayChannel);
        }
        return;
    }

    if (user.state === "support" && text) {
      const name = escapeHtml(from.first_name ?? "Foydalanuvchi");
      const handle = from.username ? ` (@${escapeHtml(from.username)})` : "";
      await Promise.all(
        settings.adminIds.map((adminId) =>
          sendSafe(
            adminId,
            `📨 <b>Yangi murojaat</b>\n👤 ${name}${handle}\nID: ${from.id}\n\n${escapeHtml(text)}\n\n` +
              `<i>Javob berish uchun shu xabarga reply qiling.</i>`,
          ),
        ),
      );
      await setState(from.id, null);
      await send(chatId, TEXT.supportSent, { reply_markup: mainKeyboard });
      return;
    }

    if (user.state?.startsWith("wd:") && text) {
      const platform = user.state.slice(3);
      if (!isPlatform(platform) || text.length > 64) {
        await send(chatId, "❌ Hisob raqami noto'g'ri. Qaytadan yuboring.", {
          reply_markup: backKeyboard,
        });
        return;
      }
      const request = await store.requestWithdrawal(from.id, platform, text, MIN_WITHDRAW);
      if (!request) {
        await setState(from.id, null);
        await send(chatId, TEXT.lowBalance, { reply_markup: mainKeyboard });
        return;
      }
      await send(
        chatId,
        `✅ So'rovingiz qabul qilindi!\n\n🏦 ${platform}\n🔢 Hisob: <code>${escapeHtml(text)}</code>\n💵 ${formatSum(request.amount)}\n\nAdmin tasdiqlagach xabar beramiz.`,
        { reply_markup: mainKeyboard },
      );
      await Promise.all(
        settings.adminIds.map((adminId) =>
          sendSafe(
            adminId,
            `💳 <b>Yangi pul yechish so'rovi</b>\nID: ${from.id}\n🏦 ${platform}\n🔢 Hisob: <code>${escapeHtml(text)}</code>\n💵 ${formatSum(request.amount)}`,
            { reply_markup: decisionKeyboard(request.id) },
          ),
        ),
      );
      return;
    }

    await mainMenu(chatId);
  }

  async function handleCallback(callback: TgCallback) {
    const from = callback.from;
    const data = callback.data ?? "";
    const chatId = callback.message?.chat.id ?? from.id;
    const answer = (text?: string) =>
      tg("answerCallbackQuery", {
        callback_query_id: callback.id,
        ...(text ? { text, show_alert: true } : {}),
      });

    if (data.startsWith("pay:") || data.startsWith("rej:")) {
      const settings = await getSettings();
      const id = data.slice(4);
      if (!settings.adminIds.includes(from.id) || !UUID.test(id)) {
        await answer("Ruxsat yo'q.");
        return;
      }
      const paid = data.startsWith("pay:");
      const request = await store.decideWithdrawal(id, paid);
      if (!request) {
        await answer("Bu so'rov allaqachon ko'rib chiqilgan.");
        return;
      }
      await answer();
      if (callback.message) {
        await tg("editMessageText", {
          chat_id: chatId,
          message_id: callback.message.message_id,
          text:
            `💳 Pul yechish so'rovi\nID: ${request.tg_id}\n🏦 ${request.platform}\n🔢 Hisob: ${request.account}\n💵 ${formatSum(request.amount)}\n\n` +
            (paid ? "✅ To'landi" : "❌ Rad etildi (pul balansga qaytarildi)"),
        });
      }
      await sendSafe(
        request.tg_id,
        paid
          ? `✅ To'lovingiz amalga oshirildi!\n\n🏦 ${escapeHtml(request.platform)}\n💵 ${formatSum(request.amount)}`
          : `❌ Pul yechish so'rovingiz rad etildi.\n\n💵 ${formatSum(request.amount)} balansingizga qaytarildi.`,
      );
      return;
    }

    const user = (await findUser(from.id)) ?? (await createUser(from, null));

    if (data === "check") {
      if (!user.phone) {
        await answer();
        await send(chatId, TEXT.askPhone, { reply_markup: phoneKeyboard });
        return;
      }
      const subscription = await checkSubscription(from.id);
      if (!subscription.ok) {
        await answer(TEXT.notSubscribed);
        return;
      }
      await answer();
      if (!user.registered) await completeRegistration(from.id);
      if (callback.message) {
        try {
          await tg("deleteMessage", { chat_id: chatId, message_id: callback.message.message_id });
        } catch (error) {
          console.error("Could not delete the subscribe prompt", error);
        }
      }
      await mainMenu(chatId);
      return;
    }

    if (data === "wdmenu" || data.startsWith("wd:")) {
      if (!user.phone || !user.registered) {
        await answer();
        await gate(user, chatId);
        return;
      }
      if (data === "wdmenu") {
        await answer();
        await send(chatId, TEXT.choosePlatform, { reply_markup: platformsKeyboard() });
        return;
      }
      const platform = data.slice(3);
      if (!isPlatform(platform)) {
        await answer();
        return;
      }
      if (!canWithdraw(user.balance)) {
        await answer(TEXT.lowBalance);
        return;
      }
      await answer();
      await setState(from.id, `wd:${platform}`);
      await send(
        chatId,
        `🏦 <b>${platform}</b>\n\n🔢 ${platform} hisobingiz ID raqamini yuboring.\n💵 Yechiladigan summa: ${formatSum(user.balance)}`,
        { reply_markup: backKeyboard },
      );
      return;
    }

    await answer();
  }

  return async function handleUpdate(payload: unknown) {
    if (!isUpdate(payload)) return;
    // Telegram retries deliveries: process each update once.
    if (!(await store.claimUpdate(payload.update_id))) return;

    if (payload.message) await handleMessage(payload.message);
    else if (payload.callback_query) await handleCallback(payload.callback_query);
  };
}
