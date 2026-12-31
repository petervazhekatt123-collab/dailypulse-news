"""Unit tests for DailyPulse news collector and extractive summarizer."""

import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import fetch_news  # noqa: E402


class TestFetchNews(unittest.TestCase):
    def test_extract_lead_sentences_english(self):
        raw = (
            "<p>ISRO successfully tested a new semiconductor-grade radiation-hardened "
            "microcontroller today. The chip was fabricated in India for orbital missions. "
            "Engineers confirmed all telemetry parameters remained nominal. "
            "This fourth sentence should not be included.</p>"
        )
        summary = fetch_news.extract_lead_sentences(raw, max_sentences=3)
        self.assertIn("ISRO successfully tested", summary)
        self.assertIn("all telemetry parameters remained nominal.", summary)
        self.assertNotIn("fourth sentence", summary)

    def test_extract_lead_sentences_malayalam(self):
        raw = (
            "<p>നിലമ്പൂർ മേഖലയിൽ ഇന്ന് രാവിലെ മുതൽ ശക്തമായ മഴ തുടരുകയാണ്. "
            "പ്രധാന റോഡുകളിൽ ഗതാഗതം ഭാഗികമായി തടസ്സപ്പെട്ടു. "
            "അധികൃതർ ജാഗ്രതാ നിർദേശം നൽകി.</p>"
        )
        summary = fetch_news.extract_lead_sentences(raw, max_sentences=2)
        self.assertIn("നിലമ്പൂർ മേഖലയിൽ", summary)
        self.assertIn("ഭാഗികമായി തടസ്സപ്പെട്ടു.", summary)
        self.assertNotIn("അധികൃതർ", summary)

    def test_clean_google_news_title(self):
        title, source = fetch_news.clean_google_news_title(
            "Kottayam records heavy rainfall - The Hindu",
            {"source": {"title": "The Hindu"}},
            "Google News (Kottayam - EN)",
        )
        self.assertEqual(title, "Kottayam records heavy rainfall")
        self.assertEqual(source, "The Hindu")

    def test_deduplicate_and_corroborate(self):
        articles = [
            {
                "id": "1",
                "title": "India approves new semiconductor fabrication plant in Gujarat",
                "summary": "Short summary.",
                "link": "https://example.com/a",
                "source": "The Hindu",
                "category": "studies_ece",
                "lang": "en",
                "trust_tier": "mainstream",
                "published_at": "2026-12-31T04:00:00+05:30",
            },
            {
                "id": "2",
                "title": "India approves new semiconductor fabrication plant",
                "summary": (
                    "The Union Cabinet approved a new semiconductor fabrication plant "
                    "with an investment of ₹15,000 crore to boost domestic chip manufacturing."
                ),
                "link": "https://example.com/b",
                "source": "PIB India",
                "category": "studies_ece",
                "lang": "en",
                "trust_tier": "official",
                "published_at": "2026-12-31T04:05:00+05:30",
            },
        ]
        result = fetch_news.deduplicate_and_corroborate(articles)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["source_count"], 2)
        self.assertEqual(result[0]["source"], "PIB India")
        self.assertEqual(len(result[0]["corroborated_by"]), 1)
        self.assertEqual(result[0]["corroborated_by"][0]["source"], "The Hindu")

    @patch("fetch_news.requests.Session.get")
    def test_fetch_feed_graceful_failure(self, mock_get):
        mock_get.side_effect = RuntimeError("Network down")
        session = fetch_news.requests.Session()
        articles = fetch_news.fetch_feed_articles(
            {
                "name": "Broken Feed",
                "url": "https://example.com/rss",
                "lang": "en",
                "trust_tier": "mainstream",
            },
            category_id="world",
            session=session,
            enrich_from_page=False,
        )
        self.assertEqual(articles, [])


if __name__ == "__main__":
    unittest.main()
