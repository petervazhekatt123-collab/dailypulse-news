"""DailyPulse news collector and extractive lead-sentence summarizer."""

from __future__ import annotations

import hashlib
import html
import json
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import feedparser
import requests
from bs4 import BeautifulSoup

IST = timezone(timedelta(hours=5, minutes=30))
ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG_PATH = ROOT_DIR / "config" / "sources.json"
DEFAULT_OUTPUT_PATH = ROOT_DIR / "docs" / "data" / "news.json"

USER_AGENT = (
    "Mozilla/5.0 (compatible; DailyPulseBot/1.0; +https://github.com/dailypulse)"
)
REQUEST_TIMEOUT = 10
MIN_SNIPPET_LENGTH = 100
MAX_SUMMARY_CHARS = 420
SIMILARITY_THRESHOLD = 0.45

STOPWORDS = {
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for",
    "of", "with", "by", "from", "as", "is", "are", "was", "were", "be",
    "been", "has", "have", "had", "that", "this", "it", "its", "will",
    "over", "after", "amid", "into", "new", "says", "said", "news",
}


def clean_html_text(raw_html: str) -> str:
    """Strip HTML tags, unescape entities, and normalize whitespace."""
    if not raw_html:
        return ""
    soup = BeautifulSoup(raw_html, "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    text = soup.get_text(" ", strip=True)
    text = html.unescape(text)
    text = re.sub(r"\s+", " ", text).strip()
    # Remove common trailing boilerplate
    text = re.sub(
        r"\s*(Read more|Continue reading|Click here|View full coverage)\s*\.{0,3}$",
        "",
        text,
        flags=re.IGNORECASE,
    )
    return text.strip()


def extract_lead_sentences(text: str, max_sentences: int = 3) -> str:
    """Return the first `max_sentences` complete sentences from cleaned text."""
    cleaned = clean_html_text(text)
    if not cleaned:
        return ""

    # Split on sentence-ending punctuation followed by whitespace.
    parts = re.split(r"(?<=[.!?।])\s+", cleaned)
    selected: list[str] = []
    total_len = 0

    for part in parts:
        sentence = part.strip()
        if not sentence:
            continue
        selected.append(sentence)
        total_len += len(sentence)
        if len(selected) >= max_sentences or total_len >= MAX_SUMMARY_CHARS:
            break

    summary = " ".join(selected).strip()
    if len(summary) > MAX_SUMMARY_CHARS:
        summary = summary[: MAX_SUMMARY_CHARS - 1].rsplit(" ", 1)[0].rstrip(",;:") + "…"
    return summary


def fetch_article_lead(url: str, session: requests.Session) -> str:
    """Fetch an article page and extract the first few meaningful <p> tags."""
    if not url or "news.google.com/rss/articles" in url:
        return ""
    try:
        resp = session.get(url, timeout=REQUEST_TIMEOUT, allow_redirects=True)
        resp.raise_for_status()
        if "text/html" not in resp.headers.get("Content-Type", ""):
            return ""
        soup = BeautifulSoup(resp.text, "html.parser")
        paragraphs: list[str] = []
        for p in soup.find_all("p"):
            text = clean_html_text(str(p))
            if len(text) >= 45 and not text.lower().startswith(
                ("subscribe", "sign up", "copyright", "all rights reserved", "advertisement")
            ):
                paragraphs.append(text)
            if sum(len(x) for x in paragraphs) >= MAX_SUMMARY_CHARS:
                break
        return extract_lead_sentences(" ".join(paragraphs), max_sentences=3)
    except Exception:
        return ""


def normalize_title_tokens(title: str) -> set[str]:
    """Tokenize a title into normalized keywords for similarity matching."""
    cleaned = re.sub(r"[^\w\s]", " ", title.lower(), flags=re.UNICODE)
    return {
        tok for tok in cleaned.split() if len(tok) > 2 and tok not in STOPWORDS
    }


def jaccard_similarity(a: set[str], b: set[str]) -> float:
    """Compute Jaccard similarity between two token sets."""
    if not a or not b:
        return 0.0
    union = a | b
    return len(a & b) / len(union) if union else 0.0


def parse_published_iso(entry: Any) -> str:
    """Convert a feedparser entry timestamp into an IST ISO-8601 string."""
    parsed = entry.get("published_parsed") or entry.get("updated_parsed")
    if parsed:
        dt = datetime.fromtimestamp(time.mktime(parsed), tz=timezone.utc).astimezone(IST)
        return dt.isoformat()
    return datetime.now(IST).isoformat()


def clean_google_news_title(title: str, entry: Any, default_source: str) -> tuple[str, str]:
    """Strip trailing ' - Publisher' from Google News titles and return (title, source)."""
    source_name = default_source
    source_obj = entry.get("source")
    if isinstance(source_obj, dict) and source_obj.get("title"):
        source_name = source_obj["title"].strip()

    if " - " in title and default_source.startswith("Google News"):
        head, tail = title.rsplit(" - ", 1)
        if len(tail) < 45:
            return head.strip(), tail.strip()
    return title.strip(), source_name


def make_article_id(url: str, title: str) -> str:
    """Generate a stable short ID for an article."""
    digest = hashlib.sha1(f"{url}|{title}".encode("utf-8")).hexdigest()
    return digest[:12]


def deduplicate_and_corroborate(articles: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Cluster similar stories in a category and attach corroborating sources."""
    clusters: list[dict[str, Any]] = []

    for article in articles:
        tokens = normalize_title_tokens(article["title"])
        matched_cluster = None
        for cluster in clusters:
            if article["link"] == cluster["primary"]["link"]:
                matched_cluster = cluster
                break
            if jaccard_similarity(tokens, cluster["tokens"]) >= SIMILARITY_THRESHOLD:
                matched_cluster = cluster
                break

        if matched_cluster is None:
            clusters.append(
                {
                    "primary": article,
                    "tokens": tokens,
                    "corroborated_by": [],
                }
            )
        else:
            primary = matched_cluster["primary"]
            # Prefer the entry with a longer, richer summary as primary
            if len(article["summary"]) > len(primary["summary"]) + 40:
                old_ref = {
                    "source": primary["source"],
                    "title": primary["title"],
                    "link": primary["link"],
                    "lang": primary["lang"],
                }
                matched_cluster["primary"] = article
                matched_cluster["corroborated_by"].append(old_ref)
            else:
                if article["link"] != primary["link"]:
                    matched_cluster["corroborated_by"].append(
                        {
                            "source": article["source"],
                            "title": article["title"],
                            "link": article["link"],
                            "lang": article["lang"],
                        }
                    )

    result: list[dict[str, Any]] = []
    for cluster in clusters:
        item = dict(cluster["primary"])
        # Deduplicate corroborating links by source+link
        seen_links = {item["link"]}
        unique_corrob = []
        for ref in cluster["corroborated_by"]:
            if ref["link"] not in seen_links:
                seen_links.add(ref["link"])
                unique_corrob.append(ref)
        item["corroborated_by"] = unique_corrob
        item["source_count"] = 1 + len(unique_corrob)
        result.append(item)

    result.sort(key=lambda x: (x["published_at"], x["source_count"]), reverse=True)
    return result


def fetch_with_retry(url: str, session: requests.Session, retries: int = 2) -> requests.Response:
    """Fetch a feed URL with polite pacing for Google News and 429 retry backoff."""
    if "news.google.com" in url:
        time.sleep(1.5)
    for attempt in range(retries + 1):
        resp = session.get(url, timeout=REQUEST_TIMEOUT)
        if resp.status_code == 429 and attempt < retries:
            wait_sec = 3 * (attempt + 1)
            time.sleep(wait_sec)
            continue
        resp.raise_for_status()
        return resp
    resp.raise_for_status()
    return resp


def fetch_feed_articles(
    feed_cfg: dict[str, Any],
    category_id: str,
    session: requests.Session,
    enrich_from_page: bool = True,
) -> list[dict[str, Any]]:
    """Fetch and parse articles from a single RSS/Atom feed configuration."""
    articles: list[dict[str, Any]] = []
    try:
        resp = fetch_with_retry(feed_cfg["url"], session)
        parsed = feedparser.parse(resp.content)
    except Exception as exc:
        print(f"[WARN] Failed feed {feed_cfg['name']}: {exc}")
        return articles

    max_items = int(feed_cfg.get("max_items", 8))
    for entry in parsed.entries[:max_items]:
        raw_title = clean_html_text(entry.get("title", ""))
        link = (entry.get("link") or "").strip()
        if not raw_title or not link:
            continue

        title, source_name = clean_google_news_title(
            raw_title, entry, feed_cfg["name"]
        )
        raw_desc = entry.get("summary") or entry.get("description") or ""
        summary = extract_lead_sentences(raw_desc, max_sentences=3)

        # Avoid repeating the exact headline if RSS description is just the title
        if summary.lower().rstrip(".") == title.lower().rstrip("."):
            summary = ""

        if enrich_from_page and len(summary) < MIN_SNIPPET_LENGTH:
            page_lead = fetch_article_lead(link, session)
            if len(page_lead) > len(summary):
                summary = page_lead

        if not summary:
            summary = "Tap to open the full article from the publisher."

        articles.append(
            {
                "id": make_article_id(link, title),
                "title": title,
                "summary": summary,
                "link": link,
                "source": source_name,
                "category": category_id,
                "lang": feed_cfg.get("lang", "en"),
                "trust_tier": feed_cfg.get("trust_tier", "mainstream"),
                "published_at": parse_published_iso(entry),
            }
        )
    return articles


def build_news_payload(
    config_path: Path = DEFAULT_CONFIG_PATH,
    enrich_from_page: bool = True,
) -> dict[str, Any]:
    """Fetch all configured feeds and build the complete JSON payload."""
    config = json.loads(config_path.read_text(encoding="utf-8"))
    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})

    categories_meta: list[dict[str, Any]] = []
    all_articles: list[dict[str, Any]] = []

    for cat in config["categories"]:
        cat_id = cat["id"]
        cat_articles: list[dict[str, Any]] = []
        for feed_cfg in cat["feeds"]:
            cat_articles.extend(
                fetch_feed_articles(
                    feed_cfg,
                    category_id=cat_id,
                    session=session,
                    enrich_from_page=enrich_from_page,
                )
            )
        deduped = deduplicate_and_corroborate(cat_articles)
        all_articles.extend(deduped)
        categories_meta.append(
            {
                "id": cat_id,
                "label": cat["label"],
                "icon": cat.get("icon", "newspaper"),
                "count": len(deduped),
            }
        )

    return {
        "generated_at": datetime.now(IST).isoformat(),
        "total_articles": len(all_articles),
        "categories": categories_meta,
        "articles": all_articles,
    }


def main() -> None:
    payload = build_news_payload(DEFAULT_CONFIG_PATH, enrich_from_page=True)
    DEFAULT_OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    DEFAULT_OUTPUT_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(
        f"Saved {payload['total_articles']} articles to {DEFAULT_OUTPUT_PATH}"
    )


if __name__ == "__main__":
    main()
