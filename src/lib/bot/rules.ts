// Pure bot rules, texts and keyboards. No I/O here so the rules stay testable.

// Defaults; admins can change both in the admin panel.
export const REFERRAL_BONUS = 500;
export const MIN_WITHDRAW = 10000;
export const PLATFORMS = ["1XBET", "Coldbet", "Xparibet", "Melbet"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const BTN = {
  phone: "📞 Telefon raqamni yuborish",
  earn: "💰 Pul ishlash",
  withdraw: "💳 Pul yechish",
  account: "💵 Hisobim",
  support: "☎️ Murojaat",
  history: "🧾 To'lovlar tarixi",
  back: "⏪ Orqaga",
  admin: "👑 Admin panel",
  contest: "🏆 Konkurs",
} as const;

type Style = "primary" | "success" | "danger";
type ReplyButton = { text: string; style?: Style; request_contact?: boolean };
type InlineButton = { text: string; style?: Style; url?: string; callback_data?: string };

export function isPlatform(value: string): value is Platform {
  return (PLATFORMS as readonly string[]).includes(value);
}

/** Referrer ID from "/start 12345". A user can never refer themselves. */
export function parseReferrer(text: string, selfId: number): number | null {
  const match = /^\/start(?:@\w+)?\s+(\d{1,15})$/.exec(text.trim());
  if (!match?.[1]) return null;
  const id = Number(match[1]);
  if (!Number.isSafeInteger(id) || id <= 0 || id === selfId) return null;
  return id;
}

export function canWithdraw(balance: number, min: number = MIN_WITHDRAW): boolean {
  return balance >= min;
}

/** Platforms users may withdraw to: all of them except the ones admins switched off. */
export function activePlatforms(disabled: readonly string[]): Platform[] {
  return PLATFORMS.filter((p) => !disabled.includes(p));
}

/** A whole positive amount in so'm, or null. */
export function parseAmount(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,9}$/.test(value)) return null;
  const amount = Number(value);
  return amount > 0 ? amount : null;
}

/** "@kanal", "https://t.me/kanal" or "-100123 https://t.me/+invite" as a channel, or null. */
export function parseChannel(text: string): { chatId: string; url: string } | null {
  const [first = "", link] = text.trim().split(/\s+/);
  const name = /^https:\/\/t\.me\/([A-Za-z0-9_]{4,})$/.exec(first)?.[1];
  const chatId = name ? `@${name}` : first;
  if (!/^(@[A-Za-z0-9_]{4,}|-100\d+)$/.test(chatId)) return null;
  const url = link ?? (chatId.startsWith("@") ? `https://t.me/${chatId.slice(1)}` : null);
  if (!url || !/^https:\/\/t\.me\//.test(url)) return null;
  return { chatId, url };
}

/** "123456789 500" or "123456789 -500": a user id and a non-zero balance change, or null. */
export function parseBalanceChange(text: string): { tgId: number; amount: number } | null {
  const match = /^(\d{1,15})\s+([+-]?\d{1,9})$/.exec(text.trim());
  if (!match?.[1] || !match[2]) return null;
  const tgId = Number(match[1]);
  const amount = Number(match[2]);
  if (!Number.isSafeInteger(tgId) || tgId <= 0 || amount === 0) return null;
  return { tgId, amount };
}

/** Hides the middle of an account id for public posts: 635123283 becomes 635***283. */
export function maskId(id: number | string): string {
  const value = String(id).trim();
  return value.length <= 6 ? `${value.slice(0, 1)}***` : `${value.slice(0, 3)}***${value.slice(-3)}`;
}

/** The public post for one paid withdrawal. */
export function payoutPost(p: { name: string; amount: number; platform: string; account: string }): string {
  return (
    `🔥 <b>PUL CHIQARILDI!</b>\n\n` +
    `👤 Ism: ${escapeHtml(p.name)}\n` +
    `💰 Summa: ${formatSum(p.amount)}\n` +
    `🏦 Bukmeker: ${escapeHtml(p.platform)}\n` +
    `🆔 ID: ${escapeHtml(maskId(p.account))}\n` +
    `✅ To'lov muvaffaqiyatli amalga oshirildi!`
  );
}

export function referralLink(botUsername: string, userId: number): string {
  return `https://t.me/${botUsername}?start=${userId}`;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function formatSum(amount: number): string {
  return `${amount} so'm`;
}

export const phoneKeyboard = {
  keyboard: [[{ text: BTN.phone, request_contact: true, style: "primary" }]] satisfies ReplyButton[][],
  resize_keyboard: true,
};

export const mainKeyboard = {
  keyboard: [
    [{ text: BTN.earn, style: "success" }],
    [
      { text: BTN.withdraw, style: "primary" },
      { text: BTN.account, style: "primary" },
    ],
    [{ text: BTN.support, style: "danger" }, { text: BTN.history }],
  ] satisfies ReplyButton[][],
  resize_keyboard: true,
};

/** The main menu: the contest button only while a contest runs, the admin button only for admins. */
export function mainKeyboardFor(isAdmin: boolean, contestOn = false) {
  const keyboard: ReplyButton[][] = [...mainKeyboard.keyboard];
  if (contestOn) keyboard.push([{ text: BTN.contest, style: "success" }]);
  if (isAdmin) keyboard.push([{ text: BTN.admin, style: "primary" }]);
  return { keyboard, resize_keyboard: true };
}

export const CONTEST_TEXT = "Eng ko'p do'st taklif qilganlar g'olib bo'ladi!";

export const CONTEST_PLACES = 10;

/** Prize amounts for places 1..10 from "50000 30000 20000"; places left out win nothing. */
export function parsePrizes(text: string): number[] | null {
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length === 0 || parts.length > CONTEST_PLACES) return null;
  if (!parts.every((part) => /^\d{1,9}$/.test(part))) return null;
  const prizes = parts.map(Number);
  return prizes.some((prize) => prize > 0) ? prizes : null;
}

/** The prize list after one place gets a new amount; 0 removes that place's prize. */
export function setPrize(prizes: readonly number[], place: number, amount: number): number[] {
  const next = Array.from({ length: CONTEST_PLACES }, (_, index) => prizes[index] ?? 0);
  next[place - 1] = amount;
  while (next.length > 0 && next[next.length - 1] === 0) next.pop();
  return next;
}

export type ContestWinner = { tg_id: number; first_name: string | null; place: number; prize: number };

/** Who is owed a prize when the contest ends. Nothing is paid until an admin confirms. */
export function contestWinners(
  top: { tg_id: number; first_name: string | null }[],
  prizes: readonly number[],
): ContestWinner[] {
  return top
    .slice(0, CONTEST_PLACES)
    .map((row, index) => ({
      tg_id: row.tg_id,
      first_name: row.first_name,
      place: index + 1,
      prize: prizes[index] ?? 0,
    }))
    .filter((winner) => winner.prize > 0);
}

/** Reads the saved list of winners waiting for confirmation; anything malformed is dropped. */
export function parseWinners(json: string | null | undefined): ContestWinner[] {
  if (!json) return [];
  try {
    const list: unknown = JSON.parse(json);
    if (!Array.isArray(list)) return [];
    return list.filter(
      (w): w is ContestWinner =>
        typeof w === "object" &&
        w !== null &&
        Number.isSafeInteger(w.tg_id) &&
        Number.isSafeInteger(w.place) &&
        Number.isSafeInteger(w.prize) &&
        w.prize > 0,
    );
  } catch {
    return [];
  }
}

export function winnersText(winners: readonly ContestWinner[]): string {
  return winners
    .map(
      (w) =>
        `${w.place}-o'rin — ${escapeHtml(w.first_name ?? "Foydalanuvchi")} (<code>${w.tg_id}</code>) — ${formatSum(w.prize)}`,
    )
    .join("\n");
}

/** The prize list by place, or a note that no prizes are set. */
export function prizesText(prizes: readonly number[]): string {
  const lines = prizes
    .map((prize, index) => (prize > 0 ? `${index + 1}-o'rin — ${formatSum(prize)}` : ""))
    .filter(Boolean);
  return lines.length ? lines.join("\n") : "Mukofotlar belgilanmagan.";
}

/** The contest ranking, best first, with the prize each place wins. */
export function contestBoard(
  top: { first_name: string | null; count: number }[],
  prizes: readonly number[] = [],
): string {
  if (top.length === 0) return "Hozircha hech kim taklif qilmadi.";
  const medals = ["🥇", "🥈", "🥉"];
  return top
    .slice(0, CONTEST_PLACES)
    .map((row, index) => {
      const prize = prizes[index] ?? 0;
      return (
        `${medals[index] ?? `${index + 1}.`} ${escapeHtml(row.first_name ?? "Foydalanuvchi")} — ${row.count} ta` +
        (prize > 0 ? ` (🎁 ${formatSum(prize)})` : "")
      );
    })
    .join("\n");
}

export const backKeyboard = {
  keyboard: [[{ text: BTN.back, style: "danger" }]] satisfies ReplyButton[][],
  resize_keyboard: true,
};

export function subscribeKeyboard(channels: { url: string }[]) {
  const rows: InlineButton[][] = channels.map((c) => [
    { text: "➕ Obuna bo'lish", url: c.url, style: "primary" },
  ]);
  rows.push([{ text: "✅ Tekshirish", callback_data: "check", style: "success" }]);
  return { inline_keyboard: rows };
}

export function platformsKeyboard(platforms: readonly Platform[] = PLATFORMS) {
  const rows: InlineButton[][] = platforms.map((p) => [
    { text: p, callback_data: `wd:${p}`, style: "primary" },
  ]);
  return { inline_keyboard: rows };
}

export function shareKeyboard(link: string) {
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(
    "Botga qo'shiling va pul ishlang!",
  )}`;
  return {
    inline_keyboard: [[{ text: "↗️ Ulashish", url: share, style: "success" }]] satisfies InlineButton[][],
  };
}

export function accountKeyboard() {
  return {
    inline_keyboard: [
      [{ text: BTN.withdraw, callback_data: "wdmenu", style: "primary" }],
    ] satisfies InlineButton[][],
  };
}

export function decisionKeyboard(withdrawalId: string) {
  return {
    inline_keyboard: [
      [
        { text: "✅ To'landi", callback_data: `pay:${withdrawalId}`, style: "success" },
        { text: "❌ Rad etish", callback_data: `rej:${withdrawalId}`, style: "danger" },
      ],
    ] satisfies InlineButton[][],
  };
}

export const TEXT = {
  askPhone: "📲 Botdan foydalanish uchun telefon raqami orqali ro'yxatdan o'tishingiz kerak:",
  ownPhoneOnly: "❌ Faqat o'zingizning telefon raqamingizni pastdagi tugma orqali yuboring.",
  subscribe: "❌ Kechirasiz, botimizdan foydalanish uchun ushbu kanallarga obuna bo'lishingiz kerak.",
  notSubscribed: "❌ Siz hali barcha kanallarga obuna bo'lmadingiz!",
  mainMenu: "🖥 Asosiy menyudasiz!",
  choosePlatform: "💳 Quyidagilardan birini tanlang:",
  askSupport: "📝 Murojaat matnini yozib yuboring.",
  supportSent: "✅ Murojaatingiz adminga yuborildi. Tez orada javob beramiz.",
  noPayChannel: "⚠️ To'lov kanali mavjud emas!",
  noPlatforms: "⚠️ Hozircha pul yechish yo'nalishlari yopiq.",
  blocked: "⛔️ Siz botdan foydalanishdan bloklangansiz.",
} as const;

export function lowBalanceText(min: number): string {
  return `⚠️ Hisobingizda yetarli mablag' mavjud emas!\n\nMinimal yechib olish miqdori: ${min} so'm.`;
}

export function earnText(link: string, referrals: number, bonus: number): string {
  return (
    `🔗 <b>Sizning taklif havolangiz:</b>\n\n${link}\n\n` +
    `Yuqoridagi taklif havolangizni do'stlaringizga tarqating va har bir to'liq ro'yxatdan o'tgan ` +
    `taklifingiz uchun ${bonus} so'm hisobingizga qo'shiladi.\n\n` +
    `👥 <b>Takliflaringiz:</b> ${referrals} ta`
  );
}

export function accountText(u: {
  tg_id: number;
  balance: number;
  referrals_count: number;
  withdrawn: number;
}): string {
  return (
    `🆔 <b>Sizning ID raqamingiz:</b> <code>${u.tg_id}</code>\n\n` +
    `💵 <b>Balansingiz:</b> ${formatSum(u.balance)}\n` +
    `👥 <b>Takliflaringiz:</b> ${u.referrals_count} ta\n\n` +
    `💳 <b>Yechib olgan pullaringiz:</b> ${formatSum(u.withdrawn)}`
  );
}

// ---- Admin panel keyboards ----

const backRow: InlineButton[] = [{ text: "⏪ Panelga qaytish", callback_data: "a:home" }];

export function adminHomeKeyboard(pending = 0) {
  return {
    inline_keyboard: [
      [
        {
          text: `⏳ To'lov so'rovlari${pending ? ` (${pending})` : ""}`,
          callback_data: "a:pending",
          style: pending ? "danger" : "primary",
        },
      ],
      [
        { text: "📊 Statistika", callback_data: "a:stats", style: "primary" },
        { text: "🔎 Foydalanuvchi", callback_data: "a:user", style: "primary" },
      ],
      [
        { text: "💰 Bonus pul berish", callback_data: "a:bal", style: "success" },
        { text: "🏆 Konkurs", callback_data: "a:contest", style: "success" },
      ],
      [{ text: "📣 Hammaga xabar yuborish", callback_data: "a:cast" }],
      [
        { text: "⚙️ Sozlamalar", callback_data: "a:settings" },
        { text: "🔄 Yangilash", callback_data: "a:home" },
      ],
    ] satisfies InlineButton[][],
  };
}

export function adminSettingsKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "💳 Minimal yechish", callback_data: "a:min" },
        { text: "🎁 Referal narxi", callback_data: "a:bonus" },
      ],
      [
        { text: "📢 Majburiy obuna", callback_data: "a:ch", style: "primary" },
        { text: "🧾 To'lov kanali", callback_data: "a:pay", style: "primary" },
      ],
      [
        { text: "👥 Adminlar", callback_data: "a:admins", style: "primary" },
        { text: "🏦 Bukmekerlar", callback_data: "a:plat", style: "primary" },
      ],
      backRow,
    ] satisfies InlineButton[][],
  };
}

export function adminStatsKeyboard() {
  return {
    inline_keyboard: [[{ text: "🔄 Yangilash", callback_data: "a:stats" }], backRow],
  };
}

export function adminUserKeyboard(userId: number, blocked: boolean) {
  return {
    inline_keyboard: [
      [{ text: "💰 Balansni o'zgartirish", callback_data: `a:balu:${userId}`, style: "success" }],
      [
        blocked
          ? { text: "✅ Blokdan chiqarish", callback_data: `a:unblock:${userId}`, style: "success" }
          : { text: "⛔️ Bloklash", callback_data: `a:block:${userId}`, style: "danger" },
      ],
      backRow,
    ] satisfies InlineButton[][],
  };
}

export function adminCancelKeyboard() {
  return { inline_keyboard: [[{ text: "✖️ Bekor qilish", callback_data: "a:home" }]] };
}

export function adminBroadcastKeyboard(messageId: number) {
  return {
    inline_keyboard: [
      [
        { text: "✅ Yuborish", callback_data: `a:castok:${messageId}`, style: "success" },
        { text: "✖️ Bekor qilish", callback_data: "a:home", style: "danger" },
      ],
    ] satisfies InlineButton[][],
  };
}

export function adminContestConfirmKeyboard(on: boolean) {
  return {
    inline_keyboard: [
      [
        { text: "✅ Ha", callback_data: `a:conyes:${on ? "stop" : "start"}`, style: "success" },
        { text: "✖️ Yo'q", callback_data: "a:contest", style: "danger" },
      ],
    ] satisfies InlineButton[][],
  };
}

export function percent(part: number, total: number): string {
  return `${total ? Math.round((part / total) * 100) : 0}%`;
}

export function adminAdminsKeyboard(adminIds: number[], selfId: number) {
  const rows: InlineButton[][] = adminIds
    .filter((id) => id !== selfId)
    .map((id) => [{ text: `❌ ${id}`, callback_data: `a:deladmin:${id}`, style: "danger" }]);
  rows.push([{ text: "➕ Admin qo'shish", callback_data: "a:addadmin", style: "success" }], backRow);
  return { inline_keyboard: rows };
}

export function adminPlatformsKeyboard(active: readonly Platform[]) {
  const rows: InlineButton[][] = PLATFORMS.map((p, index) => [
    {
      text: `${active.includes(p) ? "✅" : "🚫"} ${p}`,
      callback_data: `a:tg:${index}`,
      style: active.includes(p) ? "success" : "danger",
    },
  ]);
  rows.push(backRow);
  return { inline_keyboard: rows };
}

export function adminChannelsKeyboard(channels: { chat_id: string }[]) {
  const rows: InlineButton[][] = channels.map((c) => [
    { text: `❌ ${c.chat_id}`, callback_data: `a:delch:${c.chat_id}`, style: "danger" },
  ]);
  rows.push([{ text: "➕ Kanal qo'shish", callback_data: "a:addch", style: "success" }], backRow);
  return { inline_keyboard: rows };
}

export function adminContestKeyboard(on: boolean, pending: readonly ContestWinner[] = []) {
  const rows: InlineButton[][] = [];
  if (pending.length > 0) {
    rows.push(
      [{ text: "✅ G'oliblarni tasdiqlash va mukofot berish", callback_data: "a:conpay", style: "success" }],
      ...pending.map((w): InlineButton[] => [
        {
          text: `➖ ${w.place}-o'rin: ${w.first_name ?? w.tg_id} — ro'yxatdan chiqarish`,
          callback_data: `a:conrm:${w.tg_id}`,
        },
      ]),
      [{ text: "❌ Mukofotlarni bekor qilish", callback_data: "a:conno", style: "danger" }],
    );
  } else {
    rows.push([
      on
        ? { text: "🛑 Konkursni tugatish", callback_data: "a:con", style: "danger" }
        : { text: "▶️ Konkursni yoqish", callback_data: "a:con", style: "success" },
    ]);
  }
  rows.push(
    [{ text: "💰 Pul mukofotlari (1–10 o'rin)", callback_data: "a:prizes", style: "primary" }],
    [{ text: "✏️ Konkurs matni (shartlar)", callback_data: "a:context" }],
    backRow,
  );
  return { inline_keyboard: rows };
}

/** One button per place: tap a place, then send just that amount. */
export function adminPrizesKeyboard(prizes: readonly number[]) {
  const button = (place: number): InlineButton => {
    const prize = prizes[place - 1] ?? 0;
    return {
      text: `${place}-o'rin: ${prize > 0 ? formatSum(prize) : "—"}`,
      callback_data: `a:prize:${place}`,
      ...(prize > 0 ? { style: "success" as const } : {}),
    };
  };
  const rows: InlineButton[][] = [];
  for (let place = 1; place <= CONTEST_PLACES; place += 2) rows.push([button(place), button(place + 1)]);
  rows.push(
    [{ text: "🗑 Hammasini tozalash", callback_data: "a:prizeclr", style: "danger" }],
    [{ text: "⬅️ Konkursga qaytish", callback_data: "a:contest" }],
  );
  return { inline_keyboard: rows };
}

export function adminPayKeyboard(hasChannel: boolean) {
  const rows: InlineButton[][] = [
    [
      {
        text: hasChannel ? "✏️ Kanalni almashtirish" : "➕ Kanal qo'shish",
        callback_data: "a:setpay",
        style: "success",
      },
    ],
  ];
  if (hasChannel)
    rows.push([{ text: "❌ Kanalni o'chirish", callback_data: "a:payoff", style: "danger" }]);
  rows.push(backRow);
  return { inline_keyboard: rows };
}
