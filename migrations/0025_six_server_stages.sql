-- Promote the visual grown-baby substage to a first-class server stage.
-- Existing pet progress is preserved; only the derived stage key is recalculated.
UPDATE pets
SET stage_key = CASE
  WHEN total_points >= 43800 THEN 'ancient'
  WHEN total_points >= 33600 THEN 'adult'
  WHEN total_points >= 23400 THEN 'teen'
  WHEN total_points >= 13200 THEN 'young'
  WHEN total_points >= 8100 THEN 'grown_baby'
  WHEN total_points >= 3000 THEN 'baby'
  ELSE 'egg'
END;
