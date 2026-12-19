-- A pair may have only one unconfirmed egg proposal, including under concurrent requests.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pair_egg_one_pending
  ON pair_egg_selections(pair_id)
  WHERE status = 'pending';
