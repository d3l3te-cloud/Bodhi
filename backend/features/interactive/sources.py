"""Multi-source verified factual grounding & real educational images for Bodhi Tutor.

Concurrently queries multiple open, reputable, HTTPS-only sources:
  1. Wikipedia API (encyclopedic overview)
  2. Wikibooks API (open textbook step-by-step explanations)
  3. OpenAlex API (peer-reviewed academic abstracts & scholarly citations)
  4. DuckDuckGo Instant Answer API (authoritative definitions & external web URLs)
  5. Wikimedia Commons API (real verified educational diagrams, strictly filtered)

Zero hallucinated URLs, zero broken images, zero CAPTCHAs.
"""
from __future__ import annotations

import asyncio
import logging
import re
from typing import Any, Optional
from urllib.parse import quote

import httpx

logger = logging.getLogger("bodhi.tutor.sources")

USER_AGENT = "BodhiLearningPlatform/1.0 (https://github.com/d3l3te-cloud/Bodhi; educational tutor)"
_SKIP_WORDS = (
    "logo", "icon", "flag", "stamp", "coin", "coat of arms", "coat_of_arms",
    "signature", "autograph", "seal of", "emblem", "banner", "commons-logo",
    "wikibooks", "wikipedia", "disambig", "edit-clear", "ambox", "padlock",
    "question book", "nuvola", "crystal clear", "gnome-", "silk ", "pictogram",
)
_ALLOWED_MIMES = {"image/png", "image/jpeg", "image/webp", "image/svg+xml"}


def _clean_search_topic(topic: str) -> str:
    s = re.sub(
        r"^(?:please\s+)?(?:explain|teach(?:\s+me)?|what\s+(?:is|are)|how\s+(?:does|do|to)|tell\s+me\s+about|describe|define|show\s+me|learn\s+about|basics\s+of|introduction\s+to)\s+",
        "",
        (topic or "").strip(),
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"\s+(?:works?|work|simply|briefly|easily|step\s+by\s+step|in\s+hindi|in\s+bengali|in\s+bangla|in\s+tamil|in\s+telugu|in\s+english|with\s+slides|with\s+examples?)[?.!]*$",
        "",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"^(?:a|an|the|how)\s+", "", s, flags=re.IGNORECASE).strip(" ?.!,")
    return s[:120] or (topic or "").strip()[:120]


def _strip_html(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text or "")).strip()


def _reconstruct_openalex_abstract(inv_index: Any) -> str:
    if not isinstance(inv_index, dict) or not inv_index:
        return ""
    pos_map: list[tuple[int, str]] = []
    for word, positions in inv_index.items():
        if isinstance(positions, list):
            for p in positions[:6]:
                if isinstance(p, int) and 0 <= p < 400:
                    pos_map.append((p, str(word)))
    pos_map.sort(key=lambda x: x[0])
    return " ".join(w for _, w in pos_map)[:900].strip()


async def _fetch_wikipedia(client: httpx.AsyncClient, query: str) -> Optional[dict[str, Any]]:
    try:
        s_resp = await client.get(
            "https://en.wikipedia.org/w/api.php",
            params={"action": "query", "list": "search", "srsearch": query, "srlimit": 2, "format": "json"},
        )
        if s_resp.status_code != 200:
            return None
        hits = (s_resp.json().get("query") or {}).get("search") or []
        if not hits:
            return None
        best_title = str(hits[0].get("title") or "").strip()
        if not best_title:
            return None

        sum_resp = await client.get(
            f"https://en.wikipedia.org/api/rest_v1/page/summary/{quote(best_title.replace(' ', '_'), safe='')}"
        )
        if sum_resp.status_code != 200:
            return None
        data = sum_resp.json()
        if data.get("type") == "disambiguation":
            return None

        extract = str(data.get("extract") or "").strip()
        page_url = str(((data.get("content_urls") or {}).get("desktop") or {}).get("page") or "")
        if not page_url.startswith("https://"):
            page_url = f"https://en.wikipedia.org/wiki/{quote(best_title.replace(' ', '_'), safe='')}"

        long_extract = extract
        try:
            ex_resp = await client.get(
                "https://en.wikipedia.org/w/api.php",
                params={"action": "query", "prop": "extracts", "exintro": 1, "explaintext": 1, "titles": best_title, "format": "json"},
            )
            if ex_resp.status_code == 200:
                for page in ((ex_resp.json().get("query") or {}).get("pages") or {}).values():
                    ext = str(page.get("extract") or "").strip()
                    if len(ext) > len(long_extract):
                        long_extract = ext[:2200]
                        break
        except Exception:
            pass

        if not long_extract:
            return None
        return {
            "title": best_title,
            "url": page_url,
            "source": "Wikipedia",
            "snippet": long_extract[:2200],
        }
    except Exception as exc:
        logger.info("Wikipedia lookup skipped for '%s': %s", query, exc)
        return None


async def _fetch_wikibooks(client: httpx.AsyncClient, query: str) -> Optional[dict[str, Any]]:
    try:
        s_resp = await client.get(
            "https://en.wikibooks.org/w/api.php",
            params={"action": "query", "list": "search", "srsearch": query, "srlimit": 2, "format": "json"},
        )
        if s_resp.status_code != 200:
            return None
        hits = (s_resp.json().get("query") or {}).get("search") or []
        if not hits:
            return None
        title = str(hits[0].get("title") or "").strip()
        snippet = _strip_html(str(hits[0].get("snippet") or ""))
        if not title or len(snippet) < 40:
            return None
        page_url = f"https://en.wikibooks.org/wiki/{quote(title.replace(' ', '_'), safe='')}"
        return {
            "title": title,
            "url": page_url,
            "source": "Wikibooks",
            "snippet": snippet[:700],
        }
    except Exception as exc:
        logger.info("Wikibooks lookup skipped for '%s': %s", query, exc)
        return None


async def _fetch_duckduckgo(client: httpx.AsyncClient, query: str) -> Optional[dict[str, Any]]:
    try:
        resp = await client.get(
            "https://api.duckduckgo.com/",
            params={"q": query, "format": "json", "no_html": "1", "skip_disambig": "1"},
        )
        if resp.status_code != 200:
            return None
        d = resp.json()
        abstract = str(d.get("AbstractText") or "").strip()
        url = str(d.get("AbstractURL") or "").strip()
        src_name = str(d.get("AbstractSource") or "Web Reference").strip()
        heading = str(d.get("Heading") or query).strip()
        # Avoid duplicating Wikipedia if DDG returned Wikipedia verbatim
        if not abstract or len(abstract) < 60 or not url.startswith("https://"):
            return None
        if "wikipedia.org" in url.lower():
            return None
        return {
            "title": heading,
            "url": url,
            "source": src_name,
            "snippet": abstract[:900],
        }
    except Exception as exc:
        logger.info("DuckDuckGo Instant Answer skipped for '%s': %s", query, exc)
        return None


async def _fetch_openalex(client: httpx.AsyncClient, query: str) -> Optional[dict[str, Any]]:
    q_words = [w for w in re.findall(r"[a-z0-9]+", query.lower()) if len(w) >= 3]
    if not q_words:
        return None
    try:
        # Use OpenAlex's default relevance ranking (NOT cited_by_count!) and verify title relevance
        resp = await client.get(
            "https://api.openalex.org/works",
            params={"search": query, "per-page": "5"},
        )
        if resp.status_code != 200:
            return None
        results = resp.json().get("results") or []
        for w in results:
            title = str(w.get("title") or "").strip()
            abs_text = _reconstruct_openalex_abstract(w.get("abstract_inverted_index"))
            if not title or len(abs_text) < 80:
                continue
            low_title = title.lower()
            hits = sum(1 for kw in q_words if kw in low_title)
            if hits < len(q_words) and (len(q_words) == 1 or hits < max(2, len(q_words) - 1)):
                continue
            doi = str(w.get("doi") or "").strip()
            landing = str(((w.get("primary_location") or {}).get("landing_page_url") or ""))
            url = doi if doi.startswith("https://") else (landing if landing.startswith("https://") else "")
            if not url:
                continue
            year = w.get("publication_year")
            label = f"OpenAlex ({year})" if year else "OpenAlex"
            return {
                "title": title[:120],
                "url": url,
                "source": label,
                "snippet": abs_text[:850],
            }
        return None
    except Exception as exc:
        logger.info("OpenAlex lookup skipped for '%s': %s", query, exc)
        return None


async def fetch_verified_sources(topic: str) -> dict[str, Any]:
    """Gather verified context concurrently from Wikipedia, Wikibooks, OpenAlex & DuckDuckGo."""
    query = _clean_search_topic(topic)
    if not query:
        return {"sources": [], "combined_context": "", "primary_title": topic}

    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    async with httpx.AsyncClient(timeout=6.5, follow_redirects=True, headers=headers) as client:
        raw_results = await asyncio.gather(
            _fetch_wikipedia(client, query),
            _fetch_wikibooks(client, query),
            _fetch_duckduckgo(client, query),
            _fetch_openalex(client, query),
            return_exceptions=True,
        )

    sources: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    context_blocks: list[str] = []
    for item in raw_results:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url.startswith("https://") or url in seen_urls:
            continue
        seen_urls.add(url)
        snippet = str(item.get("snippet") or "").strip()
        src = str(item.get("source") or "Reference").strip()
        title = str(item.get("title") or query).strip()
        sources.append({"title": title, "url": url, "source": src})
        if snippet:
            context_blocks.append(f"[{src} — {title}]\n{snippet}")

    primary_title = sources[0]["title"] if sources else query
    return {
        "sources": sources,
        "combined_context": "\n\n".join(context_blocks)[:4200],
        "primary_title": primary_title,
    }


async def fetch_verified_context(topic: str) -> dict[str, Any]:
    """Backward-compatible wrapper returning combined multi-source context."""
    res = await fetch_verified_sources(topic)
    first = (res.get("sources") or [{}])[0]
    return {
        "title": res.get("primary_title", topic),
        "extract": res.get("combined_context", ""),
        "url": first.get("url", ""),
        "source": first.get("source", "Verified Sources"),
        "sources": res.get("sources") or [],
    }


async def fetch_verified_image(
    query: str,
    topic: str = "",
    used_urls: Optional[set[str]] = None,
) -> Optional[dict[str, str]]:
    """Fetch a single real, verified Wikimedia Commons educational diagram/photo.

    Returns None when no high-confidence match exists (better no image than a wrong image!).
    """
    raw_q = (query or "").strip()
    if not raw_q or len(raw_q) < 3:
        return None
    used = used_urls if used_urls is not None else set()
    low_topic = (topic or "").lower()
    allow_map_flag = any(k in raw_q.lower() or k in low_topic for k in ("map", "flag", "country", "continent", "geography"))

    q_words = [
        w for w in re.findall(r"[a-z0-9]+", raw_q.lower())
        if len(w) >= 3 and w not in {"diagram", "image", "photo", "illustration", "showing", "with", "and", "the", "for"}
    ]
    if not q_words:
        return None

    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=7.0, follow_redirects=True, headers=headers) as client:
            resp = await client.get(
                "https://commons.wikimedia.org/w/api.php",
                params={
                    "action": "query",
                    "generator": "search",
                    "gsrsearch": f"{raw_q} filetype:bitmap|drawing",
                    "gsrnamespace": 6,
                    "gsrlimit": 10,
                    "prop": "imageinfo",
                    "iiprop": "url|size|mime|extmetadata",
                    "iiurlwidth": 960,
                    "format": "json",
                },
            )
            if resp.status_code != 200:
                return None
            pages = list(((resp.json().get("query") or {}).get("pages") or {}).values())
            if not pages:
                return None

            best: Optional[tuple[int, dict[str, str]]] = None
            for page in pages:
                title = str(page.get("title") or "")
                low_t = title.lower()
                if any(sw in low_t for sw in _SKIP_WORDS):
                    continue
                if not allow_map_flag and ("flag_of_" in low_t or "flag of " in low_t):
                    continue
                infos = page.get("imageinfo") or []
                if not infos:
                    continue
                ii = infos[0]
                mime = str(ii.get("mime") or "").lower()
                if mime not in _ALLOWED_MIMES:
                    continue

                url = str(ii.get("thumburl") or ii.get("url") or "")
                if not url.startswith("https://upload.wikimedia.org/") or url in used:
                    continue
                if url.lower().endswith(".svg") and str(ii.get("thumburl") or "").startswith("https://"):
                    url = str(ii["thumburl"])

                w = int(ii.get("thumbwidth") or ii.get("width") or 0)
                h = int(ii.get("thumbheight") or ii.get("height") or 0)
                if w < 360 or h < 180:
                    continue
                ratio = w / max(1, h)
                if ratio < 0.55 or ratio > 2.8:
                    continue

                extmeta = ii.get("extmetadata") or {}
                desc = _strip_html(str((extmeta.get("ImageDescription") or {}).get("value") or ""))[:140]
                artist = _strip_html(str((extmeta.get("Artist") or {}).get("value") or ""))[:60]
                desc_url = str(ii.get("descriptionurl") or "")
                hay = f"{title} {desc}".lower()

                score = sum(3 if w in low_t else (1 if w in hay else 0) for w in q_words)
                if score < 3 and len(q_words) >= 2:
                    continue
                if score == 0:
                    continue
                if mime == "image/svg+xml" or "diagram" in low_t or "schematic" in low_t:
                    score += 2
                if 1.1 <= ratio <= 2.0:
                    score += 1

                caption = desc or re.sub(r"^File:", "", title).rsplit(".", 1)[0].replace("_", " ")
                cand = {
                    "url": url,
                    "caption": caption[:140],
                    "source": "Wikimedia Commons",
                    "source_url": desc_url if desc_url.startswith("https://") else "https://commons.wikimedia.org/",
                    "credit": artist,
                }
                if best is None or score > best[0]:
                    best = (score, cand)

            if best:
                used.add(best[1]["url"])
                return best[1]
            return None
    except Exception as exc:
        logger.info("Wikimedia image lookup skipped for '%s': %s", raw_q, exc)
        return None
