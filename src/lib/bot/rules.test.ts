import { expect, test } from "bun:test";

import {
  activePlatforms,
  BTN,
  canWithdraw,
  mainKeyboardFor,
  maskId,
  payoutPost,
  parseAmount,
  parseBalanceChange,
  parseChannel,
  parsePrizes,
} from "./rules";

test("withdrawal needs at least the minimum the admin set", () => {
  expect(canWithdraw(9999, 10000)).toBe(false);
  expect(canWithdraw(10000, 10000)).toBe(true);
  expect(canWithdraw(10000, 20000)).toBe(false);
});

test("a bookmaker switched off is not offered", () => {
  expect(activePlatforms(["Melbet"])).toEqual(["1XBET", "Coldbet", "Xparibet"]);
  expect(activePlatforms([""])).toHaveLength(4);
});

test("amounts must be positive whole numbers", () => {
  expect(parseAmount("500")).toBe(500);
  expect(parseAmount("0")).toBeNull();
  expect(parseAmount("-5")).toBeNull();
  expect(parseAmount("12.5")).toBeNull();
});

test("channels are accepted as @name, public link or id with invite link", () => {
  expect(parseChannel("@kanal1")).toEqual({ chatId: "@kanal1", url: "https://t.me/kanal1" });
  expect(parseChannel("https://t.me/kanal1")).toEqual({ chatId: "@kanal1", url: "https://t.me/kanal1" });
  expect(parseChannel("-1001234 https://t.me/+abc")).toEqual({ chatId: "-1001234", url: "https://t.me/+abc" });
  expect(parseChannel("-1001234")).toBeNull();
  expect(parseChannel("kanal")).toBeNull();
});

test("bonus money needs a user id and a non-zero whole amount", () => {
  expect(parseBalanceChange("123456789 5000")).toEqual({ tgId: 123456789, amount: 5000 });
  expect(parseBalanceChange("123456789 -5000")).toEqual({ tgId: 123456789, amount: -5000 });
  expect(parseBalanceChange("123456789 0")).toBeNull();
  expect(parseBalanceChange("5000")).toBeNull();
});

test("public posts hide the middle of the account id", () => {
  expect(maskId("635123283")).toBe("635***283");
  expect(maskId("12345")).toBe("1***");
  expect(payoutPost({ name: "Ali", amount: 15000, platform: "1XBET", account: "635123283" })).toContain(
    "🆔 ID: 635***283",
  );
});

test("the contest button is in the menu only while the contest is on", () => {
  const texts = (on: boolean) => mainKeyboardFor(false, on).keyboard.flat().map((b) => b.text);
  expect(texts(true)).toContain(BTN.contest);
  expect(texts(false)).not.toContain(BTN.contest);
});

test("the admin sets prizes for up to ten places", () => {
  expect(parsePrizes("50000 30000 20000")).toEqual([50000, 30000, 20000]);
  expect(parsePrizes("1 2 3 4 5 6 7 8 9 10 11")).toBeNull();
  expect(parsePrizes("0 0")).toBeNull();
  expect(parsePrizes("ming")).toBeNull();
});
