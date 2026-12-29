-- Railway Postgres schema for the bot. Safe to run on every start.
CREATE TABLE IF NOT EXISTS bot_users (
  tg_id bigint PRIMARY KEY,
  first_name text,
  username text,
  phone text,
  referrer_id bigint,
  registered boolean NOT NULL DEFAULT false,
  balance integer NOT NULL DEFAULT 0,
  withdrawn integer NOT NULL DEFAULT 0,
  referrals_count integer NOT NULL DEFAULT 0,
  state text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE bot_users ADD COLUMN IF NOT EXISTS registered_at timestamptz;
ALTER TABLE bot_users ADD COLUMN IF NOT EXISTS blocked boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS bot_channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id text NOT NULL UNIQUE,
  url text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS bot_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tg_id bigint NOT NULL REFERENCES bot_users(tg_id) ON DELETE CASCADE,
  platform text NOT NULL,
  account text NOT NULL,
  amount integer NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz
);
CREATE TABLE IF NOT EXISTS bot_settings (
  key text PRIMARY KEY,
  value text NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_updates (
  update_id bigint PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION bot_complete_registration(p_tg_id bigint, p_bonus integer)
RETURNS bigint LANGUAGE plpgsql AS $fn$
DECLARE
  v_ref bigint;
BEGIN
  UPDATE bot_users SET registered = true, registered_at = now()
   WHERE tg_id = p_tg_id AND registered = false
   RETURNING referrer_id INTO v_ref;
  IF NOT FOUND OR v_ref IS NULL THEN
    RETURN NULL;
  END IF;
  UPDATE bot_users
     SET balance = balance + p_bonus, referrals_count = referrals_count + 1
   WHERE tg_id = v_ref AND NOT blocked;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN v_ref;
END;
$fn$;

CREATE OR REPLACE FUNCTION bot_request_withdrawal(p_tg_id bigint, p_platform text, p_account text, p_min integer)
RETURNS SETOF bot_withdrawals LANGUAGE plpgsql AS $fn$
DECLARE
  v_balance integer;
BEGIN
  SELECT balance INTO v_balance FROM bot_users WHERE tg_id = p_tg_id FOR UPDATE;
  IF v_balance IS NULL OR v_balance < p_min THEN
    RETURN;
  END IF;
  UPDATE bot_users SET balance = 0, state = NULL WHERE tg_id = p_tg_id;
  RETURN QUERY
    INSERT INTO bot_withdrawals (tg_id, platform, account, amount)
    VALUES (p_tg_id, p_platform, p_account, v_balance)
    RETURNING *;
END;
$fn$;

CREATE OR REPLACE FUNCTION bot_decide_withdrawal(p_id uuid, p_paid boolean)
RETURNS SETOF bot_withdrawals LANGUAGE plpgsql AS $fn$
DECLARE
  v_row bot_withdrawals;
BEGIN
  UPDATE bot_withdrawals
     SET status = CASE WHEN p_paid THEN 'paid' ELSE 'rejected' END, decided_at = now()
   WHERE id = p_id AND status = 'pending'
   RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF p_paid THEN
    UPDATE bot_users SET withdrawn = withdrawn + v_row.amount WHERE tg_id = v_row.tg_id;
  ELSE
    UPDATE bot_users SET balance = balance + v_row.amount WHERE tg_id = v_row.tg_id;
  END IF;
  RETURN NEXT v_row;
END;
$fn$;
