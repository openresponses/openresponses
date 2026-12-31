import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))

from archive_openapi_release import _release_version, archive_release


class ArchiveOpenApiReleaseTests(unittest.TestCase):
    def test_release_version_requires_a_calendar_date(self) -> None:
        self.assertEqual(
            _release_version({"info": {"version": "2026-04-24"}}),
            "2026-04-24",
        )
        with self.assertRaisesRegex(RuntimeError, "YYYY-MM-DD"):
            _release_version({"info": {"version": "2026-02-30"}})

    def test_creates_an_exact_copy_of_the_canonical_document(self) -> None:
        content = '{\n  "info": {"version": "2026-04-24"},\n  "paths": {}\n}\n'
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            input_path = root / "current.json"
            input_path.write_text(content, encoding="utf-8")

            output_path, created = archive_release(input_path, root / "releases")

            self.assertTrue(created)
            self.assertEqual(output_path.read_text(encoding="utf-8"), content)

    def test_keeps_a_semantically_identical_release_byte_for_byte(self) -> None:
        canonical = {"info": {"version": "2026-04-24"}, "paths": {}}
        existing_content = '{"paths":{},"info":{"version":"2026-04-24"}}\n'
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            input_path = root / "current.json"
            input_path.write_text(json.dumps(canonical), encoding="utf-8")
            output_path = root / "releases" / "2026-04-24" / "openapi.json"
            output_path.parent.mkdir(parents=True)
            output_path.write_text(existing_content, encoding="utf-8")

            returned_path, created = archive_release(input_path, root / "releases")

            self.assertFalse(created)
            self.assertEqual(returned_path, output_path)
            self.assertEqual(output_path.read_text(encoding="utf-8"), existing_content)

    def test_rejects_a_conflicting_release_without_changing_either_file(self) -> None:
        canonical_content = '{"info":{"version":"2026-04-24"},"paths":{}}'
        release_content = '{"info":{"version":"2026-04-24"},"paths":{"/old":{}}}'
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            input_path = root / "current.json"
            input_path.write_text(canonical_content, encoding="utf-8")
            output_path = root / "releases" / "2026-04-24" / "openapi.json"
            output_path.parent.mkdir(parents=True)
            output_path.write_text(release_content, encoding="utf-8")

            with self.assertRaisesRegex(RuntimeError, "Refusing to overwrite"):
                archive_release(input_path, root / "releases")

            self.assertEqual(input_path.read_text(encoding="utf-8"), canonical_content)
            self.assertEqual(output_path.read_text(encoding="utf-8"), release_content)

    def test_respects_another_publisher_that_wins_during_creation(self) -> None:
        content = '{"info":{"version":"2026-04-24"},"paths":{}}'
        for winner in (content + "\n", content.replace("{}", '{"/other":{}}')):
            with self.subTest(winner=winner), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                source = root / "current.json"
                source.write_text(content, encoding="utf-8")
                target = root / "releases" / "2026-04-24" / "openapi.json"
                mkdir = Path.mkdir

                def publish_first(path: Path, *args, **kwargs) -> None:
                    mkdir(path, *args, **kwargs)
                    if path == target.parent and not target.exists():
                        target.write_text(winner, encoding="utf-8")

                # Publish after the existence check, just as the directory is prepared.
                with patch.object(Path, "mkdir", publish_first):
                    if json.loads(winner) == json.loads(content):
                        self.assertEqual(archive_release(source, root / "releases"), (target, False))
                    else:
                        with self.assertRaisesRegex(RuntimeError, "Refusing to overwrite"):
                            archive_release(source, root / "releases")
                self.assertEqual(target.read_text(encoding="utf-8"), winner)
                self.assertEqual(list(target.parent.iterdir()), [target])

    def test_failed_write_never_leaves_a_partial_release(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "current.json"
            source.write_text('{"info":{"version":"2026-04-24"}}', encoding="utf-8")
            write_text = Path.write_text

            def interrupted(path: Path, content: str, **kwargs) -> None:
                write_text(path, content[:5], **kwargs)
                raise OSError("interrupted write")

            with patch.object(Path, "write_text", interrupted):
                with self.assertRaisesRegex(RuntimeError, "interrupted write"):
                    archive_release(source, root / "releases")
            self.assertEqual(list((root / "releases" / "2026-04-24").iterdir()), [])
            _, created = archive_release(source, root / "releases")
            self.assertTrue(created)

    def test_rejects_a_malformed_existing_release(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            input_path = root / "current.json"
            input_path.write_text(
                '{"info":{"version":"2026-04-24"}}',
                encoding="utf-8",
            )
            output_path = root / "releases" / "2026-04-24" / "openapi.json"
            output_path.parent.mkdir(parents=True)
            output_path.write_text("not json", encoding="utf-8")

            with self.assertRaisesRegex(RuntimeError, "Cannot read existing release"):
                archive_release(input_path, root / "releases")


if __name__ == "__main__":
    unittest.main()
