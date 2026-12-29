// Pure bot rules, texts and keyboards. No I/O here so the rules stay testable.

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

export function canWithdraw(balance: number): boolean {
  return balance >= MIN_WITHDRAW;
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

export function platformsKeyboard() {
  const rows: InlineButton[][] = PLATFORMS.map((p) => [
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
  lowBalance: `⚠️ Hisobingizda yetarli mablag' mavjud emas!\n\nMinimal yechib olish miqdori: ${MIN_WITHDRAW} so'm.`,
} as const;

export function earnText(link: string, referrals: number): string {
  return (
    `🔗 <b>Sizning taklif havolangiz:</b>\n\n${link}\n\n` +
    `Yuqoridagi taklif havolangizni do'stlaringizga tarqating va har bir to'liq ro'yxatdan o'tgan ` +
    `taklifingiz uchun ${REFERRAL_BONUS} so'm hisobingizga qo'shiladi.\n\n` +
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
