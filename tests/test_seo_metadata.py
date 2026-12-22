"""Check the narrow subpage SEO update without third-party dependencies."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
import unittest
import xml.etree.ElementTree as ET
from datetime import date

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://shinmyeongcon.co.kr/"
FILES = ["index.html", "company.html", "services.html", "products.html", "inquiry.html"] + sorted(
    path.name for path in ROOT.glob("gallery-*.html")
) + sorted(path.name for path in ROOT.glob("material-*.html"))
OG_KEYS = ("og:type", "og:title", "og:description", "og:url", "og:image", "og:site_name", "og:locale")


class Head(HTMLParser):
    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.in_head = False
        self.in_title = False
        self.titles = []
        self.metas = []
        self.links = []
        self.feed(text)

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == "head":
            self.in_head = True
        if not self.in_head:
            return
        if tag == "title":
            self.in_title = True
            self.titles.append("")
        if tag == "meta":
            self.metas.append(attrs)
        if tag == "link":
            self.links.append(attrs)

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        if tag == "head":
            self.in_head = False

    def handle_data(self, text):
        if self.in_title:
            self.titles[-1] += text

    def named(self, key):
        return [meta.get("content", "") for meta in self.metas if meta.get("name") == key]

    def property(self, key):
        return [meta.get("content", "") for meta in self.metas if meta.get("property") == key]

    def canonical(self):
        return [link.get("href", "") for link in self.links if "canonical" in link.get("rel", "").split()]


class SeoHeadChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.heads = {name: Head((ROOT / name).read_text(encoding="utf-8")) for name in FILES}

    def test_unique_title_description_canonical(self):
        for get in (lambda head: head.titles, lambda head: head.named("description"), lambda head: head.canonical()):
            values = []
            for name, head in self.heads.items():
                with self.subTest(page=name):
                    found = get(head)
                    self.assertEqual(len(found), 1)
                    self.assertTrue(found[0].strip())
                    values.extend(found)
            self.assertEqual(len(values), len(set(values)))
        for name, head in self.heads.items():
            self.assertEqual(head.canonical(), [ORIGIN if name == "index.html" else ORIGIN + name])

    def test_exactly_one_consistent_open_graph_bundle(self):
        for name, head in self.heads.items():
            with self.subTest(page=name):
                for key in OG_KEYS:
                    self.assertEqual(len(head.property(key)), 1, key)
                    self.assertTrue(head.property(key)[0])
                self.assertEqual(head.property("og:title"), head.titles)
                self.assertEqual(head.property("og:description"), head.named("description"))
                self.assertEqual(head.property("og:url"), head.canonical())
                self.assertEqual(head.property("og:type"), ["website"])
                self.assertEqual(head.property("og:locale"), ["ko_KR"])
                self.assertEqual(head.property("og:site_name"), ["주식회사 신명건설"])
                self.assertEqual(len(head.named("keywords")), 1)
                self.assertIn("신명건설", head.named("keywords")[0])
                self.assertLess(len(head.named("keywords")[0].split(",")), 8)

    def test_open_graph_images_resolve_to_published_assets(self):
        for name, head in self.heads.items():
            with self.subTest(page=name):
                image = urlsplit(head.property("og:image")[0])
                self.assertEqual(image.scheme, "https")
                self.assertEqual(image.netloc, "shinmyeongcon.co.kr")
                self.assertFalse(image.query or image.fragment)
                relative = Path(unquote(image.path.lstrip("/")))
                self.assertNotIn("..", relative.parts)
                asset = ROOT / relative
                self.assertTrue(asset.is_file(), str(asset))
                self.assertGreater(asset.stat().st_size, 0)

    def test_sitemap_contains_public_content_only(self):
        sitemap = ET.parse(ROOT / "sitemap.xml")
        namespace = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
        urls = sitemap.findall("s:url", namespace)
        locs = [entry.findtext("s:loc", namespaces=namespace) for entry in urls]
        expected = {ORIGIN} | {ORIGIN + name for name in FILES if name != "index.html"} | {ORIGIN + "inquiry.html"}
        self.assertEqual(set(locs), expected)
        self.assertEqual(len(locs), len(expected))
        for entry in urls:
            modified = entry.findtext("s:lastmod", namespaces=namespace)
            if modified is not None:
                date.fromisoformat(modified)


if __name__ == "__main__":
    unittest.main(verbosity=2)
