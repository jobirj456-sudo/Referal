import {
  BTN,
  CONTEST_PLACES,
  CONTEST_TEXT,
  MIN_WITHDRAW,
  REFERRAL_BONUS,
  PLATFORMS,
  TEXT,
  accountKeyboard,
  accountText,
  activePlatforms,
  adminAdminsKeyboard,
  adminBroadcastKeyboard,
  adminCancelKeyboard,
  adminContestConfirmKeyboard,
  adminSettingsKeyboard,
  adminStatsKeyboard,
  adminUserKeyboard,
  percent,
  adminChannelsKeyboard,
  adminContestKeyboard,
  adminPrizesKeyboard,
  contestWinners,
  parseWinners,
  setPrize,
  winnersText,
  adminHomeKeyboard,
  adminPayKeyboard,
  adminPlatformsKeyboard,
  backKeyboard,
  canWithdraw,
  contestBoard,
  decisionKeyboard,
  earnText,
  escapeHtml,
  formatSum,
  isPlatform,
  lowBalanceText,
  mainKeyboardFor,
  payoutPost,
  parseAmount,
  parseBalanceChange,
  parseChannel,
  parsePrizes,
  parseReferrer,
  phoneKeyboard,
  platformsKeyboard,
  prizesText,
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
  blocked: boolean;
};
export type BotWithdrawal = {
  id: string;
  tg_id: number;
  platform: string;
  account: string;
  amount: number;
};
export type BotChannel = { chat_id: string; url: string };
export type BotStats = {
  users: number;
  registered: number;
  today: number;
  week: number;
  blocked: number;
  balances: number;
  paid: number;
  pending: number;
  pendingSum: number;
};

/** Calls one Telegram Bot API method and returns its result. */
export type TgCall = <T = unknown>(method: string, body?: Record<string, unknown>) => Promise<T>;

/** Everything the bot stores. Balance changes must be atomic inside the store. */
export type BotStore = {
  /** False when this update was already processed. */
  claimUpdate(updateId: number): Promise<boolean>;
  settings(): Promise<{ key: string; value: string }[]>;
  setSetting(key: string, value: string): Promise<void>;
  deleteSetting(key: string): Promise<void>;
  /** Removes a setting and returns what it held, atomically: only one caller gets the value. */
  takeSetting(key: string): Promise<string | null>;
  findUser(tgId: number): Promise<BotUser | null>;
  /** Does nothing when the user already exists. */
  insertUser(
    user: Pick<BotUser, "tg_id" | "first_name" | "username" | "referrer_id">,
  ): Promise<void>;
  updateUser(tgId: number, patch: { state?: string | null; phone?: string }): Promise<void>;
  /** Adds (or takes, when negative) money; null when the user is unknown or would go below zero. */
  addBalance(tgId: number, amount: number): Promise<number | null>;
  userIds(): Promise<number[]>;
  /** Who brought the most fully registered users since the given ISO time. */
  contestTop(
    since: string,
    limit: number,
  ): Promise<{ tg_id: number; first_name: string | null; count: number }[]>;
  contestCount(since: string, tgId: number): Promise<number>;
  channels(): Promise<BotChannel[]>;
  upsertChannel(chatId: string, url: string): Promise<void>;
  deleteChannel(chatId: string): Promise<void>;
  stats(): Promise<BotStats>;
  /** Oldest first. */
  pendingWithdrawals(limit: number): Promise<BotWithdrawal[]>;
  topReferrers(
    limit: number,
  ): Promise<{ tg_id: number; first_name: string | null; count: number }[]>;
  findByUsername(username: string): Promise<BotUser | null>;
  setBlocked(tgId: number, blocked: boolean): Promise<void>;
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

const USER_BALANCE_PROMPT =
  "💰 Summani yuboring.\nQo'shish: 5000\nAyirish: -5000";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUpdate(value: unknown): value is TgUpdate {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { update_id?: unknown }).update_id === "number"
  );
}

/** Builds the update handler on top of a store and a Telegram caller. */
export function createBot(store: BotStore, tg: TgCall, ownerIds: number[] = []) {
  function send(chatId: number | string, text: string, extra: Record<string, unknown> = {}) {
    return tg("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...extra,
    });
  }

  /** For messages to someone other than the sender: they may have blocked the bot. */
  async function sendSafe(chatId: number | string, text: string, extra: Record<string, unknown> = {}) {
    try {
      await send(chatId, text, extra);
    } catch (error) {
      console.error(`Could not message ${chatId}`, error);
    }
  }

  async function getSettings() {
    const rows = await store.settings();
    const map = new Map(rows.map((row) => [row.key, row.value]));
    const savedIds = (map.get("admin_ids") ?? "")
      .split(",")
      .map((part) => Number(part.trim()))
      .filter((id) => Number.isSafeInteger(id) && id > 0);
    const adminIds = [...new Set([...ownerIds, ...savedIds])];
    const amount = (key: string, fallback: number) => parseAmount(map.get(key) ?? "") ?? fallback;
    const payChannel = map.get("pay_channel") ?? null;
    // Older setups saved only the link: a public link still tells us where to post.
    const publicName = payChannel ? /^https:\/\/t\.me\/([A-Za-z0-9_]{4,})$/.exec(payChannel)?.[1] : null;
    return {
      adminIds,
      payChannel,
      payChannelId: map.get("pay_channel_id") ?? (publicName ? `@${publicName}` : null),
      minWithdraw: amount("min_withdraw", MIN_WITHDRAW),
      bonus: amount("referral_bonus", REFERRAL_BONUS),
      platforms: activePlatforms((map.get("disabled_platforms") ?? "").split(",")),
      contestOn: map.get("contest_on") === "1",
      contestStart: map.get("contest_start") ?? null,
      contestText: map.get("contest_text") ?? CONTEST_TEXT,
      contestPrizes: parsePrizes(map.get("contest_prizes") ?? "") ?? [],
      /** The final ranking of the last finished contest, already formatted. */
      contestResult: map.get("contest_result") ?? null,
      /** Winners of the finished contest whose prizes wait for an admin's confirmation. */
      contestPending: parseWinners(map.get("contest_pending")),
    };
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
    const { bonus } = await getSettings();
    const data = await store.completeRegistration(tgId, bonus);
    if (data !== null) {
      await sendSafe(
        data,
        `🎉 Yangi taklif to'liq ro'yxatdan o'tdi!\n\n💵 Hisobingizga ${formatSum(bonus)} qo'shildi.`,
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

  /** The menu keyboard for this private chat, where the chat id is the user's id. */
  async function menuKeyboard(chatId: number) {
    const { adminIds, contestOn } = await getSettings();
    return mainKeyboardFor(adminIds.includes(chatId), contestOn);
  }

  async function mainMenu(chatId: number) {
    return send(chatId, TEXT.mainMenu, { reply_markup: await menuKeyboard(chatId) });
  }

  type AdminView = "home" | "settings" | "stats" | "admins" | "plat" | "ch" | "pay" | "contest" | "prizes";

  /** One screen of the admin panel, built from the current settings. */
  async function adminView(view: AdminView, selfId: number) {
    const settings = await getSettings();
    switch (view) {
      case "admins":
        return {
          text:
            `👥 <b>Adminlar</b>\n\n${settings.adminIds.map((id) => `<code>${id}</code>`).join("\n")}\n\n` +
            `Olib tashlash uchun ID ustiga bosing. O'zingizni olib tashlay olmaysiz.`,
          reply_markup: adminAdminsKeyboard(
            settings.adminIds.filter((id) => !ownerIds.includes(id)),
            selfId,
          ),
        };
      case "plat":
        return {
          text: "🏦 <b>Bukmekerlar</b>\n\nYoqish yoki o'chirish uchun ustiga bosing.\n✅ — yoqilgan, 🚫 — o'chirilgan.",
          reply_markup: adminPlatformsKeyboard(settings.platforms),
        };
      case "ch": {
        const channels = await store.channels();
        return {
          text:
            `📢 <b>Majburiy obuna kanallari</b>\n\n` +
            (channels.length
              ? channels.map((c) => `${escapeHtml(c.chat_id)} — ${escapeHtml(c.url)}`).join("\n")
              : "Kanallar yo'q.") +
            `\n\nOlib tashlash uchun kanal ustiga bosing. Bot kanalda admin bo'lishi kerak.`,
          reply_markup: adminChannelsKeyboard(channels),
        };
      }
      case "contest": {
        const board =
          settings.contestOn && settings.contestStart
            ? contestBoard(
                await store.contestTop(settings.contestStart, CONTEST_PLACES),
                settings.contestPrizes,
              )
            : (settings.contestResult ?? "—");
        return {
          text:
            `🏆 <b>Referal konkurs</b>\n\n` +
            `Holati: ${settings.contestOn ? "✅ yoqilgan" : "🚫 o'chirilgan"}\n\n` +
            `<b>Matn:</b>\n${escapeHtml(settings.contestText)}\n\n` +
            `<b>Pul mukofotlari:</b>\n${prizesText(settings.contestPrizes)}\n\n` +
            `<b>${settings.contestOn ? "Reyting" : "Oxirgi konkurs natijasi"}:</b>\n${board}\n\n` +
            (settings.contestPending.length > 0
              ? `⏳ <b>Tasdiqlash kutilmoqda</b> — mukofotlar hali berilmagan:\n${winnersText(settings.contestPending)}\n\n` +
                `Tekshirib chiqing: nohalol qatnashganni ro'yxatdan chiqaring, so'ng «Tasdiqlash»ni bosing.\n\n`
              : "") +
            `Yoqilganda hammaga xabar boradi va menyuda «${BTN.contest}» tugmasi chiqadi. ` +
            `Har safar yoqilganda hisob noldan boshlanadi. O'chirilganda mukofotlar g'oliblar balansiga o'zi tushadi.`,
          reply_markup: adminContestKeyboard(settings.contestOn, settings.contestPending),
        };
      }
      case "prizes":
        return {
          text:
            `💰 <b>Pul mukofotlari</b>\n\n${prizesText(settings.contestPrizes)}\n\n` +
            `O'rinni bosing va faqat summani yuboring. Mukofotni olib tashlash uchun 0 yuboring.`,
          reply_markup: adminPrizesKeyboard(settings.contestPrizes),
        };
      case "pay":
        return {
          text:
            `🧾 <b>To'lov kanali</b>\n\n` +
            (settings.payChannel
              ? `${escapeHtml(settings.payChannelId ?? "")} — ${escapeHtml(settings.payChannel)}`
              : "Kanal ulanmagan.") +
            `\n\nHar bir to'langan so'rov shu kanalga avtomatik yoziladi. Bot kanalda admin bo'lishi kerak.`,
          reply_markup: adminPayKeyboard(settings.payChannel !== null),
        };
      case "settings":
        return {
          text:
            `⚙️ <b>Sozlamalar</b>\n\n` +
            `💳 Minimal yechish: <b>${formatSum(settings.minWithdraw)}</b>\n` +
            `🎁 Referal narxi: <b>${formatSum(settings.bonus)}</b>\n` +
            `🏦 Bukmekerlar: ${settings.platforms.join(", ") || "yo'q"}\n` +
            `🧾 To'lov kanali: ${settings.payChannel ? escapeHtml(settings.payChannel) : "ulanmagan"}\n` +
            `👥 Adminlar: ${settings.adminIds.length} ta`,
          reply_markup: adminSettingsKeyboard(),
        };
      case "stats": {
        const [stats, top] = await Promise.all([store.stats(), store.topReferrers(10)]);
        return {
          text:
            `📊 <b>Statistika</b>\n\n` +
            `<b>Foydalanuvchilar</b>\n` +
            `Jami: ${stats.users}\n` +
            `Ro'yxatdan o'tgan: ${stats.registered} (${percent(stats.registered, stats.users)})\n` +
            `Bugun: +${stats.today}\n` +
            `7 kunda: +${stats.week}\n` +
            `Bloklangan: ${stats.blocked}\n\n` +
            `<b>Pul</b>\n` +
            `Balanslarda: ${formatSum(stats.balances)}\n` +
            `Kutilayotgan: ${formatSum(stats.pendingSum)} (${stats.pending} ta)\n` +
            `To'langan: ${formatSum(stats.paid)}\n\n` +
            `<b>Eng faol taklif qiluvchilar</b>\n` +
            (top.length
              ? top
                  .map(
                    (row, i) =>
                      `${i + 1}. ${escapeHtml(row.first_name ?? "Foydalanuvchi")} (<code>${row.tg_id}</code>): ${row.count} ta`,
                  )
                  .join("\n")
              : "Hozircha yo'q."),
          reply_markup: adminStatsKeyboard(),
        };
      }
      default: {
        const stats = await store.stats();
        return {
          text:
            `👑 <b>Admin panel</b>\n\n` +
            `👥 Foydalanuvchilar: <b>${stats.users}</b> (bugun +${stats.today})\n` +
            `✅ Ro'yxatdan o'tgan: <b>${stats.registered}</b>\n` +
            `⏳ Kutilayotgan to'lovlar: <b>${stats.pending}</b> ta, ${formatSum(stats.pendingSum)}\n` +
            `💸 Jami to'langan: <b>${formatSum(stats.paid)}</b>\n\n` +
            `Murojaatga javob berish uchun o'sha xabarga reply qiling.`,
          reply_markup: adminHomeKeyboard(stats.pending),
        };
      }
    }
  }

  async function userCard(chatId: number, target: BotUser) {
    await send(
      chatId,
      `👤 <b>${escapeHtml(target.first_name ?? "—")}</b>` +
        (target.username ? ` (@${escapeHtml(target.username)})` : "") +
        `\n📞 ${escapeHtml(target.phone ?? "—")}\n` +
        `${target.registered ? "✅ To'liq ro'yxatdan o'tgan" : "⏳ Ro'yxatdan o'tmagan"}\n` +
        `${target.blocked ? "⛔️ <b>Bloklangan</b>\n" : ""}` +
        `🔗 Taklif qilgan: ${target.referrer_id ?? "—"}\n\n${accountText(target)}`,
      { reply_markup: adminUserKeyboard(target.tg_id, target.blocked) },
    );
  }

  const ADMIN_PROMPT: Record<string, string> = {
    "adm:admin": "👥 Yangi adminning Telegram ID raqamini yuboring.\nNamuna: 123456789",
    "adm:min": "💳 Yangi minimal yechish miqdorini so'mda yuboring.\nNamuna: 10000",
    "adm:bonus": "🎁 Har bir taklif uchun yangi narxni so'mda yuboring.\nNamuna: 500",
    "adm:bal":
      "💰 Foydalanuvchi ID raqami va summani yuboring.\nNamuna: 123456789 5000\nAyirish uchun: 123456789 -5000",
    "adm:user": "🔎 Foydalanuvchining ID raqami yoki @username ini yuboring.\nNamuna: 123456789",
    "adm:cast":
      "📣 Hamma foydalanuvchilarga yuboriladigan xabarni yuboring (matn, rasm yoki video bo'lishi mumkin).",
    "adm:context": "🏆 Konkurs matnini yuboring: shartlar va muddat.",
    "adm:ch":
      "📢 Majburiy obuna kanalini yuboring.\nNamuna: @kanal\nYopiq kanal uchun: -1001234567890 https://t.me/+havola",
    "adm:pay":
      "🧾 To'lov kanalini yuboring.\nNamuna: @kanal\nYopiq kanal uchun: -1001234567890 https://t.me/+havola",
  };

  /** Handles the value an admin typed after pressing a panel button. */
  const prizePrompt = (place: number) =>
    `💰 <b>${place}-o'rin</b> uchun mukofot summasini so'mda yuboring.\nNamuna: 50000\nMukofotsiz qoldirish uchun: 0`;
  const prizeCancel = {
    inline_keyboard: [[{ text: "✖️ Bekor qilish", callback_data: "a:prizes" }]],
  };

  async function adminInput(chatId: number, state: string, text: string) {
    const prizePlace = state.startsWith("adm:prize:") ? Number(state.slice(10)) : 0;
    const retry = (reason: string) =>
      prizePlace
        ? send(chatId, `❌ ${reason}\n\n${prizePrompt(prizePlace)}`, { reply_markup: prizeCancel })
        : send(chatId, `❌ ${reason}\n\n${ADMIN_PROMPT[state] ?? USER_BALANCE_PROMPT}`, {
            reply_markup: adminCancelKeyboard(),
          });
    let view: AdminView = "home";
    // "Change balance" on a user card: only the amount is typed, the id comes from the state.
    if (state.startsWith("adm:balu:")) {
      text = `${state.slice("adm:balu:".length)} ${text}`;
    }
    if (state === "adm:admin") {
      const id = /^\d{1,15}$/.test(text) ? Number(text) : 0;
      if (!Number.isSafeInteger(id) || id <= 0) return retry("ID raqami noto'g'ri.");
      const { adminIds } = await getSettings();
      if (!adminIds.includes(id)) await store.setSetting("admin_ids", [...adminIds, id].join(","));
      view = "admins";
    } else if (state === "adm:bal" || state.startsWith("adm:balu:")) {
      const change = parseBalanceChange(text);
      if (!change) return retry("ID va summani to'g'ri yozing.");
      const balance = await store.addBalance(change.tgId, change.amount);
      if (balance === null)
        return retry("Bunday foydalanuvchi yo'q yoki balansida buncha pul yo'q.");
      await setState(chatId, null);
      if (change.amount > 0)
        await sendSafe(
          change.tgId,
          `🎁 Hisobingizga ${formatSum(change.amount)} bonus qo'shildi!\n\n💵 Balansingiz: ${formatSum(balance)}`,
        );
      await send(
        chatId,
        `✅ <code>${change.tgId}</code>: ${change.amount > 0 ? "+" : ""}${formatSum(change.amount)}\n💵 Yangi balans: ${formatSum(balance)}`,
        { reply_markup: adminUserKeyboard(change.tgId, false) },
      );
      return;
    } else if (state === "adm:user") {
      const target = /^\d{1,15}$/.test(text)
        ? await findUser(Number(text))
        : /^@?[A-Za-z0-9_]{4,32}$/.test(text)
          ? await store.findByUsername(text.replace(/^@/, ""))
          : null;
      if (!target) return retry("Bunday foydalanuvchi topilmadi.");
      await setState(chatId, null);
      await userCard(chatId, target);
      return;
    } else if (prizePlace >= 1 && prizePlace <= CONTEST_PLACES) {
      const digits = text.replace(/[\s.,_']/g, "");
      if (!/^\d{1,9}$/.test(digits)) return retry("Faqat son yuboring.");
      const { contestPrizes } = await getSettings();
      const prizes = setPrize(contestPrizes, prizePlace, Number(digits));
      if (prizes.length > 0) await store.setSetting("contest_prizes", prizes.join(" "));
      else await store.deleteSetting("contest_prizes");
      view = "prizes";
    } else if (state === "adm:context") {
      if (text.length > 1500) return retry("Matn juda uzun (1500 belgidan oshmasin).");
      await store.setSetting("contest_text", text);
      view = "contest";
    } else if (state === "adm:min" || state === "adm:bonus") {
      const amount = parseAmount(text);
      if (amount === null) return retry("Faqat musbat butun son yuboring.");
      await store.setSetting(state === "adm:min" ? "min_withdraw" : "referral_bonus", String(amount));
    } else if (state === "adm:ch" || state === "adm:pay") {
      const channel = parseChannel(text);
      if (!channel) return retry("Kanal noto'g'ri yozilgan.");
      if (state === "adm:ch") {
        await store.upsertChannel(channel.chatId, channel.url);
        view = "ch";
      } else {
        await store.setSetting("pay_channel", channel.url);
        await store.setSetting("pay_channel_id", channel.chatId);
        view = "pay";
      }
    } else {
      await setState(chatId, null);
      return;
    }
    await setState(chatId, null);
    const screen = await adminView(view, chatId);
    await send(chatId, `✅ Saqlandi.\n\n${screen.text}`, { reply_markup: screen.reply_markup });
  }

  /** Copies one admin message to every user, slowly enough for Telegram's limits. */
  async function broadcast(adminChatId: number, messageId: number) {
    const ids = await store.userIds();
    let delivered = 0;
    for (const id of ids) {
      if (id === adminChatId) continue;
      try {
        await tg("copyMessage", { chat_id: id, from_chat_id: adminChatId, message_id: messageId });
        delivered++;
      } catch {
        // The user blocked the bot or deleted their account.
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await sendSafe(adminChatId, `📣 Xabar yuborildi: ${delivered} ta foydalanuvchiga yetdi.`);
  }

  /** Sends one text to every user together with their current menu, so menu buttons update. */
  async function announce(text: string) {
    const { adminIds, contestOn } = await getSettings();
    for (const id of await store.userIds()) {
      try {
        await send(id, text, { reply_markup: mainKeyboardFor(adminIds.includes(id), contestOn) });
      } catch {
        // The user blocked the bot or deleted their account.
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function adminCommand(chatId: number, text: string): Promise<boolean> {
    const [command = "", arg1, arg2] = text.split(/\s+/);
    switch (command.toLowerCase()) {
      case "/admin": {
        await setState(chatId, null);
        const view = await adminView("home", chatId);
        await send(chatId, view.text, { reply_markup: view.reply_markup });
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
          await store.deleteSetting("pay_channel_id");
          await send(chatId, "✅ To'lovlar kanali o'chirildi.");
          return true;
        }
        if (!arg1 || !/^https:\/\/t\.me\//.test(arg1)) {
          await send(chatId, "Namuna: /setpay https://t.me/kanal");
          return true;
        }
        await store.setSetting("pay_channel", arg1);
        await store.deleteSetting("pay_channel_id");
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

    if (text === "/id") {
      await send(chatId, `🆔 Sizning Telegram ID: <code>${from.id}</code>`);
      return;
    }
    if (user.blocked && !isAdmin) {
      await send(chatId, TEXT.blocked, { reply_markup: { remove_keyboard: true } });
      return;
    }

    if (isAdmin && text.startsWith("/") && !isStart && (await adminCommand(chatId, text))) return;
    if (isAdmin && text === BTN.admin) {
      await adminCommand(chatId, "/admin");
      return;
    }

    if (isAdmin && user.state === "adm:cast" && !text.startsWith("/") && text !== BTN.back) {
      await setState(from.id, `adm:castok:${message.message_id}`);
      const count = (await store.userIds()).filter((id) => id !== chatId).length;
      await send(chatId, `📣 Yuqoridagi xabar <b>${count}</b> ta foydalanuvchiga yuborilsinmi?`, {
        reply_markup: adminBroadcastKeyboard(message.message_id),
      });
      return;
    }

    // A menu button leaves a half-finished admin input instead of being read as its value.
    const isMenuButton = Object.values(BTN).some((label) => label !== BTN.back && label === text);
    if (isAdmin && user.state?.startsWith("adm:") && isMenuButton) {
      await setState(from.id, null);
      user = { ...user, state: null };
    }

    if (
      isAdmin &&
      user.state?.startsWith("adm:") &&
      !user.state.startsWith("adm:castok:") &&
      text &&
      !text.startsWith("/")
    ) {
      if (text === BTN.back) {
        await setState(from.id, null);
        await mainMenu(chatId);
      } else {
        await adminInput(chatId, user.state, text);
      }
      return;
    }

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
        await send(chatId, earnText(link, user.referrals_count, settings.bonus), {
          reply_markup: shareKeyboard(link),
        });
        return;
      }
      case BTN.withdraw:
        await setState(from.id, null);
        if (settings.platforms.length === 0) await send(chatId, TEXT.noPlatforms);
        else
          await send(chatId, TEXT.choosePlatform, {
            reply_markup: platformsKeyboard(settings.platforms),
          });
        return;
      case BTN.account:
        await setState(from.id, null);
        await send(chatId, accountText(user), { reply_markup: accountKeyboard() });
        return;
      case BTN.contest: {
        await setState(from.id, null);
        if (!settings.contestOn || !settings.contestStart) {
          await send(chatId, "🏆 Hozir konkurs o'tkazilmayapti.", {
            reply_markup: await menuKeyboard(chatId),
          });
          return;
        }
        const [top, mine, me] = await Promise.all([
          store.contestTop(settings.contestStart, CONTEST_PLACES),
          store.contestCount(settings.contestStart, from.id),
          tg<{ username: string }>("getMe"),
        ]);
        const link = referralLink(me.username, from.id);
        await send(
          chatId,
          `🏆 <b>Referal konkurs</b>\n\n${escapeHtml(settings.contestText)}\n\n` +
            `<b>🎁 Mukofotlar:</b>\n${prizesText(settings.contestPrizes)}\n\n` +
            `<b>Reyting (birinchi ${CONTEST_PLACES} ta):</b>\n${contestBoard(top, settings.contestPrizes)}\n\n` +
            `👥 Sizning konkursdagi takliflaringiz: ${mine} ta\n\n🔗 Havolangiz:\n${link}`,
          { reply_markup: shareKeyboard(link) },
        );
        return;
      }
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
      await send(chatId, TEXT.supportSent, { reply_markup: await menuKeyboard(chatId) });
      return;
    }

    if (user.state?.startsWith("wd:") && text) {
      const platform = user.state.slice(3);
      if (!isPlatform(platform) || !settings.platforms.includes(platform)) {
        await setState(from.id, null);
        await send(chatId, TEXT.noPlatforms, { reply_markup: await menuKeyboard(chatId) });
        return;
      }
      if (text.length > 64) {
        await send(chatId, "❌ Hisob raqami noto'g'ri. Qaytadan yuboring.", {
          reply_markup: backKeyboard,
        });
        return;
      }
      const request = await store.requestWithdrawal(
        from.id,
        platform,
        text,
        settings.minWithdraw,
      );
      if (!request) {
        await setState(from.id, null);
        await send(chatId, lowBalanceText(settings.minWithdraw), { reply_markup: await menuKeyboard(chatId) });
        return;
      }
      await send(
        chatId,
        `✅ So'rovingiz qabul qilindi!\n\n🏦 ${platform}\n🔢 Hisob: <code>${escapeHtml(text)}</code>\n💵 ${formatSum(request.amount)}\n\nAdmin tasdiqlagach xabar beramiz.`,
        { reply_markup: await menuKeyboard(chatId) },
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

    if (data.startsWith("a:")) {
      const settings = await getSettings();
      if (!settings.adminIds.includes(from.id)) {
        await answer("Ruxsat yo'q.");
        return;
      }
      const [, action = "", ...rest] = data.split(":");
      const arg = rest.join(":");
      let view: AdminView = "home";
      if (action === "pending") {
        const requests = await store.pendingWithdrawals(10);
        if (requests.length === 0) {
          await answer("Kutilayotgan so'rovlar yo'q.");
          return;
        }
        await answer();
        for (const request of requests) {
          const payee = await findUser(request.tg_id);
          await send(
            chatId,
            `💳 <b>Pul yechish so'rovi</b>\n👤 ${escapeHtml(payee?.first_name ?? "—")}\nID: ${request.tg_id}\n` +
              `🏦 ${request.platform}\n🔢 Hisob: <code>${escapeHtml(request.account)}</code>\n💵 ${formatSum(request.amount)}`,
            { reply_markup: decisionKeyboard(request.id) },
          );
        }
        return;
      }
      if (action === "block" || action === "unblock") {
        const id = Number(arg);
        if (settings.adminIds.includes(id)) {
          await answer("Adminni bloklab bo'lmaydi.");
          return;
        }
        if (!(await findUser(id))) {
          await answer("Foydalanuvchi topilmadi.");
          return;
        }
        await store.setBlocked(id, action === "block");
        await answer(action === "block" ? "⛔️ Bloklandi." : "✅ Blokdan chiqarildi.");
        await userCard(chatId, (await findUser(id))!);
        return;
      }
      if (action === "balu" && /^\d{1,15}$/.test(arg)) {
        await answer();
        await setState(from.id, `adm:balu:${arg}`);
        await send(chatId, USER_BALANCE_PROMPT, { reply_markup: adminCancelKeyboard() });
        return;
      }
      if (action === "castok") {
        const state = (await findUser(from.id))?.state;
        // The state is cleared first, so a second press cannot send the message twice.
        if (state !== `adm:castok:${arg}`) {
          await answer("Bu xabar allaqachon yuborilgan yoki bekor qilingan.");
          return;
        }
        await setState(from.id, null);
        await answer();
        await send(chatId, "📣 Yuborish boshlandi. Tugagach natijasini yozaman.");
        // Not awaited: the bot keeps answering users while the broadcast runs.
        void broadcast(chatId, Number(arg)).catch((error) =>
          console.error("Broadcast failed", error),
        );
        return;
      }
      const prompt = { addadmin: "adm:admin", min: "adm:min", bonus: "adm:bonus", addch: "adm:ch", setpay: "adm:pay", bal: "adm:bal", user: "adm:user", cast: "adm:cast", context: "adm:context" }[action];
      if (prompt) {
        await answer();
        await setState(from.id, prompt);
        await send(chatId, ADMIN_PROMPT[prompt] ?? "", { reply_markup: adminCancelKeyboard() });
        return;
      }
      if (action === "prize") {
        const place = Number(arg);
        await answer();
        if (!Number.isInteger(place) || place < 1 || place > CONTEST_PLACES) return;
        await setState(from.id, `adm:prize:${place}`);
        await send(chatId, prizePrompt(place), { reply_markup: prizeCancel });
        return;
      }
      if (
        action === "prizes" ||
        action === "settings" ||
        action === "stats" ||
        action === "admins" ||
        action === "plat" ||
        action === "ch" ||
        action === "pay" ||
        action === "contest"
      ) {
        view = action;
      } else if (action === "prizeclr") {
        await store.deleteSetting("contest_prizes");
        view = "prizes";
      } else if (action === "conpay") {
        // Taken atomically, so two admins pressing at once cannot pay twice.
        const winners = parseWinners(await store.takeSetting("contest_pending"));
        if (winners.length === 0) {
          await answer("Tasdiqlanadigan mukofot yo'q yoki allaqachon berilgan.");
          return;
        }
        const lines: string[] = [];
        for (const winner of winners) {
          const balance = await store.addBalance(winner.tg_id, winner.prize);
          lines.push(
            `${balance === null ? "⚠️" : "✅"} ${winner.place}-o'rin — <code>${winner.tg_id}</code>: ${formatSum(winner.prize)}` +
              (balance === null ? " (foydalanuvchi topilmadi)" : ""),
          );
          if (balance !== null)
            await sendSafe(
              winner.tg_id,
              `🎉 Tabriklaymiz! Konkursda ${winner.place}-o'rinni egalladingiz.\n\n🎁 Hisobingizga ${formatSum(winner.prize)} qo'shildi.\n💵 Balansingiz: ${formatSum(balance)}`,
            );
        }
        await send(chatId, `🏆 <b>Mukofotlar berildi</b>\n\n${lines.join("\n")}`);
        view = "contest";
      } else if (action === "conrm") {
        const rest = settings.contestPending.filter((w) => w.tg_id !== Number(arg));
        if (rest.length > 0) await store.setSetting("contest_pending", JSON.stringify(rest));
        else await store.deleteSetting("contest_pending");
        view = "contest";
      } else if (action === "conno") {
        await store.deleteSetting("contest_pending");
        view = "contest";
      } else if (action === "con") {
        if (settings.contestPending.length > 0) {
          await answer("Avval oldingi konkurs g'oliblarini tasdiqlang yoki bekor qiling.");
          return;
        }
        // Starting and stopping message everyone, so both ask first.
        await answer();
        await send(
          chatId,
          settings.contestOn
            ? "🛑 Konkurs yakunlansinmi? Hammaga natija boradi. Mukofotlar faqat siz g'oliblarni tasdiqlaganingizdan keyin beriladi."
            : "▶️ Konkurs boshlansinmi? Hammaga xabar boradi.",
          { reply_markup: adminContestConfirmKeyboard(settings.contestOn) },
        );
        return;
      } else if (action === "conyes") {
        if ((arg === "stop") !== settings.contestOn) {
          await answer("Bu amal allaqachon bajarilgan.");
          return;
        }
        if (settings.contestPending.length > 0) {
          await answer("Avval oldingi konkurs g'oliblarini tasdiqlang yoki bekor qiling.");
          return;
        }
        let notice: string;
        if (settings.contestOn) {
          const top = settings.contestStart
            ? await store.contestTop(settings.contestStart, CONTEST_PLACES)
            : [];
          await store.deleteSetting("contest_on");
          const board = contestBoard(top, settings.contestPrizes);
          await store.setSetting("contest_result", board);
          // Nothing is credited here: prizes wait until an admin confirms the winners.
          const winners = contestWinners(top, settings.contestPrizes);
          if (winners.length > 0) await store.setSetting("contest_pending", JSON.stringify(winners));
          notice =
            `🏁 <b>Referal konkurs yakunlandi!</b>\n\n<b>Natijalar:</b>\n${board}` +
            (winners.length > 0
              ? `\n\n⏳ Mukofotlar admin natijalarni tekshirib tasdiqlagach beriladi.`
              : "");
        } else {
          await store.setSetting("contest_start", new Date().toISOString());
          await store.setSetting("contest_on", "1");
          notice =
            `🏆 <b>Referal konkurs boshlandi!</b>\n\n${escapeHtml(settings.contestText)}\n\n` +
            `<b>🎁 Mukofotlar:</b>\n${prizesText(settings.contestPrizes)}\n\n` +
            `Reytingni menyudagi «${BTN.contest}» tugmasi orqali kuzating.`;
        }
        // Not awaited: the bot keeps answering while everyone is notified.
        void announce(notice).catch((error) => console.error("Contest notice failed", error));
        view = "contest";
      } else if (action === "deladmin") {
        const id = Number(arg);
        if (id === from.id || ownerIds.includes(id)) {
          await answer("Bu adminni olib tashlab bo'lmaydi.");
          return;
        }
        await store.setSetting("admin_ids", settings.adminIds.filter((a) => a !== id).join(","));
        view = "admins";
      } else if (action === "tg") {
        const platform = PLATFORMS[Number(arg)];
        if (platform) {
          const disabled = PLATFORMS.filter((p) => !settings.platforms.includes(p));
          const next = disabled.includes(platform)
            ? disabled.filter((p) => p !== platform)
            : [...disabled, platform];
          await store.setSetting("disabled_platforms", next.join(","));
        }
        view = "plat";
      } else if (action === "delch") {
        await store.deleteChannel(arg);
        view = "ch";
      } else if (action === "payoff") {
        await store.deleteSetting("pay_channel");
        await store.deleteSetting("pay_channel_id");
        view = "pay";
      }
      await answer();
      await setState(from.id, null);
      const screen = await adminView(view, from.id);
      if (callback.message) {
        try {
          await tg("editMessageText", {
            chat_id: chatId,
            message_id: callback.message.message_id,
            text: screen.text,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: screen.reply_markup,
          });
          return;
        } catch (error) {
          console.error("Could not update the admin panel message", error);
        }
      }
      await send(chatId, screen.text, { reply_markup: screen.reply_markup });
      return;
    }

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
      // Every real payout is announced in the payment channel as soon as it is paid.
      if (paid && settings.payChannelId) {
        const payee = await findUser(request.tg_id);
        await sendSafe(
          settings.payChannelId,
          payoutPost({
            name: payee?.first_name ?? "Foydalanuvchi",
            amount: request.amount,
            platform: request.platform,
            account: request.account,
          }),
        );
      }
      return;
    }

    const user = (await findUser(from.id)) ?? (await createUser(from, null));
    if (user.blocked) {
      await answer(TEXT.blocked);
      return;
    }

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
      const settings = await getSettings();
      if (data === "wdmenu") {
        await answer();
        if (settings.platforms.length === 0) await send(chatId, TEXT.noPlatforms);
        else
          await send(chatId, TEXT.choosePlatform, {
            reply_markup: platformsKeyboard(settings.platforms),
          });
        return;
      }
      const platform = data.slice(3);
      if (!isPlatform(platform) || !settings.platforms.includes(platform)) {
        await answer(TEXT.noPlatforms);
        return;
      }
      if (!canWithdraw(user.balance, settings.minWithdraw)) {
        await answer(lowBalanceText(settings.minWithdraw));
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
