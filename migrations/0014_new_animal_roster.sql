-- Reassign the ten neutral eggs to the approved new animal roster.
-- Public egg IDs, names and descriptions remain unchanged to preserve the hatch surprise.
DELETE FROM egg_species_secret;
INSERT INTO egg_species_secret (egg_id, species_key) VALUES
('egg_01','foxling'),
('egg_02','owlcat'),
('egg_03','mossbun'),
('egg_04','shadowwolf'),
('egg_05','deerling'),
('egg_06','drakepup'),
('egg_07','raccoonix'),
('egg_08','axolup'),
('egg_09','penguinny'),
('egg_10','turtlizard');
