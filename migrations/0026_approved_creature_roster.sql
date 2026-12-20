-- Replace the legacy hidden egg-to-species catalog with the approved ten-creature roster.
-- Existing pets are reassigned by their original egg; points, stage, ownership and inventory are untouched.
UPDATE egg_species_secret
SET species_key = CASE egg_id
  WHEN 'egg_01' THEN 'foxling'
  WHEN 'egg_02' THEN 'owlcat'
  WHEN 'egg_03' THEN 'mossbun'
  WHEN 'egg_04' THEN 'shadowwolf'
  WHEN 'egg_05' THEN 'deerling'
  WHEN 'egg_06' THEN 'drakepup'
  WHEN 'egg_07' THEN 'raccoonix'
  WHEN 'egg_08' THEN 'axolup'
  WHEN 'egg_09' THEN 'penguinny'
  WHEN 'egg_10' THEN 'turtlizard'
  ELSE species_key
END
WHERE egg_id IN (
  'egg_01','egg_02','egg_03','egg_04','egg_05',
  'egg_06','egg_07','egg_08','egg_09','egg_10'
);

UPDATE pets
SET species_key = (
  SELECT secret.species_key
  FROM egg_species_secret AS secret
  WHERE secret.egg_id = pets.egg_id
)
WHERE EXISTS (
  SELECT 1
  FROM egg_species_secret AS secret
  WHERE secret.egg_id = pets.egg_id
);
