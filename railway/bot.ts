// Standalone bot for Railway: long polling, its own Postgres, the bot token from BOT_TOKEN.
import { createBot, type TgCall } from "../src/lib/bot/core";
import { createPgStore } from "./store";

const token = process.env["BOT_TOKEN"];
const databaseUrl = process.env["DATABASE_URL"];
if (!token) throw new Error("BOT_TOKEN is not set");
if (!databaseUrl)
  throw new Error("DATABASE_URL is not set (add a Postgres database to the Railway project)");

const tg: TgCall = async <T>(method: string, body: Record<string, unknown> = {}) => {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Telegram ${method} failed [${response.status}]: ${raw}`);
  const parsed = JSON.parse(raw) as { ok: boolean; result: T; description?: string };
  if (!parsed.ok) throw new Error(`Telegram ${method} error: ${parsed.description ?? raw}`);
  return parsed.result;
};

const store = await createPgStore(databaseUrl, process.env["ADMIN_IDS"] ?? "8787603995");
// Ids in ADMIN_IDS are always admins, even after the list was first saved in the database.
const ownerIds = (process.env["ADMIN_IDS"] ?? "")
  .split(",")
  .map((part) => Number(part.trim()))
  .filter((id) => Number.isSafeInteger(id) && id > 0);
const handleUpdate = createBot(store, tg, ownerIds);

// Polling and a webhook cannot both be active: take the bot over from any webhook.
await tg("deleteWebhook");
const me = await tg<{ username: string }>("getMe");
console.log(`Bot @${me.username} is running`);

let offset = 0;
for (;;) {
  try {
    const updates = await tg<{ update_id: number }[]>("getUpdates", {
      offset,
      timeout: 50,
      allowed_updates: ["message", "callback_query"],
    });
    for (const update of updates) {
      offset = update.update_id + 1;
      try {
        await handleUpdate(update);
      } catch (error) {
        console.error("Telegram update failed", error);
      }
    }
  } catch (error) {
    console.error("getUpdates failed", error);
    await Bun.sleep(3000);
  }
}
