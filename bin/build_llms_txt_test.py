import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))

import build_llms_txt


class DocumentationLinksTests(unittest.TestCase):
    def test_unavailable_pages_keep_their_links_and_descriptions(self) -> None:
        def fetch(url: str) -> str:
            if url == build_llms_txt.PAGES["overview"]["url"]:
                return "<main><p>Getting started with a sample request in your own application.</p></main>"
            return ""

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "llms.txt"
            with patch.object(build_llms_txt, "fetch_web_content", fetch), redirect_stdout(StringIO()):
                self.assertTrue(build_llms_txt.generate_llms_txt(str(output)))
            content = output.read_text(encoding="utf-8")

        for page in build_llms_txt.PAGES.values():
            link = f"[{page['title']}]({page['url']}): {page['description']}"
            self.assertEqual(content.count(link), 1, link)
        self.assertIn("Getting started with a sample request in your own application.", content)
        self.assertNotIn("## API Summary", content)


if __name__ == "__main__":
    unittest.main()
