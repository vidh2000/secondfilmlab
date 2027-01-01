"""Public-source visual search and capture. No cookies, browser account or API keys."""
import base64
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlencode, urljoin, urlsplit

from bs4 import BeautifulSoup

sys.path.insert(0, str(Path(__file__).parent))
from source import download, paper_url


def inline(url, limit=2**20):
    try:
        data, _, mime = download(url, limit)
        if mime in ("image/jpeg", "image/png", "image/webp", "image/gif"):
            return "data:" + mime + ";base64," + base64.b64encode(data).decode()
    except (OSError, ValueError):
        pass
    return ""


def photos(query):
    params = urlencode(dict(q=query, license="cc0,pdm,by", page_size=8, mature="false"))
    data = json.loads(download("https://api.openverse.org/v1/images/?" + params)[0])
    for item in data["results"]:
        if item["license"] not in ("cc0", "pdm", "by") or item.get("mature"):
            continue
        licence = {"cc0": "CC0", "pdm": "Public Domain Mark", "by": "CC BY"}[item["license"]]
        yield dict(name=item["title"] or query, source="Openverse · " + item["source"],
                   url=item["foreign_landing_url"], author=item["creator"],
                   licence=(licence + " " + (item["license_version"] or "")).strip(),
                   licenceUrl=item["license_url"], download=item["url"], thumb=item["thumbnail"])


def commons(query, video):
    params = dict(action="query", format="json", formatversion=2, prop="videoinfo" if video else "imageinfo")
    prefix = "vi" if video else "ii"
    params[prefix + "prop"] = "url|size|mime|extmetadata" + ("|metadata" if video else "")
    params[prefix + "urlwidth"] = 500
    params[prefix + "extmetadatafilter"] = "Artist|LicenseShortName|LicenseUrl|Restrictions"

    def pages(**filters):
        url = "https://commons.wikimedia.org/w/api.php?" + urlencode({**params, **filters})
        return json.loads(download(url)[0]).get("query", {}).get("pages", [])

    # Category lookups work even when Commons full-text search is overloaded.
    category = ("Videos of " + query if video else query[0].upper() + query[1:])
    hits = pages(generator="categorymembers", gcmtitle="Category:" + category, gcmtype="file", gcmlimit=30)
    for attempt in range(2):
        if attempt:
            term = query + (" filetype:video" if video else " filetype:bitmap")
            hits = pages(generator="search", gsrsearch=term, gsrnamespace=6, gsrlimit=25)
        found = 0
        for page in hits:
            info = page.get(params["prop"], [{}])[0]
            if not info.get("thumburl") or info["size"] > 64 * 1024**2:
                continue
            if video:
                # Require explicit stream metadata. Verify again with FFprobe on import.
                metadata = {m["name"]: m["value"] for m in info.get("metadata", [])}
                streams = metadata.get("streams", [])
                if "audio" in metadata or not (metadata.get("video") or streams):
                    continue
                if streams and any(not any(t["name"] == "type" and t["value"] == "Theora"
                                           for t in s["value"]) for s in streams):
                    continue
                if info["mime"] not in ("video/ogg", "video/webm", "application/ogg"):
                    continue
            elif info["mime"] not in ("image/jpeg", "image/png", "image/webp"):
                continue
            meta = info.get("extmetadata", {})
            licence = meta.get("LicenseShortName", {}).get("value", "")
            if not re.fullmatch(r"Public domain|CC0(?: 1\.0)?|CC BY [1-4]\.[05]", licence) or meta.get("Restrictions", {}).get("value"):
                continue
            author = meta.get("Artist", {}).get("value", "")
            if "<" in author:
                author = BeautifulSoup(author, "html.parser").get_text(" ", strip=True)
            yield dict(name=page["title"][5:], source="Wikimedia Commons", url=info["descriptionurl"],
                       author=author[:600], licence=licence, licenceUrl=meta.get("LicenseUrl", {}).get("value"),
                       download=info["url"], thumb=info["thumburl"], video=video)
            found += 1
            if found >= 6:
                break
        if found:
            break


def search(query, video):
    if not query:
        raise ValueError("Enter a search term.")
    items = []
    if not video:
        try:
            items = list(photos(query))
        except (ValueError, OSError, KeyError):
            pass
    if not items:
        items = list(commons(query, video))

    def preview(item):
        url = item.pop("thumb")
        item["preview"] = inline(url)
        if not item["preview"] and "thumb.wikimedia.org" in url:
            item["preview"] = inline(url.replace("thumb.wikimedia.org", "upload.wikimedia.org"))
        if not item["preview"] and not video:
            item["preview"] = inline(item["download"], 3 * 2**20)

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(preview, items))
    return items


def webpage(data, url, dest):
    # Preserve public layout and imagery, with no live page requests in Electron.
    soup = BeautifulSoup(data, "html.parser")
    title = soup.title.get_text(strip=True) if soup.title else url
    if title.lower().startswith(("just a moment", "access denied", "attention required")):
        raise ValueError("This page requires interactive access.")
    for tag in soup.select("script, iframe, frame, embed, object, meta, base, audio, video, source, noscript"):
        tag.decompose()

    def embed(tag):
        if tag.name == "img":
            tag.attrs.pop("srcset", None)
            tag.attrs.pop("loading", None)
            src = tag.get("src", "")
            if not src.startswith("data:"):
                tag["src"] = inline(urljoin(url, src))
        elif tag.name == "link" and "stylesheet" in tag.get("rel", []):
            try:
                css, _, mime = download(urljoin(url, tag["href"]), 2**20)
                if mime == "text/css":
                    tag["href"] = "data:text/css;base64," + base64.b64encode(css).decode()
            except (KeyError, ValueError, OSError):
                pass

    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(embed, soup.select("link[rel~=stylesheet]")[:6] + soup.select("img[src]")[:12]))
    dest.write_bytes(soup.encode("utf-8"))
    return dict(name=title[:180], url=url, source="Web capture", html=True)


def resolve(job):
    kind = job["kind"]
    query = job["query"].strip()
    if kind in ("image", "video"):
        return search(query, kind == "video")
    dest = Path(job["dest"])
    if kind == "page":
        import pymupdf
        if job.get("pdf"):
            pdf = pymupdf.open(job["pdf"])
            url = None
        else:
            data, url, _ = download(paper_url(query))
            pdf = pymupdf.open(stream=data, filetype="pdf")
        with pdf:
            page = pdf[job["page"] - 1]
            scale = min(3, 2800 / max(page.rect.width, page.rect.height))
            dest.write_bytes(page.get_pixmap(matrix=pymupdf.Matrix(scale, scale)).tobytes("png"))
            return dict(name=pdf.metadata.get("title") or "PDF", source="PDF", page=job["page"], url=url, ext="png")
    data, url, mime = download(query)
    if mime in ("text/html", "application/xhtml+xml") and kind == "url":
        return webpage(data, url, dest)
    ext = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/ogg": "ogv",
           "application/ogg": "ogv", "video/webm": "webm", "video/mp4": "mp4"}.get(mime)
    if not ext:
        raise ValueError("Expected a public webpage, JPEG, PNG, WebP or silent video. Use PDF mode for papers.")
    dest.write_bytes(data)
    return dict(name=unquote(urlsplit(url).path.split("/")[-1]), url=url, ext=ext,
                source=urlsplit(url).hostname, video=ext in ("ogv", "webm", "mp4"))


if __name__ == "__main__":
    try:
        print(json.dumps(resolve(json.load(sys.stdin))))
    except Exception as error:
        sys.exit(str(error))
