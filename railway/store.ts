import { SQL } from "bun";

import type { BotStore, BotUser, BotWithdrawal } from "../src/lib/bot/core";

type Row = Record<string, unknown>;

// Postgres bigint columns arrive as strings; Telegram ids fit in a JS number.
function toUser(row: Row): BotUser {
  return {
    ...(row as unknown as BotUser),
    tg_id: Number(row["tg_id"]),
    referrer_id: row["referrer_id"] == null ? null : Number(row["referrer_id"]),
  };
}

function toWithdrawal(row: Row | undefined): BotWithdrawal | null {
  if (!row) return null;
  return { ...(row as unknown as BotWithdrawal), tg_id: Number(row["tg_id"]) };
}

/** The bot's storage on a plain Postgres database (Railway). */
export async function createPgStore(
  databaseUrl: string,
  defaultAdminIds: string,
): Promise<BotStore> {
  const sql = new SQL(databaseUrl);
  const schema = await Bun.file(new URL("./schema.sql", import.meta.url)).text();
  await sql.unsafe(schema);
  await sql`INSERT INTO bot_settings (key, value) VALUES ('admin_ids', ${defaultAdminIds}) ON CONFLICT (key) DO NOTHING`;

  return {
    async claimUpdate(updateId) {
      const rows =
        await sql`INSERT INTO bot_updates (update_id) VALUES (${updateId}) ON CONFLICT DO NOTHING RETURNING update_id`;
      return rows.length > 0;
    },
    async settings() {
      return await sql`SELECT key, value FROM bot_settings`;
    },
    async setSetting(key, value) {
      await sql`INSERT INTO bot_settings (key, value) VALUES (${key}, ${value}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    },
    async deleteSetting(key) {
      await sql`DELETE FROM bot_settings WHERE key = ${key}`;
    },
    async findUser(tgId) {
      const rows = await sql`SELECT * FROM bot_users WHERE tg_id = ${tgId}`;
      return rows[0] ? toUser(rows[0]) : null;
    },
    async insertUser(user) {
      await sql`INSERT INTO bot_users (tg_id, first_name, username, referrer_id)
        VALUES (${user.tg_id}, ${user.first_name}, ${user.username}, ${user.referrer_id}) ON CONFLICT (tg_id) DO NOTHING`;
    },
    async updateUser(tgId, patch) {
      if ("state" in patch)
        await sql`UPDATE bot_users SET state = ${patch.state ?? null} WHERE tg_id = ${tgId}`;
      if (patch.phone !== undefined)
        await sql`UPDATE bot_users SET phone = ${patch.phone} WHERE tg_id = ${tgId}`;
    },
    async addBalance(tgId, amount) {
      const rows =
        await sql`UPDATE bot_users SET balance = balance + ${amount}
          WHERE tg_id = ${tgId} AND balance + ${amount} >= 0 RETURNING balance`;
      return rows[0] ? Number(rows[0].balance) : null;
    },
    async userIds() {
      const rows = await sql`SELECT tg_id FROM bot_users ORDER BY created_at`;
      return rows.map((row: Row) => Number(row["tg_id"]));
    },
    async contestTop(since, limit) {
      const rows = await sql`SELECT r.referrer_id AS tg_id, u.first_name, count(*)::int AS count
        FROM bot_users r JOIN bot_users u ON u.tg_id = r.referrer_id
        WHERE r.registered AND r.registered_at >= ${since}::timestamptz
        GROUP BY r.referrer_id, u.first_name
        ORDER BY count DESC, min(r.registered_at) LIMIT ${limit}`;
      return rows.map((row: Row) => ({
        tg_id: Number(row["tg_id"]),
        first_name: (row["first_name"] as string | null) ?? null,
        count: Number(row["count"]),
      }));
    },
    async contestCount(since, tgId) {
      const [row] = await sql`SELECT count(*)::int AS count FROM bot_users
        WHERE referrer_id = ${tgId} AND registered AND registered_at >= ${since}::timestamptz`;
      return Number(row?.count ?? 0);
    },
    async channels() {
      return await sql`SELECT chat_id, url FROM bot_channels ORDER BY created_at`;
    },
    async upsertChannel(chatId, url) {
      await sql`INSERT INTO bot_channels (chat_id, url) VALUES (${chatId}, ${url}) ON CONFLICT (chat_id) DO UPDATE SET url = EXCLUDED.url`;
    },
    async deleteChannel(chatId) {
      await sql`DELETE FROM bot_channels WHERE chat_id = ${chatId}`;
    },
    async stats() {
      const [row] = await sql`SELECT
        (SELECT count(*)::int FROM bot_users) AS users,
        (SELECT count(*)::int FROM bot_users WHERE registered) AS registered,
        (SELECT count(*)::int FROM bot_withdrawals WHERE status = 'pending') AS pending`;
      return row;
    },
    async completeRegistration(tgId, bonus) {
      const [row] = await sql`SELECT bot_complete_registration(${tgId}, ${bonus}) AS ref`;
      return row?.ref == null ? null : Number(row.ref);
    },
    async requestWithdrawal(tgId, platform, account, min) {
      const rows =
        await sql`SELECT * FROM bot_request_withdrawal(${tgId}, ${platform}, ${account}, ${min})`;
      return toWithdrawal(rows[0]);
    },
    async decideWithdrawal(id, paid) {
      const rows = await sql`SELECT * FROM bot_decide_withdrawal(${id}::uuid, ${paid})`;
      return toWithdrawal(rows[0]);
    },
  };
}
