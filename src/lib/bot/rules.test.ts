import { expect, test } from "bun:test";

import { activePlatforms, canWithdraw, parseAmount, parseChannel } from "./rules";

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
