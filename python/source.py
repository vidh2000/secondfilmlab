"""Extract text from a user-selected PDF or a public, unauthenticated URL."""
import http.client
import ipaddress
import json
from pathlib import Path
import re
import socket
import ssl
import sys
from urllib.parse import quote, urljoin, urlsplit

LIMIT = 64 * 1024 * 1024


def paper_url(value):
    value = re.sub(r"^doi:\s*", "", value.strip(), flags=re.I)
    if re.match(r"10\.\d{4,9}/", value):
        return "https://doi.org/" + value
    match = re.fullmatch(r"(?:arxiv:\s*|(?:https?://)?(?:www\.)?arxiv.org/(?:abs|pdf)/)([\w./-]+)(?:[?#].*)?", value, re.I)
    if match:
        return "https://arxiv.org/pdf/" + match[1].removesuffix(".pdf")
    return value if "://" in value else "https://" + value


def download(url, limit=LIMIT):
    for _ in range(7):
        parts = urlsplit(url)
        host = parts.hostname
        https = parts.scheme == "https"
        port = 443 if https else 80
        if not host or parts.scheme not in ("http", "https") or parts.username is not None or parts.port not in (None, port):
            raise ValueError("Enter a public HTTP or HTTPS article URL.")
        # Connect to the checked address itself, including after each redirect.
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        for family, kind, proto, _, address in addresses:
            ip = ipaddress.ip_address(address[0])
            if not ip.is_global or ip.is_multicast:
                raise ValueError("Only public websites are supported.")
        connection = http.client.HTTPConnection(host, port, timeout=18)
        try:
            for family, kind, proto, _, address in addresses:
                try:
                    sock = socket.socket(family, kind, proto)
                    sock.settimeout(15)
                    sock.connect(address)
                    break
                except OSError:
                    sock.close()
            else:
                raise ValueError("Cannot connect to the website.")
            connection.sock = sock
            if https:
                connection.sock = ssl.create_default_context().wrap_socket(sock, server_hostname=host)
            target = quote(parts.path or "/", safe="/%:@-_.~!$&'()*+,;=")
            if parts.query:
                target += "?" + quote(parts.query, safe="/%:@-_.~!$&'()*+,;=?")
            connection.request("GET", target, headers={"User-Agent": "secondfilmlab/0.1 (personal desktop editor)"})
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308) and response.getheader("Location"):
                url = paper_url(urljoin(url, response.getheader("Location")))
                continue
            if response.status != 200:
                raise ValueError(f"Website returned HTTP {response.status}.")
            data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError(f"Source exceeds {limit // 1024**2} MB.")
            return data, url, response.headers.get_content_type()
        finally:
            connection.close()
    raise ValueError("Too many redirects.")


def extract(kind, value, dest):
    if kind == "pdf":
        path = Path(value)
        if path.stat().st_size > LIMIT:
            raise ValueError("Source exceeds 64 MB.")
        data, url, mime = path.read_bytes(), None, "application/pdf"
    else:
        data, url, mime = download(paper_url(value))

    pages = None
    if b"%PDF-" in data[:1024]:
        import pymupdf
        with pymupdf.open(stream=data, filetype="pdf") as pdf:
            if pdf.needs_pass:
                raise ValueError("This PDF needs a password.")
            title = pdf.metadata.get("title")
            pages = len(pdf)
            blocks = []
            for page in pdf:
                body = page.get_text(sort=True).strip()
                if body:
                    blocks.append(f"[Page {page.number + 1}]\n{body}")
            text = "\n\n".join(blocks)
        if text:
            with dest.with_suffix(".pdf").open("xb") as file:
                file.write(data)
    elif mime in ("text/html", "application/xhtml+xml", "text/plain"):
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(data, "html.parser")
        title = soup.title.get_text(strip=True) if soup.title else None
        for tag in soup.select("script, style, nav, footer, form, noscript, iframe, svg"):
            tag.decompose()
        body = soup.find("article") or soup.find("main") or soup.body or soup
        text = body.get_text(" ", strip=True)
        if (title or "").lower().startswith(("just a moment", "access denied", "attention required")):
            raise ValueError("Website requires interactive access.")
    else:
        raise ValueError("Expected a PDF or a readable article.")
    if not text:
        raise ValueError("No readable text. Scanned documents need a text layer.")
    title = title or url or Path(value).name
    with dest.with_suffix(".txt").open("x", encoding="utf-8", newline="\n") as file:
        file.write(text)
    return {"title": title.strip()[:300], "url": url, "pages": pages, "characters": len(text)}


if __name__ == "__main__":
    try:
        result = extract(sys.argv[1], sys.argv[2], Path(sys.argv[3]))
        print(json.dumps({k: v for k, v in result.items() if v is not None}))
    except Exception as error:
        sys.exit(str(error))
