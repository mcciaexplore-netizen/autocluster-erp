"""Collect daily discoveries about the monitored organisation from public Google News and Bing News RSS feeds.

The organisation, its people and the search watches come from components/autocluster-media/organisation.json (shared with the web app).

This is a discovery feed: records are found automatically and an editor still has to confirm them. Google News
results are not checked against the publisher article. Bing News results (the "bingQueries" in the config) are
checked: the headline or the result's summary must name the institute, or the collector reads the article and
finds a mention of it there. An article it cannot read is not added.
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = Path("components/autocluster-media")  # the module's data files, relative to the repository root
OUTPUT_PATH = ROOT / DATA_DIR / "google-news-alerts.json"
GOOGLE_NEWS_RSS = "https://news.google.com/rss/search"
BING_NEWS_RSS = "https://www.bing.com/news/search"
USER_AGENT = "Media-Monitor/1.0"
FEED_PAUSE_SECONDS = 3
RETRY_PAUSE_SECONDS = 30
ARTICLE_PAUSE_SECONDS = 1.5
ARTICLE_TIMEOUT_SECONDS = 20
MAX_ARTICLE_READS = 40  # per run, so one daily run stays short and polite
CONFIG = json.loads((ROOT / DATA_DIR / "organisation.json").read_text(encoding="utf-8"))
ORG = CONFIG["organisation"]
LEADERS = CONFIG.get("leaders", [])
WATCHES = tuple(CONFIG["watches"])
# Bing News searches (config "bingQueries"): each is {"id", "label", "language": "en" | "mr", "query"}.
BING_QUERIES = tuple(CONFIG.get("bingQueries", []))


# Search both editions explicitly so mixed-language queries do not exclude English news (a watch may name its own editions with "languages").
WATCHES = tuple({**watch, 'language': language, 'label': f"{watch['label']} ({language})"}
                for watch in WATCHES for language in watch.get('languages', ('en', 'mr')))


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Fetch Google News and Bing News RSS discoveries for the monitored organisation.")
    parser.add_argument("--days", type=int, default=10, help="Look-back window; default 10 days.")
    parser.add_argument("--max-per-query", type=int, default=50)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--skip-bing", action="store_true", help="Search Google News only.")
    return parser.parse_args()


def clean_text(value: str | None) -> str:
    without_markup = re.sub(r"<[^>]+>", " ", value or "")
    return re.sub(r"\s+", " ", html.unescape(without_markup)).strip()


def normalized(value: str) -> str:
    return re.sub(r"[^a-z0-9\u0900-\u097f]+", " ", value.lower()).strip()


DEVANAGARI = re.compile(r"[\u0900-\u097f]")
MARATHI_SUFFIXES = "(?:च्या|चे|ची|ला|ने|मध्ये)?"
# Every phrase that makes a headline about the organisation or one of the configured people.
RELEVANCE_TERMS = [normalized(term) for term in [*ORG["terms"], *[t for leader in LEADERS for t in leader["terms"]]] if normalized(term)]


def relevant_headline(value: str) -> bool:
    # RSS descriptions often contain unrelated sidebar headlines. Only the item's
    # own headline establishes relevance; a matching search query is not evidence.
    value = ' ' + normalized(value) + ' '
    for term in RELEVANCE_TERMS:
        if DEVANAGARI.search(term):
            # Marathi attaches case endings to names (e.g. -च्या, -चे).
            if re.search(r" " + re.escape(term) + MARATHI_SUFFIXES + " ", value):
                return True
        elif ' ' + term + ' ' in value:
            return True
    return False


def published_date(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = parsedate_to_datetime(value)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except (TypeError, ValueError, OverflowError):
        return None


def presence_for(title: str, watch_id: str) -> str:
    value = normalized(title)
    for leader in LEADERS:
        if any(normalized(term) in value for term in [*leader["terms"], *leader.get("roleTerms", [])] if normalized(term)):
            return f"{leader['filterLabel']} mention"
    return f"{ORG['short']} mention"


def feed_url(query: str, days: int, language: str | None = None) -> str:
    language = language or ('mr' if re.search(r'[\u0900-\u097f]', query) else 'en')
    params = {
        "q": f"{query} when:{days}d",
        "hl": 'en-IN' if language == 'en' else language,
        "gl": "IN",
        "ceid": f'IN:{language}',
    }
    return f"{GOOGLE_NEWS_RSS}?{urllib.parse.urlencode(params)}"


def fetch_watch(watch: dict, days: int, limit: int) -> list[dict]:
    request = urllib.request.Request(
        feed_url(watch["query"], days, watch.get('language')),
        headers={"User-Agent": "Media-Monitor/1.0"},
    )
    # Google News throttles bursts of requests (HTTP 429). Pause before each feed, and retry a throttled one once.
    time.sleep(FEED_PAUSE_SECONDS)
    for attempt in range(2):
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                root = ET.fromstring(response.read())
            break
        except urllib.error.HTTPError as error:
            if error.code != 429 or attempt:
                raise
            time.sleep(RETRY_PAUSE_SECONDS)
    cutoff = datetime.now(timezone.utc) - timedelta(days=days + 2)
    fetched_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    records = []
    for item in root.findall("./channel/item")[:limit]:
        date = published_date(clean_text(item.findtext("pubDate")))
        if date and (date < cutoff or date > datetime.now(timezone.utc)):
            continue
        source = item.find("source")
        publisher = clean_text(source.text if source is not None else "") or "Publisher not recorded"
        publisher_url = source.attrib.get("url") if source is not None else None
        raw_title = clean_text(item.findtext("title"))
        suffix = f" - {publisher}"
        title = raw_title[: -len(suffix)].strip() if raw_title.endswith(suffix) else raw_title
        link = clean_text(item.findtext("link"))
        # A watch marked "exactPhrase" searches only for names that belong to this institute alone (components/autocluster-media/organisation.json),
        # so Google matched the name in the article text. Such a result is kept even when its headline does not name the
        # institute, and is marked for an editor to confirm. Every other watch still needs the headline itself to name it.
        named = relevant_headline(title)
        if not title or not link or not (named or watch.get("exactPhrase")):
            continue
        date_value = date.astimezone(timezone(timedelta(hours=5, minutes=30))).date().isoformat() if date else ''
        stable = normalized(f"{title}|{publisher}|{date_value}")
        record_id = f"GN-{hashlib.sha256(stable.encode('utf-8')).hexdigest()[:14].upper()}"
        records.append(
            {
                "id": record_id,
                "date": date_value,
                "year": int(date_value[:4]) if date_value else None,
                "type": "Article",
                "format": "Google News RSS alert",
                "publisher": publisher,
                "title": title,
                "language": "Language not recorded",
                "presence": presence_for(title, watch["id"]),
                "topic": "Daily Google News alert",
                "description": (
                    f"Discovered automatically by the {watch['label']} Google News RSS watch."
                    if named else
                    f"Found by the {watch['label']} Google News RSS watch, which searches for an exact name of the institute. "
                    "The headline does not name it, so the mention is in the article text."
                ),
                "status": "Unverified",
                "url": link,
                "mediaUrl": None,
                "evidenceImageUrl": None,
                "notes": ("Automated discovery only; Google News coverage is not exhaustive." if named else
                          "The headline does not name the institute; matched on an exact-phrase search of the article text."),
                "sourceDataset": "Daily Google News RSS",
                "sourceSearchStatus": "google-news-rss",
                "verificationMethod": "Automated discovery",
                "googleNewsWatch": watch["label"],
                "googleNewsQuery": watch["query"],
                "googleNewsFetchedAt": fetched_at,
                "firstSeenAt": fetched_at,
                "publisherUrl": publisher_url,
            }
        )
    return records


# ---- Bing News -------------------------------------------------------------------------------------------------------

# Bing names the outlet by its brand family ("Indiatimes"), so well-known hosts are named from the article address.
HOST_PUBLISHERS = {
    "timesofindia.indiatimes.com": "Times of India", "economictimes.indiatimes.com": "Economic Times",
    "hindustantimes.com": "Hindustan Times", "indianexpress.com": "Indian Express", "esakal.com": "Sakal",
    "lokmat.com": "Lokmat", "loksatta.com": "Loksatta", "punekarnews.in": "Punekar News", "punemirror.com": "Pune Mirror",
    "freepressjournal.in": "Free Press Journal", "thebridgechronicle.com": "The Bridge Chronicle", "pudhari.news": "Pudhari",
    "mypunepulse.com": "Pune Pulse", "financialexpress.com": "Financial Express", "mid-day.com": "Mid-Day",
}
CLUSTER = r"(?:auto ?cluster|ऑटो ?क्लस्टर)"
ANCHOR = r"(?:chinchwad|pimpri|pcmc|चिंचवड|पिंपरी|पीसीएमसी)"
# "Auto Cluster" and the place within two words of each other ("at the Auto Cluster in Chinchwad"). Bare "Auto Cluster"
# is never enough: other places have auto clusters too.
NEAR_ANCHOR = re.compile(rf" {CLUSTER}(?: \S+){{0,2}} {ANCHOR} | {ANCHOR}(?: \S+){{0,2}} {CLUSTER} ")


def qualified_mention(text: str) -> bool:
    """True when the text names this institute: a configured name, or Auto Cluster right next to Chinchwad / Pimpri / PCMC."""
    return relevant_headline(text) or bool(NEAR_ANCHOR.search(' ' + normalized(text) + ' '))


def bing_feed_url(query: str, language: str) -> str:
    params = {"q": query, "format": "rss", "mkt": "mr-IN" if language == "mr" else "en-IN", "count": 100}
    return f"{BING_NEWS_RSS}?{urllib.parse.urlencode(params)}"


def bing_article_url(link: str) -> str:
    match = re.search(r"[?&]url=([^&]+)", link or "")
    return urllib.parse.unquote(match.group(1)) if match else (link or "")


def read_article_text(url: str) -> str | None:
    """The visible text of a public article page, or None when it cannot be read (blocked, not HTML, offline)."""
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "en-IN,en;q=0.8,mr;q=0.6"})
    try:
        with urllib.request.urlopen(request, timeout=ARTICLE_TIMEOUT_SECONDS) as response:
            if "html" not in (response.headers.get("Content-Type") or "").lower():
                return None
            raw = response.read(2_000_000)
            charset = response.headers.get_content_charset() or "utf-8"
    except Exception:
        return None
    page = re.sub(r"(?is)<(script|style|noscript)\b.*?</\1>", " ", raw.decode(charset, errors="replace"))
    return clean_text(page)


def fetch_bing_query(query: dict, days: int, limit: int) -> list[dict]:
    """Records from one Bing News RSS search. Results whose headline and summary do not name the institute carry
    "needsArticleCheck": main() reads those articles and drops the ones that do not mention it."""
    request = urllib.request.Request(bing_feed_url(query["query"], query.get("language", "en")), headers={"User-Agent": USER_AGENT})
    time.sleep(FEED_PAUSE_SECONDS)
    with urllib.request.urlopen(request, timeout=40) as response:
        root = ET.fromstring(response.read())
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=days + 2)
    fetched_at = now.replace(microsecond=0).isoformat()
    records = []
    for item in root.findall("./channel/item")[:limit]:
        date = published_date(clean_text(item.findtext("pubDate")))
        if date and (date < cutoff or date > now):
            continue
        url = bing_article_url(clean_text(item.findtext("link")))
        title = clean_text(item.findtext("title"))
        summary = clean_text(item.findtext("description"))
        if not title or not url.startswith(("http://", "https://")):
            continue
        host = urllib.parse.urlparse(url).netloc.lower().removeprefix("www.")
        source = item.find("{*}Source")
        publisher = HOST_PUBLISHERS.get(host) or clean_text(source.text if source is not None else "") or "Publisher not recorded"
        named = relevant_headline(title)
        in_summary = not named and qualified_mention(summary)
        date_value = date.astimezone(timezone(timedelta(hours=5, minutes=30))).date().isoformat() if date else ""
        stable = normalized(f"{title}|{publisher}|{date_value}")
        where = ("The headline names it." if named else
                 "The headline does not name it; the search result's summary does." if in_summary else
                 "The headline does not name it; the mention is in the article text.")
        records.append({
            "id": f"BN-{hashlib.sha256(stable.encode('utf-8')).hexdigest()[:14].upper()}",
            "date": date_value,
            "year": int(date_value[:4]) if date_value else None,
            "type": "Article",
            "format": "Bing News RSS alert",
            "publisher": publisher,
            "title": title,
            "language": "Language not recorded",
            "presence": presence_for(title, query["id"]),
            "topic": "Daily Bing News alert",
            "description": f"Discovered automatically by the {query['label']} Bing News RSS search. {where}",
            "status": "Unverified",
            "url": url,
            "mediaUrl": None,
            "evidenceImageUrl": None,
            "notes": "Automated discovery only; Bing News coverage is not exhaustive." if named or in_summary else
                     "Automated discovery; the collector read the article and found the mention in its text.",
            "sourceDataset": "Daily Bing News RSS",
            "sourceSearchStatus": "bing-news-rss",
            "verificationMethod": "Automated discovery" if named or in_summary else "Automated discovery; article text read",
            "bingNewsQuery": query["query"],
            "bingNewsFetchedAt": fetched_at,
            "firstSeenAt": fetched_at,
            "publisherUrl": None,
            "needsArticleCheck": not (named or in_summary),
        })
    return records


def story_key(record: dict) -> tuple[str, str, str] | None:
    title = normalized(re.sub(r'^Pune News\s*[:：-]\s*', '', record.get('title', ''), flags=re.I))
    publisher = normalized(record.get('publisher', ''))
    publisher = {'esakal': 'sakal', 'the times of india': 'times of india',
                 'timesofindia indiatimes com': 'times of india'}.get(publisher, publisher)
    date = record.get('date', '')
    return (title, publisher, date) if title and publisher and date else None


def main() -> int:
    # Headlines are often Devanagari; keep the console (Windows cp1252) from failing on them.
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    args = parse_args()
    existing = json.loads(OUTPUT_PATH.read_text(encoding="utf-8")) if OUTPUT_PATH.exists() else []
    # Relevance gates new discoveries; scheduled collection must not delete curated records.
    by_id = {record["id"]: record for record in existing if record.get("id")}
    def urls(record):
        return {value for value in [record.get('url'), *record.get('discoveryUrls', [])] if value}
    known_urls = set().union(*(urls(r) for r in by_id.values())) if by_id else set()
    identities = {}
    for record in sorted(by_id.values(), key=lambda r: r.get('status') == 'Unverified'):
        key = story_key(record)
        if key and key in identities:
            kept = identities[key]
            kept['discoveryUrls'] = sorted(urls(kept) | urls(record) - {kept.get('url')})
            kept['mergedRecordIds'] = sorted(set(kept.get('mergedRecordIds', [])) | {record['id']})
            by_id.pop(record['id'], None)
        elif key:
            identities[key] = record
    bundled = ROOT / DATA_DIR / 'records.json'
    if bundled.exists():
        for record in json.loads(bundled.read_text(encoding='utf-8')):
            known_urls.update(urls(record))
            if story_key(record):
                identities.setdefault(story_key(record), record)
    errors = []
    discovered = 0

    def is_new(record: dict) -> bool:
        return record["id"] not in by_id and record.get("url") not in known_urls and story_key(record) not in identities

    def add(record: dict) -> None:
        nonlocal discovered
        by_id[record["id"]] = record
        known_urls.update(urls(record))
        if story_key(record):
            identities[story_key(record)] = record
        discovered += 1

    for watch in WATCHES:
        try:
            for record in fetch_watch(watch, args.days, args.max_per_query):
                if is_new(record):
                    add(record)
        except Exception as exc:  # Keep other watches useful when one endpoint fails.
            errors.append({"watch": watch["label"], "error": str(exc)[:300]})

    bing_queries = () if getattr(args, "skip_bing", False) else BING_QUERIES
    article_reads = 0
    for query in bing_queries:
        try:
            for record in fetch_bing_query(query, args.days, args.max_per_query):
                if not is_new(record):
                    continue
                if record.pop("needsArticleCheck", False):
                    # Neither the headline nor the summary names the institute: only the article text can show a mention.
                    if article_reads >= MAX_ARTICLE_READS:
                        continue
                    article_reads += 1
                    time.sleep(ARTICLE_PAUSE_SECONDS)
                    text = read_article_text(record["url"])
                    if not text or not qualified_mention(text):
                        continue
                add(record)
        except Exception as exc:
            errors.append({"watch": f"Bing: {query['label']}", "error": str(exc)[:300]})

    total_sources = len(WATCHES) + len(bing_queries)
    if len(errors) == total_sources:
        print(json.dumps({"error": "All news RSS searches failed", "details": errors}, indent=2))
        return 1
    merged = sorted(by_id.values(), key=lambda record: (record.get("date", ""), record.get("title", "")), reverse=True)
    if not args.dry_run:
        OUTPUT_PATH.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        (ROOT / DATA_DIR / "discovery-status.json").write_text(json.dumps({"checkedAt": datetime.now(timezone.utc).isoformat(), "state": "partial" if errors else "success", "newItems": discovered, "failedWatches": len(errors), "totalWatches": total_sources}, indent=2) + "\n", encoding="utf-8")
        history_path = ROOT / DATA_DIR / 'collection-history.json'
        history = json.loads(history_path.read_text(encoding='utf-8')) if history_path.exists() else []
        history.insert(0, {'checkedAt': datetime.now(timezone.utc).isoformat(), 'state': 'partial' if errors else 'success', 'newItems': discovered, 'totalItems': len(merged), 'failedSources': [error['watch'] for error in errors]})
        history_path.write_text(json.dumps(history[:365], ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(
        json.dumps(
            {
                "existing": len(existing),
                "new": discovered,
                "total": len(merged),
                "errors": errors,
                "output": str(OUTPUT_PATH),
                "dryRun": args.dry_run,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
