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

    def test_deduplicate_reworded_malayalam_and_cross_category(self):
        articles = [
            {
                "id": "m1",
                "title": "പുതുവര്‍ഷത്തിലും ഇന്ധന സര്‍ചാര്‍ജ് നിരക്കുകള്‍ പ്രഖ്യാപിച്ച് കെഎസ്ഇബി",
                "summary": "ജനുവരിയിലെ വൈദ്യുതി ബില്ലിൽ ഇന്ധന സർചാർജ് തുടരും.",
                "link": "https://example.com/m1",
                "source": "Samakalika Malayalam",
                "category": "studies_eee",
                "lang": "ml",
                "trust_tier": "mainstream",
                "published_at": "2027-01-01T06:00:00+05:30",
            },
            {
                "id": "m2",
                "title": "ജനുവരിയിലെ വൈദ്യുതി ബില്ലിൽ എത്ര അധികം നൽകണം? സർചാർജ് നിരക്കുകൾ പ്രഖ്യാപിച്ചു | Madhyamam",
                "summary": "പുതുവർഷത്തിലും വൈദ്യുതി ബിൽ ഇന്ധന സർചാർജ് നിരക്കുകൾ കെഎസ്ഇബി പ്രഖ്യാപിച്ചു.",
                "link": "https://example.com/m2",
                "source": "Madhyamam",
                "category": "kerala",
                "lang": "ml",
                "trust_tier": "mainstream",
                "published_at": "2027-01-01T06:10:00+05:30",
            },
        ]
        result = fetch_news.deduplicate_and_corroborate(
            articles, preserve_primary_category=True
        )
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["source_count"], 2)
        self.assertEqual(result[0]["category"], "studies_eee")

    def test_distinct_english_exam_notices_not_merged(self):
        articles = [
            {
                "id": "e1",
                "title": "BHEL Exam Date 2026 Out (Tentative) for 415 ET & Supervisor Posts",
                "summary": "BHEL announced tentative dates.",
                "link": "https://example.com/bhel",
                "source": "Testbook",
                "category": "jobs_ca",
                "lang": "en",
                "trust_tier": "mainstream",
                "published_at": "2027-01-01T06:00:00+05:30",
            },
            {
                "id": "e2",
                "title": "ISRO URSC Technician B Exam Date 2026 Out for 61 Posts",
                "summary": "ISRO URSC released exam schedule.",
                "link": "https://example.com/isro",
                "source": "Testbook",
                "category": "jobs_ca",
                "lang": "en",
                "trust_tier": "mainstream",
                "published_at": "2027-01-01T06:05:00+05:30",
            },
        ]
        result = fetch_news.deduplicate_and_corroborate(articles)
        self.assertEqual(len(result), 2)

    def test_deduplicate_reworded_english_factchecks(self):
        articles = [
            {
                "id": "f1",
                "title": "Fact Check: No, PM Modi has not announced Rs 2,500 as New Year cash gift; PIB warns of WhatsApp fraud",
                "summary": "PIB Fact Check warned about WhatsApp fraud.",
                "link": "https://example.com/f1",
                "source": "Organiser",
                "category": "factcheck",
                "lang": "en",
                "trust_tier": "factcheck",
                "published_at": "2027-01-01T05:00:00+05:30",
            },
            {
                "id": "f2",
                "title": "Did PM Modi announce ₹2,500 New Year cash gift for every Indian citizen? Here's the fact check",
                "summary": "Livemint fact check on the ₹2,500 New Year cash gift claim.",
                "link": "https://example.com/f2",
                "source": "Livemint",
                "category": "factcheck",
                "lang": "en",
                "trust_tier": "factcheck",
                "published_at": "2027-01-01T05:10:00+05:30",
            },
            {
                "id": "f3",
                "title": "Don't click, that Rs 2,500 New Year gift message on WhatsApp is a cyber fraud trap: Govt",
                "summary": "Cyber fraud warning over Rs 2,500 New Year gift message.",
                "link": "https://example.com/f3",
                "source": "India Today",
                "category": "factcheck",
                "lang": "en",
                "trust_tier": "factcheck",
                "published_at": "2027-01-01T05:20:00+05:30",
            },
            {
                "id": "f4",
                "title": "WhatsApp Message Promises Rs 2,500 For New Year! Here's What PIB Said",
                "summary": "WhatsApp message promises Rs 2,500 for New Year.",
                "link": "https://example.com/f4",
                "source": "News",
                "category": "factcheck",
                "lang": "en",
                "trust_tier": "factcheck",
                "published_at": "2027-01-01T05:30:00+05:30",
            },
            {
                "id": "d1",
                "title": "Video Of Attack On Dhruv Rathee Over Remarks On Neem Karoli Baba Is AI Manipulated | BOOM",
                "summary": "BOOM fact check found the Dhruv Rathee attack video is AI manipulated.",
                "link": "https://example.com/d1",
                "source": "BOOM Fact Check",
                "category": "factcheck",
                "lang": "en",
                "trust_tier": "factcheck",
                "published_at": "2027-01-01T05:40:00+05:30",
            },
            {
                "id": "d2",
                "title": "Viral video of Dhruv Rathee being attacked is morphed using AI",
                "summary": "A purported video of Dhruv Rathee being assaulted is morphed using AI.",
                "link": "https://example.com/d2",
                "source": "Alt News",
                "category": "factcheck",
                "lang": "en",
                "trust_tier": "factcheck",
                "published_at": "2027-01-01T05:50:00+05:30",
            },
        ]
        result = fetch_news.deduplicate_and_corroborate(articles)
        self.assertEqual(len(result), 2)
        counts = sorted(r["source_count"] for r in result)
        self.assertEqual(counts, [2, 4])

    def test_rejects_redundant_title_summary_and_paywall_boilerplate(self):
        self.assertTrue(
            fetch_news.is_summary_redundant(
                "Voluntary Carbon Markets GK Today",
                "Voluntary Carbon Markets",
                "GK Today",
            )
        )
        self.assertTrue(
            fetch_news.is_boilerplate_text(
                "Account subscription benefits alongside Premium Stories, Editorials, Opinions and more."
            )
        )
        self.assertFalse(
            fetch_news.is_summary_redundant(
                "The Union Cabinet approved ₹15,000 crore for semiconductor plants.",
                "India approves new semiconductor fabrication plant",
                "PIB",
            )
        )

    def test_clean_html_strips_double_escaped_tags(self):
        raw = "&lt;p&gt;കേരള വാർത്ത.&lt;/p&gt;"
        cleaned = fetch_news.clean_html_text(raw)
        self.assertEqual(cleaned, "കേരള വാർത്ത.")
        self.assertNotIn("<p>", cleaned)

    def test_hyphenated_words_preserved_in_similarity(self):
        feats = fetch_news.extract_title_features(
            "How SIM-binding will change the way India messages", "en"
        )
        self.assertIn("bindi", feats["stems"])
        self.assertIn("messa", feats["stems"])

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
