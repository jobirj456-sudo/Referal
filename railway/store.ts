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
    async takeSetting(key) {
      const rows = await sql`DELETE FROM bot_settings WHERE key = ${key} RETURNING value`;
      return rows[0] ? String(rows[0].value) : null;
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
      const rows = await sql`SELECT tg_id FROM bot_users WHERE NOT blocked ORDER BY created_at`;
      return rows.map((row: Row) => Number(row["tg_id"]));
    },
    async contestTop(since, limit) {
      const rows = await sql`SELECT r.referrer_id AS tg_id, u.first_name, count(*)::int AS count
        FROM bot_users r JOIN bot_users u ON u.tg_id = r.referrer_id
        WHERE r.registered AND NOT u.blocked AND r.registered_at >= ${since}::timestamptz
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
        count(*)::int AS users,
        count(*) FILTER (WHERE registered)::int AS registered,
        count(*) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent')::int AS today,
        count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS week,
        count(*) FILTER (WHERE blocked)::int AS blocked,
        COALESCE(sum(balance), 0)::int AS balances,
        COALESCE(sum(withdrawn), 0)::int AS paid,
        (SELECT count(*)::int FROM bot_withdrawals WHERE status = 'pending') AS pending,
        (SELECT COALESCE(sum(amount), 0)::int FROM bot_withdrawals WHERE status = 'pending') AS "pendingSum"
        FROM bot_users`;
      return row;
    },
    async pendingWithdrawals(limit) {
      const rows =
        await sql`SELECT * FROM bot_withdrawals WHERE status = 'pending' ORDER BY created_at LIMIT ${limit}`;
      return rows.map((row: Row) => toWithdrawal(row)!);
    },
    async topReferrers(limit) {
      const rows = await sql`SELECT tg_id, first_name, referrals_count FROM bot_users
        WHERE referrals_count > 0 AND NOT blocked ORDER BY referrals_count DESC, created_at LIMIT ${limit}`;
      return rows.map((row: Row) => ({
        tg_id: Number(row["tg_id"]),
        first_name: (row["first_name"] as string | null) ?? null,
        count: Number(row["referrals_count"]),
      }));
    },
    async findByUsername(username) {
      const rows = await sql`SELECT * FROM bot_users WHERE lower(username) = lower(${username}) LIMIT 1`;
      return rows[0] ? toUser(rows[0]) : null;
    },
    async setBlocked(tgId, blocked) {
      await sql`UPDATE bot_users SET blocked = ${blocked} WHERE tg_id = ${tgId}`;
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
