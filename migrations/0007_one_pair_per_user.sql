-- Version 1 allows each Telegram account to belong to one pair at a time.
-- There is no leave/re-pair flow yet; this constraint prevents ambiguous pair ownership.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pair_members_one_pair_per_user
  ON pair_members(telegram_user_id);
