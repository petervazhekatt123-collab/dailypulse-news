"""DailyPulse news collector, URL resolver, and extractive lead-sentence summarizer."""

from __future__ import annotations

import hashlib
import html
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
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
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
REQUEST_TIMEOUT = (4, 8)
ENRICH_TIMEOUT = (3, 6)
MAX_ENRICH_BYTES = 786432
MIN_SNIPPET_LENGTH = 85
MAX_SUMMARY_CHARS = 380
MAX_AGE_DAYS = 7
EN_STEM_JACCARD = 0.34
EN_STEM_OVERLAP = 0.55
EN_BODY_JACCARD = 0.28
EN_NGRAM_THRESHOLD = 0.45
ML_STEM_THRESHOLD = 0.35
ML_NGRAM_THRESHOLD = 0.22

CHILLU_MAP = {
    "\u0d23\u0d4d\u200d": "\u0d7a",  # ണ്‍ -> ൺ
    "\u0d28\u0d4d\u200d": "\u0d7b",  # ന് -> ൻ
    "\u0d30\u0d4d\u200d": "\u0d7c",  # ര്‍ -> ർ
    "\u0d32\u0d4d\u200d": "\u0d7d",  # ല് -> ൽ
    "\u0d33\u0d4d\u200d": "\u0d7e",  # ള് -> ൾ
    "\u0d15\u0d4d\u200d": "\u0d7f",  # ക് -> ൿ
}

BOILERPLATE_PHRASES = (
    "subscribe",
    "subscription",
    "account subscription benefits",
    "unlock these",
    "sign up",
    "sign in",
    "log in",
    "copyright",
    "all rights reserved",
    "advertisement",
    "accept cookies",
    "cookie policy",
    "enable javascript",
    "javascript is disabled",
    "please disable your ad blocker",
    "read full coverage",
    "loading...",
    "the view from india",
    "first day first show",
    "today's cache",
    "science for all",
    "health matters",
    "looking at world affairs from the indian perspective",
    "news and reviews from the world of cinema",
)

STOPWORDS = {
    "the", "and", "for", "with", "from", "that", "this", "its", "will", "over",
    "after", "amid", "into", "new", "says", "said", "news", "here", "what",
    "how", "why", "who", "when", "where", "are", "was", "were", "has", "have",
    "had", "not", "but", "out", "can", "all", "one", "two", "more", "most",
    "fact", "check", "kerala", "keralam", "india", "indian", "express", "hindu",
    "exam", "date", "notice", "posts", "recruitment", "2026", "2027",
    "of", "in", "on", "to", "is", "it", "as", "by", "at", "or", "an", "no", "be",
    "did", "does", "dont", "don", "click", "watch", "viral", "year",
    "ഇതാ", "വാർത്ത", "വീഡിയോ", "വൈറൽ",
}


def normalize_malayalam_text(text: str) -> str:
    """Normalize legacy ZWJ chillu sequences into atomic Unicode chillus."""
    s = text or ""
    for seq, chillu in CHILLU_MAP.items():
        s = s.replace(seq, chillu)
    return re.sub(r"[\u200c\u200d]", "", s)


def clean_html_text(raw_html: str) -> str:
    """Strip single- or double-escaped HTML tags and normalize whitespace/Malayalam."""
    if not raw_html:
        return ""
    unescaped = html.unescape(html.unescape(raw_html))
    soup = BeautifulSoup(unescaped, "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    text = soup.get_text(" ", strip=True)
    text = html.unescape(text)
    text = normalize_malayalam_text(text)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(
        r"\s*(Read more|Continue reading|Click here|View full coverage)\s*\.{0,3}$",
        "",
        text,
        flags=re.IGNORECASE,
    )
    return text.strip()


def is_boilerplate_text(text: str) -> bool:
    """Return True when text looks like a paywall, cookie, or login banner."""
    low = (text or "").strip().lower()
    if not low or len(low) < 25:
        return True
    return any(phrase in low for phrase in BOILERPLATE_PHRASES)


def is_summary_redundant(summary: str, title: str, source: str = "") -> bool:
    """Detect whether a summary merely repeats the headline (with optional source)."""
    if not summary:
        return True
    s_norm = re.sub(r"[^\w\s]", "", normalize_malayalam_text(summary).lower()).strip()
    t_norm = re.sub(r"[^\w\s]", "", normalize_malayalam_text(title).lower()).strip()
    src_norm = re.sub(r"[^\w\s]", "", normalize_malayalam_text(source).lower()).strip()
    if not s_norm:
        return True
    if src_norm and s_norm.endswith(src_norm):
        s_norm = s_norm[: -len(src_norm)].strip()
    if s_norm == t_norm or t_norm.startswith(s_norm):
        return True
    if s_norm.startswith(t_norm) and len(s_norm) - len(t_norm) < 25:
        return True
    return False


def extract_lead_sentences(text: str, max_sentences: int = 3) -> str:
    """Return the first `max_sentences` complete sentences from cleaned text."""
    cleaned = clean_html_text(text)
    if not cleaned:
        return ""

    parts = re.split(r"(?<=[.!?।])\s+", cleaned)
    selected: list[str] = []
    total_len = 0

    for part in parts:
        sentence = part.strip()
        if not sentence or is_boilerplate_text(sentence):
            continue
        selected.append(sentence)
        total_len += len(sentence)
        if len(selected) >= max_sentences or total_len >= MAX_SUMMARY_CHARS:
            break

    summary = " ".join(selected).strip()
    if len(summary) > MAX_SUMMARY_CHARS:
        summary = summary[: MAX_SUMMARY_CHARS - 1].rsplit(" ", 1)[0].rstrip(",;:") + "…"
    return summary


def _read_limited_html(url: str, session: requests.Session) -> tuple[str, str]:
    """Fetch up to MAX_ENRICH_BYTES of an HTML response cleanly."""
    with session.get(
        url, timeout=ENRICH_TIMEOUT, allow_redirects=True, stream=True
    ) as resp:
        resp.raise_for_status()
        ctype = resp.headers.get("Content-Type", "")
        if "text/html" not in ctype and "application/xhtml" not in ctype:
            return "", ""
        chunks: list[bytes] = []
        total = 0
        for chunk in resp.iter_content(chunk_size=16384):
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
            if total >= MAX_ENRICH_BYTES:
                break
        encoding = resp.encoding or "utf-8"
        return b"".join(chunks).decode(encoding, errors="replace"), resp.url


def resolve_google_news_url(url: str, session: requests.Session) -> str:
    """Resolve a Google News RSS redirect URL to the underlying publisher URL."""
    if not url or "news.google.com/rss/articles" not in url:
        return url
    try:
        html_text, _ = _read_limited_html(url, session)
        if not html_text:
            return url
        soup = BeautifulSoup(html_text, "html.parser")
        c_wiz = soup.select_one("c-wiz[data-p]")
        if not c_wiz:
            return url
        data_p = c_wiz.get("data-p", "")
        obj = json.loads(data_p.replace("%.@.", '["garturlreq",'))
        payload = {
            "f.req": json.dumps([[["Fbv4je", json.dumps(obj[:-6] + obj[-2:]), "null", "generic"]]])
        }
        decode_resp = session.post(
            "https://news.google.com/_/DotsSplashUi/data/batchexecute",
            data=payload,
            timeout=ENRICH_TIMEOUT,
        )
        match = re.search(r'\\"garturlres\\",\\"([^\\"]+)', decode_resp.text)
        if match:
            return match.group(1)
    except Exception:
        return url
    return url


def fetch_article_lead(
    url: str, session: requests.Session, title: str = "", source: str = ""
) -> str:
    """Fetch a public article page and extract clean lead sentences or meta description."""
    if not url or "news.google.com/rss/articles" in url:
        return ""
    try:
        html_text, _ = _read_limited_html(url, session)
        if not html_text:
            return ""
        soup = BeautifulSoup(html_text, "html.parser")
        for noisy in soup(["script", "style", "noscript", "header", "nav", "footer", "aside", "form"]):
            noisy.decompose()

        # Check structured article body first
        container = (
            soup.find(attrs={"itemprop": "articleBody"})
            or soup.find(class_=re.compile(r"articlebody|story-body|entry-content|post-content", re.I))
            or soup.find("article")
            or soup.find("main")
        )
        lead = ""
        if container is not None:
            paragraphs: list[str] = []
            for p in container.find_all("p"):
                text = clean_html_text(str(p))
                if len(text) < 45 or is_boilerplate_text(text):
                    continue
                if title and is_summary_redundant(text, title, source):
                    continue
                paragraphs.append(text)
                if sum(len(x) for x in paragraphs) >= MAX_SUMMARY_CHARS:
                    break
            lead = extract_lead_sentences(" ".join(paragraphs), max_sentences=3)
            if lead and not is_summary_redundant(lead, title, source):
                return lead

        # Fallback to og:description / meta description
        for attr in (
            {"property": "og:description"},
            {"name": "description"},
            {"name": "twitter:description"},
        ):
            meta = soup.find("meta", attrs=attr)
            if meta and meta.get("content"):
                candidate = extract_lead_sentences(meta["content"], max_sentences=3)
                if (
                    candidate
                    and not is_boilerplate_text(candidate)
                    and not is_summary_redundant(candidate, title, source)
                ):
                    return candidate
        return ""
    except Exception:
        return ""


def normalize_for_similarity(text: str) -> str:
    """Normalize numbers, Malayalam chillus, and trailing outlet labels."""
    s = normalize_malayalam_text(text)
    s = re.sub(r"(\d),(\d)", r"\1\2", s)
    s = re.sub(r"(\s+[-|]\s+[^-|]{2,45})+$", "", s)
    return re.sub(r"[^\w\s]", " ", s.lower(), flags=re.UNICODE).strip()


def _stem_set(cleaned: str, lang: str) -> set[str]:
    out: set[str] = set()
    for tok in cleaned.split():
        if tok in STOPWORDS:
            continue
        if lang == "en":
            if len(tok) < 2:
                continue
            out.add(tok[:5] if len(tok) >= 5 else tok)
        else:
            if len(tok) <= 2:
                continue
            out.add(tok[:6])
    return out


def extract_title_features(
    title: str, lang: str, summary: str = ""
) -> dict[str, Any]:
    """Build stem, body-stem, and character 4-gram sets for dedup."""
    cleaned = normalize_for_similarity(title)
    stems = _stem_set(cleaned, lang)
    body_cleaned = normalize_for_similarity(f"{title} {summary}") if summary else cleaned
    body_stems = _stem_set(body_cleaned, lang)
    compact = re.sub(r"\s+", "", cleaned)
    ngrams = (
        {compact[i : i + 4] for i in range(len(compact) - 3)}
        if len(compact) >= 4
        else ({compact} if compact else set())
    )
    return {
        "lang": lang,
        "stems": stems,
        "body_stems": body_stems,
        "ngrams": ngrams,
    }


def jaccard_similarity(a: set[str], b: set[str]) -> float:
    """Compute Jaccard similarity between two token sets."""
    if not a or not b:
        return 0.0
    union = a | b
    return len(a & b) / len(union) if union else 0.0


def overlap_similarity(a: set[str], b: set[str]) -> float:
    """Compute Szymkiewicz-Simpson overlap coefficient between two sets."""
    if not a or not b:
        return 0.0
    return len(a & b) / min(len(a), len(b))


def is_similar_features(f1: dict[str, Any], f2: dict[str, Any]) -> bool:
    """Determine if two articles cover the same story using language-aware thresholds."""
    if f1["lang"] != f2["lang"]:
        return False
    if f1["lang"] == "ml":
        return (
            jaccard_similarity(f1["ngrams"], f2["ngrams"]) >= ML_NGRAM_THRESHOLD
            or jaccard_similarity(f1["stems"], f2["stems"]) >= ML_STEM_THRESHOLD
        )

    shared = len(f1["stems"] & f2["stems"])
    if shared < 3:
        return jaccard_similarity(f1["ngrams"], f2["ngrams"]) >= EN_NGRAM_THRESHOLD
    return (
        jaccard_similarity(f1["stems"], f2["stems"]) >= EN_STEM_JACCARD
        or (overlap_similarity(f1["stems"], f2["stems"]) >= EN_STEM_OVERLAP and shared >= 4)
        or (jaccard_similarity(f1["body_stems"], f2["body_stems"]) >= EN_BODY_JACCARD and shared >= 4)
        or jaccard_similarity(f1["ngrams"], f2["ngrams"]) >= EN_NGRAM_THRESHOLD
    )


def parse_published_dt(entry: Any) -> datetime:
    """Convert a feedparser entry timestamp into an IST datetime."""
    parsed = entry.get("published_parsed") or entry.get("updated_parsed")
    if parsed:
        return datetime.fromtimestamp(time.mktime(parsed), tz=timezone.utc).astimezone(IST)
    return datetime.now(IST)


def clean_google_news_title(title: str, entry: Any, default_source: str) -> tuple[str, str]:
    """Strip trailing ' - Publisher' from Google News titles and return (title, source)."""
    source_name = default_source
    source_obj = entry.get("source")
    if isinstance(source_obj, dict) and source_obj.get("title"):
        source_name = source_obj["title"].strip()

    cleaned_title = normalize_malayalam_text(title)
    if " - " in cleaned_title and (
        default_source.startswith("Google News") or isinstance(source_obj, dict)
    ):
        head, tail = cleaned_title.rsplit(" - ", 1)
        if len(tail) < 45:
            cleaned_head = re.sub(r"\s*\|\s*[^|]{2,30}$", "", head).strip()
            return cleaned_head, tail.strip()
    return cleaned_title.strip(), source_name


def make_article_id(url: str, title: str) -> str:
    """Generate a stable short ID for an article."""
    digest = hashlib.sha1(f"{url}|{title}".encode("utf-8")).hexdigest()
    return digest[:12]


def deduplicate_and_corroborate(
    articles: list[dict[str, Any]],
    preserve_primary_category: bool = False,
) -> list[dict[str, Any]]:
    """Cluster similar stories and attach corroborating sources."""
    clusters: list[dict[str, Any]] = []

    for article in articles:
        feats = extract_title_features(
            article["title"], article.get("lang", "en"), article.get("summary", "")
        )
        matched_cluster = None
        for cluster in clusters:
            if article["link"] == cluster["primary"]["link"]:
                matched_cluster = cluster
                break
            if is_similar_features(feats, cluster["features"]):
                matched_cluster = cluster
                break

        if matched_cluster is None:
            clusters.append(
                {
                    "primary": dict(article),
                    "features": feats,
                    "corroborated_by": list(article.get("corroborated_by", [])),
                }
            )
        else:
            primary = matched_cluster["primary"]
            incoming_refs = list(article.get("corroborated_by", []))
            if len(article["summary"]) > len(primary["summary"]) + 40:
                old_ref = {
                    "source": primary["source"],
                    "title": primary["title"],
                    "link": primary["link"],
                    "lang": primary["lang"],
                }
                new_primary = dict(article)
                if preserve_primary_category:
                    new_primary["category"] = primary["category"]
                matched_cluster["primary"] = new_primary
                matched_cluster["features"] = feats
                matched_cluster["corroborated_by"].append(old_ref)
                matched_cluster["corroborated_by"].extend(incoming_refs)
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
                matched_cluster["corroborated_by"].extend(incoming_refs)

    result: list[dict[str, Any]] = []
    for cluster in clusters:
        item = dict(cluster["primary"])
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
            time.sleep(3 * (attempt + 1))
            continue
        resp.raise_for_status()
        return resp
    resp.raise_for_status()
    return resp


def detect_article_lang(title: str, default_lang: str = "en") -> str:
    """Detect whether an article title contains Malayalam script."""
    if re.search(r"[\u0d00-\u0d7f]", title or ""):
        return "ml"
    if re.search(r"[a-zA-Z]", title or ""):
        return "en"
    return default_lang


def _enrich_article(article: dict[str, Any]) -> dict[str, Any]:
    """Resolve Google News links and extract clean article lead summary."""
    session = requests.Session()
    session.headers.update({"User-Agent": USER_AGENT})
    link = article["link"]
    if "news.google.com/rss/articles" in link:
        resolved = resolve_google_news_url(link, session)
        if resolved and resolved != link:
            article["link"] = resolved
            link = resolved

    if len(article["summary"]) < MIN_SNIPPET_LENGTH:
        lead = fetch_article_lead(
            link, session, title=article["title"], source=article["source"]
        )
        if lead and len(lead) > len(article["summary"]):
            article["summary"] = lead
    return article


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

    cutoff = datetime.now(IST) - timedelta(days=MAX_AGE_DAYS)
    max_items = int(feed_cfg.get("max_items", 8))

    for entry in parsed.entries[: max_items * 2]:
        if len(articles) >= max_items:
            break
        raw_title = clean_html_text(entry.get("title", ""))
        link = (entry.get("link") or "").strip()
        if not raw_title or not link:
            continue

        pub_dt = parse_published_dt(entry)
        if pub_dt < cutoff:
            continue

        title, source_name = clean_google_news_title(
            raw_title, entry, feed_cfg["name"]
        )
        content_val = ""
        if entry.get("content"):
            content_val = entry["content"][0].get("value", "")
        raw_desc = entry.get("summary") or content_val or entry.get("description") or ""
        summary = extract_lead_sentences(raw_desc, max_sentences=3)

        if is_summary_redundant(summary, title, source_name) or is_boilerplate_text(summary):
            summary = ""

        articles.append(
            {
                "id": make_article_id(link, title),
                "title": title,
                "summary": summary,
                "link": link,
                "source": source_name,
                "category": category_id,
                "lang": detect_article_lang(title, feed_cfg.get("lang", "en")),
                "trust_tier": feed_cfg.get("trust_tier", "mainstream"),
                "published_at": pub_dt.isoformat(),
            }
        )
    if enrich_from_page:
        enrich_articles_batch(articles)
    return articles


def enrich_articles_batch(articles: list[dict[str, Any]], max_workers: int = 10, timeout_sec: int = 60) -> None:
    """Concurrently resolve Google News links and fetch missing lead summaries with a hard budget."""
    targets = [a for a in articles if len(a["summary"]) < MIN_SNIPPET_LENGTH]
    if not targets:
        return
    pool = ThreadPoolExecutor(max_workers=max_workers)
    futures = [pool.submit(_enrich_article, a) for a in targets]
    try:
        for fut in as_completed(futures, timeout=timeout_sec):
            try:
                fut.result()
            except Exception:
                pass
    except Exception:
        pass
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    for a in articles:
        if is_summary_redundant(a["summary"], a["title"], a["source"]) or is_boilerplate_text(a["summary"]):
            a["summary"] = ""
        a["id"] = make_article_id(a["link"], a["title"])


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
                    enrich_from_page=False,
                )
            )
        deduped = deduplicate_and_corroborate(cat_articles)
        all_articles.extend(deduped)
        print(f"[INFO] {cat_id}: {len(deduped)} articles")
        categories_meta.append(
            {
                "id": cat_id,
                "label": cat["label"],
                "icon": cat.get("icon", "newspaper"),
                "count": 0,
            }
        )

    # Deduplicate across categories so the "All" feed never repeats the same story
    all_articles = deduplicate_and_corroborate(
        all_articles, preserve_primary_category=True
    )

    if enrich_from_page:
        print(f"[INFO] Enriching summaries for {sum(1 for a in all_articles if len(a['summary']) < MIN_SNIPPET_LENGTH)} articles...")
        enrich_articles_batch(all_articles)

    counts_by_cat: dict[str, int] = {}
    for item in all_articles:
        counts_by_cat[item["category"]] = counts_by_cat.get(item["category"], 0) + 1
    for meta in categories_meta:
        meta["count"] = counts_by_cat.get(meta["id"], 0)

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
