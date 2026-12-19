import sqlite3
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "migrations"


class MigrationChainTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = sqlite3.connect(":memory:")
        cls.db.execute("PRAGMA foreign_keys = ON")
        files = sorted(MIGRATIONS.glob("[0-9][0-9][0-9][0-9]_*.sql"))
        if len(files) != 8:
            raise AssertionError(f"Expected 8 ordered migrations, found {len(files)}")
        for migration in files:
            try:
                cls.db.executescript(migration.read_text(encoding="utf-8"))
            except sqlite3.Error as error:
                raise AssertionError(f"{migration.name} failed: {error}") from error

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
            "inventory_items", "pair_inventory", "pair_room", "quests",
            "pair_quests", "pair_invites", "member_privacy_consents",
            "pair_group_link_confirmations",
        }
        self.assertTrue(expected.issubset(names), f"Missing tables: {expected - names}")

    def test_seeded_catalog_has_ten_secret_mappings(self):
        public_count = self.db.execute(
            "SELECT COUNT(*) FROM egg_catalog_public WHERE is_available = 1"
        ).fetchone()[0]
        secret_count = self.db.execute(
            "SELECT COUNT(*) FROM egg_species_secret"
        ).fetchone()[0]
        self.assertEqual(public_count, 10)
        self.assertEqual(secret_count, 10)

    def test_activity_schema_never_stores_message_bodies(self):
        columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(activity_events)")
        }
        self.assertTrue({"telegram_message_id", "telegram_user_id", "event_day"}.issubset(columns))
        forbidden = {"message_text", "message_body", "caption", "content"}
        self.assertTrue(forbidden.isdisjoint(columns))

    def test_update_and_message_idempotency_constraints_exist(self):
        indexes = {
            row[1] for row in self.db.execute("PRAGMA index_list(activity_events)")
        }
        self.assertTrue(any("source_update_id" in name for name in indexes))
        self.assertTrue(any("telegram_chat_id" in name for name in indexes))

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


if __name__ == "__main__":
    unittest.main(verbosity=2)
