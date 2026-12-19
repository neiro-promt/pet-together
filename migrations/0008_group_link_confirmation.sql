-- Both pair members must explicitly confirm the same Telegram group before it is linked.
CREATE TABLE IF NOT EXISTS pair_group_link_confirmations (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  telegram_chat_id TEXT NOT NULL,
  telegram_user_id TEXT NOT NULL,
  confirmed_at INTEGER NOT NULL,
  PRIMARY KEY (pair_id, telegram_chat_id, telegram_user_id),
  FOREIGN KEY (pair_id, telegram_user_id) REFERENCES pair_members(pair_id, telegram_user_id)
);
CREATE INDEX IF NOT EXISTS idx_group_link_confirmations_pair_chat
  ON pair_group_link_confirmations(pair_id, telegram_chat_id);
