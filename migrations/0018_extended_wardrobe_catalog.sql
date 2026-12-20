-- Expand pair-shared outfit slots while preserving already equipped items.
CREATE TABLE pair_equipped_items_next (
  pair_id TEXT NOT NULL REFERENCES pairs(id) ON DELETE CASCADE,
  slot_key TEXT NOT NULL CHECK (slot_key IN ('head','neck','body','legs','feet','back','face','ears','effect','hand')),
  item_id TEXT NOT NULL REFERENCES shop_catalog(item_id),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (pair_id, slot_key),
  UNIQUE (pair_id, item_id)
);
INSERT INTO pair_equipped_items_next (pair_id, slot_key, item_id, updated_at)
SELECT pair_id, slot_key, item_id, updated_at FROM pair_equipped_items;
DROP TABLE pair_equipped_items;
ALTER TABLE pair_equipped_items_next RENAME TO pair_equipped_items;
CREATE INDEX idx_pair_equipped_items_item ON pair_equipped_items(item_id);

INSERT OR IGNORE INTO shop_catalog (item_id,category,rarity,title,description,price_stars,plus_only) VALUES
('acc_red_tee','accessory','common','Футболка «Закат»','Красная футболка с маленькой звездой.',25,0),
('acc_blue_jeans','accessory','common','Синие джинсы','Универсальные пиксельные джинсы.',25,0),
('acc_white_sneakers','accessory','common','Белые кроссовки','Лёгкие кроссовки для прогулок.',25,0),
('acc_navy_cap','accessory','common','Тёмно-синяя кепка','Кепка с золотой эмблемой.',25,0),
('acc_round_glasses','accessory','rare','Круглые очки','Лёгкая оправа, не закрывающая глаза.',75,0),
('acc_headphones','accessory','rare','Наушники «Бит»','Мягкие наушники для музыкальных вечеринок.',75,0),
('acc_travel_pack','accessory','rare','Рюкзак путешественника','Компактный рюкзак с маленьким карманом.',75,0),
('acc_sky_wings','accessory','epic','Небесные крылья','Декоративные крылья с мягким сиянием.',150,0);
