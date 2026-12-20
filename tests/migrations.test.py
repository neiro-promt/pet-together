import sqlite3
import unittest
import re
import xml.etree.ElementTree as ET
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"


class MigrationChainTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = sqlite3.connect(":memory:")
        cls.db.execute("PRAGMA foreign_keys = ON")
        files = sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql"))
        if len(files) != 34:
            raise AssertionError(f"Expected 34 ordered migrations, found {len(files)}")
        for migration in files:
            try:
                cls.db.executescript(migration.read_text(encoding="utf-8"))
            except sqlite3.Error as error:
                raise AssertionError(f"{migration.name} failed: {error}") from error

    def test_room_host_moderation_columns_and_mute_expiry(self):
        room_columns = {row[1] for row in self.db.execute("PRAGMA table_info(social_rooms)")}
        self.assertIn("is_locked", room_columns)
        mute_columns = {row[1] for row in self.db.execute("PRAGMA table_info(social_room_mutes)")}
        self.assertTrue({"room_id", "muted_pet_id", "moderator_pet_id", "created_at", "expires_at"}.issubset(mute_columns))
        indexes = {row[1] for row in self.db.execute("PRAGMA index_list(social_room_mutes)")}
        self.assertIn("idx_social_room_mutes_expiry", indexes)

    def test_api_rate_limit_bucket_upsert_is_atomic_and_expires(self):
        now = 120000
        self.db.execute(
            "INSERT INTO api_rate_limits (scope_key, window_start, request_count, expires_at) "
            "VALUES (?, ?, 1, ?) ON CONFLICT(scope_key) DO UPDATE SET "
            "request_count = CASE WHEN api_rate_limits.window_start = excluded.window_start "
            "THEN api_rate_limits.request_count + 1 ELSE 1 END, "
            "window_start = excluded.window_start, expires_at = excluded.expires_at "
            "RETURNING request_count",
            ("write:tester", now, now + 120000),
        )
        same_window = self.db.execute(
            "INSERT INTO api_rate_limits (scope_key, window_start, request_count, expires_at) "
            "VALUES (?, ?, 1, ?) ON CONFLICT(scope_key) DO UPDATE SET "
            "request_count = CASE WHEN api_rate_limits.window_start = excluded.window_start "
            "THEN api_rate_limits.request_count + 1 ELSE 1 END, "
            "window_start = excluded.window_start, expires_at = excluded.expires_at "
            "RETURNING request_count",
            ("write:tester", now, now + 120000),
        ).fetchone()[0]
        next_window = self.db.execute(
            "INSERT INTO api_rate_limits (scope_key, window_start, request_count, expires_at) "
            "VALUES (?, ?, 1, ?) ON CONFLICT(scope_key) DO UPDATE SET "
            "request_count = CASE WHEN api_rate_limits.window_start = excluded.window_start "
            "THEN api_rate_limits.request_count + 1 ELSE 1 END, "
            "window_start = excluded.window_start, expires_at = excluded.expires_at "
            "RETURNING request_count",
            ("write:tester", now + 60000, now + 180000),
        ).fetchone()[0]
        self.assertEqual(same_window, 2)
        self.assertEqual(next_window, 1)

    def test_social_invitation_expiry_columns_and_indexes_exist(self):
        for table in ("social_friend_requests", "social_party_invitations"):
            columns = {row[1] for row in self.db.execute(f"PRAGMA table_info({table})")}
            self.assertIn("expires_at", columns)
        indexes = {row[1] for row in self.db.execute("PRAGMA index_list(social_friend_requests)")}
        self.assertIn("idx_social_friend_request_expiry", indexes)
        party_indexes = {row[1] for row in self.db.execute("PRAGMA index_list(social_party_invitations)")}
        self.assertIn("idx_social_party_invitation_expiry", party_indexes)

    def test_all_expected_tables_exist(self):
        names = {
            row[0] for row in self.db.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
        expected = {
            "pairs", "pair_members", "egg_catalog_public", "egg_species_secret",
            "pair_egg_selections", "pets", "activity_events", "daily_progress",
            "pair_subscriptions", "payment_transactions", "telegram_update_receipts",
            "shop_catalog", "pair_inventory", "room_layout", "quests",
            "pair_quest_progress", "plus_monthly_gifts", "pair_invites", "member_privacy_consents",
            "achievements", "pair_achievements", "gift_transfers", "seasonal_collections",
            "seasonal_collection_items", "pair_collection_progress",
            "pair_group_link_confirmations", "pair_equipped_items", "social_room_session_tickets",
            "social_pet_blocks", "social_pet_mutes", "social_content_reports", "social_party_invitations", "social_pet_gift_transfers", "api_rate_limits", "social_moderation_audit",
        }
        self.assertTrue(expected.issubset(names), f"Missing tables: {expected - names}")


    def test_wardrobe_supports_mix_and_match_slots_and_seeded_items(self):
        check_sql = next(row[0] for row in self.db.execute(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='pair_equipped_items'"
        ))
        for slot in ("legs", "feet", "ears", "hand"):
            self.assertIn(slot, check_sql)
        expected = {
            "acc_red_tee", "acc_blue_jeans", "acc_white_sneakers", "acc_navy_cap",
            "acc_round_glasses", "acc_headphones", "acc_travel_pack", "acc_sky_wings",
        }
        seeded = {row[0] for row in self.db.execute(
            "SELECT item_id FROM shop_catalog WHERE item_id IN (?,?,?,?,?,?,?,?)",
            tuple(expected),
        )}
        self.assertEqual(seeded, expected)

    def test_message_quest_is_a_cumulative_pair_goal(self):
        quest = self.db.execute(
            "SELECT title, description, reward_points FROM quests WHERE quest_id = 'daily_hello'"
        ).fetchone()
        self.assertEqual(quest, ("Сто сообщений вместе", "Наберите 100 засчитанных сообщений вместе.", 10))

    def test_seeded_catalog_has_ten_secret_mappings(self):
        public_count = self.db.execute(
            "SELECT COUNT(*) FROM egg_catalog_public WHERE is_available = 1"
        ).fetchone()[0]
        secret_count = self.db.execute(
            "SELECT COUNT(*) FROM egg_species_secret"
        ).fetchone()[0]
        self.assertEqual(public_count, 10)
        self.assertEqual(secret_count, 10)



    def test_social_schema_supports_friendship_rooms_parties_clubs_and_federation(self):
        tables = {row[0] for row in self.db.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).fetchall()}
        self.assertTrue({
            "social_pet_profiles", "social_friend_requests", "social_friendships",
            "social_rooms", "social_room_members", "social_room_events",
            "social_parties", "social_clubs", "social_club_members",
            "federation_apps", "federation_authorization_codes",
            "federation_access_tokens",
        }.issubset(tables))
        checks = self.db.execute("PRAGMA foreign_key_check").fetchall()
        self.assertEqual(checks, [])

    def test_new_roster_is_seeded_in_the_approved_egg_order(self):
        rows = self.db.execute(
            "SELECT egg_id, species_key FROM egg_species_secret ORDER BY egg_id"
        ).fetchall()
        self.assertEqual(rows, [
            ("egg_01", "foxling"), ("egg_02", "owlcat"),
            ("egg_03", "mossbun"), ("egg_04", "shadowwolf"),
            ("egg_05", "deerling"), ("egg_06", "drakepup"),
            ("egg_07", "raccoonix"), ("egg_08", "axolup"),
            ("egg_09", "penguinny"), ("egg_10", "turtlizard"),
        ])

    def test_activity_schema_never_stores_message_bodies(self):
        columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(activity_events)")
        }
        self.assertTrue({"telegram_message_id", "telegram_user_id", "event_day"}.issubset(columns))
        forbidden = {"message_text", "message_body", "caption", "content"}
        self.assertTrue(forbidden.isdisjoint(columns))

    def test_update_and_message_idempotency_constraints_exist(self):
        indexes = self.db.execute("PRAGMA index_list(activity_events)").fetchall()
        index_columns = {
            tuple(row[2] for row in self.db.execute(f"PRAGMA index_info('{index[1]}')"))
            for index in indexes
        }
        index_names = {index[1] for index in indexes}
        self.assertIn(("telegram_chat_id", "telegram_message_id"), index_columns)
        self.assertIn("idx_activity_source_update", index_names)

    def test_one_account_cannot_join_two_pairs(self):
        indexes = self.db.execute("PRAGMA index_list(pair_members)").fetchall()
        unique_user_index = False
        for index in indexes:
            if index[2]:
                cols = [
                    row[2] for row in self.db.execute(
                        f"PRAGMA index_info('{index[1]}')"
                    )
                ]
                if cols == ["telegram_user_id"]:
                    unique_user_index = True
        self.assertTrue(unique_user_index)

    def test_pair_has_at_most_one_pending_egg_selection(self):
        indexes = self.db.execute("PRAGMA index_list(pair_egg_selections)").fetchall()
        pending_index = next(
            (index for index in indexes if index[1] == "idx_pair_egg_one_pending"),
            None,
        )
        self.assertIsNotNone(pending_index)
        self.assertEqual(pending_index[2], 1)
        self.assertEqual(pending_index[4], 1)

    def test_pair_has_at_most_one_pet(self):
        indexes = self.db.execute("PRAGMA index_list(pets)").fetchall()
        unique_pair = False
        for index in indexes:
            if index[2]:
                cols = [
                    row[2] for row in self.db.execute(
                        f"PRAGMA index_info('{index[1]}')"
                    )
                ]
                if cols == ["pair_id"]:
                    unique_pair = True
        self.assertTrue(unique_pair)


    def test_recurring_star_payments_allow_reused_invoice_payloads(self):
        columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(payment_transactions)")
        }
        self.assertTrue({
            "payer_telegram_user_id", "is_recurring", "subscription_expires_at"
        }.issubset(columns))
        indexes = self.db.execute("PRAGMA index_list(payment_transactions)").fetchall()
        unique_columns = []
        for index in indexes:
            if index[2]:
                unique_columns.append(tuple(
                    row[2] for row in self.db.execute(
                        f"PRAGMA index_info('{index[1]}')"
                    )
                ))
        self.assertIn(("telegram_payment_charge_id",), unique_columns)
        self.assertNotIn(("invoice_payload_hash",), unique_columns)

    def test_pair_subscription_tracks_the_payer_and_renewal_preference(self):
        columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(pair_subscriptions)")
        }
        self.assertTrue({
            "payer_telegram_user_id", "auto_renew_enabled", "subscription_charge_id"
        }.issubset(columns))


    def test_plus_invoice_intents_are_bound_to_pair_and_payer(self):
        columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(plus_invoice_intents)")
        }
        self.assertTrue({
            "pair_id", "payer_telegram_user_id", "invoice_payload_hash",
            "amount_stars", "currency", "status", "revoked_at", "precheckout_approved_at"
        }.issubset(columns))
        indexes = self.db.execute("PRAGMA index_list(plus_invoice_intents)").fetchall()
        unique_columns = []
        for index in indexes:
            if index[2]:
                unique_columns.append(tuple(
                    row[2] for row in self.db.execute(
                        f"PRAGMA index_info('{index[1]}')"
                    )
                ))
        self.assertIn(("invoice_payload_hash",), unique_columns)


    def test_only_one_open_plus_invoice_intent_per_pair(self):
        indexes = self.db.execute("PRAGMA index_list(plus_invoice_intents)").fetchall()
        index = next(
            (item for item in indexes if item[1] == "idx_plus_invoice_one_open_per_pair"),
            None,
        )
        self.assertIsNotNone(index)
        self.assertEqual(index[2], 1)
        self.assertEqual(index[4], 1)
        columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(plus_invoice_intents)")
        }
        self.assertIn("expires_at", columns)
        index_sql = self.db.execute(
            "SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_plus_invoice_one_open_per_pair'"
        ).fetchone()[0]
        self.assertIn("precheckout_approved_at IS NOT NULL", index_sql)

    def test_creature_sprite_atlases_are_valid_xml_and_complete(self):
        expected_species = [
            "foxling", "owlcat", "mossbun", "shadowwolf", "deerling",
            "drakepup", "raccoonix", "axolup", "penguinny", "turtlizard",
        ]
        expected_stages = [
            "baby", "grown_baby", "young", "teen", "adult", "ancient",
        ]
        namespace = "{http://www.w3.org/2000/svg}"
        atlas_path = ROOT / "assets" / "creatures" / "evolution-sprites.svg"
        roster_path = ROOT / "assets" / "creatures" / "creature-roster.svg"
        atlas = ET.parse(atlas_path).getroot()
        roster = ET.parse(roster_path).getroot()

        self.assertEqual(atlas.attrib.get("viewBox"), "0 0 320 192")
        self.assertEqual(roster.attrib.get("viewBox"), "0 0 320 32")
        cells = atlas.findall(f"{namespace}g")
        roster_cells = roster.findall(f"{namespace}g")
        path_data = [node.attrib["d"] for node in atlas.iter(f"{namespace}path") if "d" in node.attrib]
        self.assertFalse(
            any(re.search(r"(?:^|[\s,])-", path) for path in path_data),
            "sprite path coordinates must not extend beyond the top-left atlas bounds",
        )
        self.assertEqual(len(cells), 60)
        self.assertEqual(len(roster_cells), 10)

        expected_pairs = [
            (species, stage)
            for stage in expected_stages
            for species in expected_species
        ]
        actual_pairs = [
            (cell.attrib.get("data-species"), cell.attrib.get("data-stage"))
            for cell in cells
        ]
        self.assertEqual(actual_pairs, expected_pairs)

        features = {cell.attrib.get("data-feature") for cell in cells}
        self.assertEqual(len(features), 10)
        for species in expected_species:
            species_cells = [cell for cell in cells if cell.attrib.get("data-species") == species]
            self.assertEqual(len(species_cells), 6)
            self.assertEqual(
                {cell.attrib.get("data-stage") for cell in species_cells},
                set(expected_stages),
            )

        def geometry_signature(cell):
            inner = ET.tostring(cell[0], encoding="unicode")
            return re.sub(r'\s(?:fill|stroke|stroke-width)="[^"]+"', "", inner)

        adult_cells = [cell for cell in cells if cell.attrib.get("data-stage") == "adult"]
        self.assertEqual(
            len({geometry_signature(cell) for cell in adult_cells}),
            10,
            "each animal must have a distinct silhouette, not only a different palette",
        )
        self.assertEqual(
            [cell.attrib.get("data-species") for cell in roster_cells],
            expected_species,
        )

    def test_cosmetic_gifts_are_explicitly_giftable_and_idempotent(self):
        columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(shop_catalog)")
        }
        self.assertIn("giftable", columns)
        giftable = self.db.execute(
            "SELECT COUNT(*) FROM shop_catalog WHERE category IN ('accessory','effect','skin','seasonal') AND giftable = 1"
        ).fetchone()[0]
        self.assertGreaterEqual(giftable, 1)
        indexes = self.db.execute("PRAGMA index_list(social_pet_gift_transfers)").fetchall()
        unique_columns = [
            tuple(row[2] for row in self.db.execute(f"PRAGMA index_info('{index[1]}')"))
            for index in indexes if index[2]
        ]
        self.assertIn(("sender_pair_id", "idempotency_key"), unique_columns)

    def test_egg_species_secret_uses_the_approved_ten_creature_roster(self):
        expected = {
            "egg_01": "foxling",
            "egg_02": "owlcat",
            "egg_03": "mossbun",
            "egg_04": "shadowwolf",
            "egg_05": "deerling",
            "egg_06": "drakepup",
            "egg_07": "raccoonix",
            "egg_08": "axolup",
            "egg_09": "penguinny",
            "egg_10": "turtlizard",
        }
        actual = dict(self.db.execute(
            "SELECT egg_id, species_key FROM egg_species_secret"
        ).fetchall())
        self.assertEqual(actual, expected)

    def test_roster_refresh_updates_existing_pets_without_losing_progress(self):
        db = sqlite3.connect(":memory:")
        db.execute("PRAGMA foreign_keys = ON")
        files = sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql"))
        for migration in files[:25]:
            db.executescript(migration.read_text(encoding="utf-8"))
        db.execute(
            "INSERT INTO pairs (id, created_at, updated_at) VALUES (?, ?, ?)",
            ("pair-roster-upgrade", 1, 1),
        )
        db.execute(
            """INSERT INTO pets
               (id, pair_id, egg_id, species_key, total_points, stage_key,
                hatched_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            ("pet-roster-upgrade", "pair-roster-upgrade", "egg_04",
             "storm_wolf", 23456, "teen", 123, 10, 20),
        )
        db.executescript(
            (MIGRATIONS / "0026_approved_creature_roster.sql").read_text(encoding="utf-8")
        )
        pet = db.execute(
            """SELECT species_key, total_points, stage_key, hatched_at,
                      created_at, updated_at
               FROM pets WHERE id = ?""",
            ("pet-roster-upgrade",),
        ).fetchone()
        self.assertEqual(
            pet,
            ("shadowwolf", 23456, "teen", 123, 10, 20),
            "roster refresh may change species mapping, but must preserve pet progress and timestamps",
        )

    def test_foreign_keys_are_consistent(self):
        for table in (
            "pair_members", "pair_egg_selections", "pets", "activity_events",
            "pair_invites", "member_privacy_consents",
            "pair_group_link_confirmations",
        ):
            violations = self.db.execute(
                f"PRAGMA foreign_key_check('{table}')"
            ).fetchall()
            self.assertEqual(violations, [], f"Foreign key violations in {table}")


    def test_owner_and_gift_premium_schema_and_single_use_claims(self):
        tables = {row[0] for row in self.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertTrue({"project_owners","premium_user_grants","premium_invites","premium_invite_claims","premium_audit_log"}.issubset(tables))
        self.db.execute("INSERT INTO premium_invites (id,code_hash,code_label,category,duration_key,max_uses,expires_at,created_by,created_at) VALUES ('invite-test','hash-test','hash-tes','testers','7d',1,2000,'owner',1000)")
        self.db.execute("INSERT INTO premium_invite_claims (id,invite_id,telegram_user_id,claimed_at) VALUES ('claim-test','invite-test','123456',1100)")
        used = self.db.execute("SELECT used_count FROM premium_invites WHERE id='invite-test'").fetchone()[0]
        self.assertEqual(used, 1)
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO premium_invite_claims (id,invite_id,telegram_user_id,claimed_at) VALUES ('claim-replay','invite-test','123456',1200)")
        self.assertEqual(self.db.execute("SELECT used_count FROM premium_invites WHERE id='invite-test'").fetchone()[0], 1)

if __name__ == "__main__":
    unittest.main(verbosity=2)
