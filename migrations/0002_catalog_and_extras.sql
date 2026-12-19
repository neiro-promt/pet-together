-- Public egg catalog seed and optional-content foundations.
INSERT OR IGNORE INTO egg_catalog_public (egg_id, display_name, description, visual_asset_key, sort_order) VALUES
('egg_01','Лунный отблеск','Гладкая жемчужная поверхность с мягким серебристым свечением.','egg_01',1),
('egg_02','Приливная капля','Полупрозрачная оболочка с переливами, словно вода в лунном свете.','egg_02',2),
('egg_03','Мшистый секрет','Тёплая природная фактура, тонкие прожилки и крошечные листья.','egg_03',3),
('egg_04','Искра вулкана','Тёмная каменная скорлупа с яркими светящимися трещинками.','egg_04',4),
('egg_05','Лепестковая тайна','Нежные слои, узоры бутонов и пыльца, мерцающая на свету.','egg_05',5),
('egg_06','Громовая сфера','Глубокая синяя оболочка с тонкими линиями электрического света.','egg_06',6),
('egg_07','Песочная жемчужина','Матовая золотистая поверхность с древними геометрическими узорами.','egg_07',7),
('egg_08','Иней рассвета','Холодное сияние, кристаллические грани и морозный орнамент.','egg_08',8),
('egg_09','Шестерёнка времени','Металлическая оболочка с аккуратными механическими деталями.','egg_09',9),
('egg_10','Сумеречный опал','Тёмный переливчатый камень с фиолетовыми и бирюзовыми бликами.','egg_10',10);

INSERT OR IGNORE INTO egg_species_secret (egg_id, species_key) VALUES
('egg_01','moon_cat'),('egg_02','dawn_axolotl'),('egg_03','forest_bear'),
('egg_04','fire_dragon'),('egg_05','garden_fairy'),('egg_06','storm_wolf'),
('egg_07','desert_fennec'),('egg_08','polar_owl'),('egg_09','mechanical_golem'),
('egg_10','shadow_kitsune');

CREATE TABLE IF NOT EXISTS shop_catalog (
  item_id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('accessory','room','effect','skin','seasonal')),
  rarity TEXT NOT NULL CHECK (rarity IN ('common','rare','epic','legendary')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  price_stars INTEGER NOT NULL CHECK (price_stars >= 0),
  plus_only INTEGER NOT NULL DEFAULT 0 CHECK (plus_only IN (0,1)),
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0,1))
);

CREATE TABLE IF NOT EXISTS pair_inventory (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES shop_catalog(item_id),
  acquired_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('purchase','quest','monthly_gift','event','grant')),
  PRIMARY KEY (pair_id, item_id)
);

CREATE TABLE IF NOT EXISTS room_layout (
  pair_id TEXT PRIMARY KEY REFERENCES pairs(id) ON DELETE CASCADE,
  room_theme TEXT NOT NULL DEFAULT 'starter_room',
  placed_items_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quests (
  quest_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  reward_item_id TEXT REFERENCES shop_catalog(item_id),
  reward_points INTEGER NOT NULL DEFAULT 0 CHECK (reward_points >= 0),
  plus_only INTEGER NOT NULL DEFAULT 0 CHECK (plus_only IN (0,1)),
  is_available INTEGER NOT NULL DEFAULT 1 CHECK (is_available IN (0,1))
);

CREATE TABLE IF NOT EXISTS pair_quest_progress (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  quest_id TEXT NOT NULL REFERENCES quests(quest_id),
  progress INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER,
  claimed_at INTEGER,
  PRIMARY KEY (pair_id, quest_id)
);

CREATE TABLE IF NOT EXISTS plus_monthly_gifts (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  gift_month TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES shop_catalog(item_id),
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (pair_id, gift_month)
);

INSERT OR IGNORE INTO shop_catalog (item_id,category,rarity,title,description,price_stars,plus_only) VALUES
('acc_star_crown','accessory','rare','Корона звёздной пыли','Небольшая корона с мерцающими пиксельными звёздами.',75,0),
('acc_scarf_sky','accessory','common','Небесный шарф','Мягкий шарф с вышитым созвездием.',25,0),
('room_cloud_nook','room','rare','Облачный уголок','Небесная тема комнаты с мягким светом.',75,0),
('fx_fireflies','effect','epic','Рой светлячков','Анимированные огоньки вокруг питомца.',150,0),
('skin_prismatic','skin','legendary','Призматический облик','Особая переливающаяся косметическая палитра.',250,1),
('plus_monthly_frame','seasonal','epic','Рамка созвездий','Эксклюзивная рамка профиля для участников Plus.',0,1);

INSERT OR IGNORE INTO quests (quest_id,title,description,reward_item_id,reward_points,plus_only) VALUES
('welcome_together','Первый общий день','Проведите первый день заботы вместе.',NULL,20,0),
('daily_hello','Сто сообщений вместе','Наберите 100 засчитанных сообщений вместе.',NULL,10,0),
('plus_creator','Мастерская Plus','Откройте дополнительные задания подписки Plus.', 'plus_monthly_frame',0,1);
