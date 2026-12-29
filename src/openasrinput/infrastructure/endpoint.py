"""Scope retained credentials to the actual HTTP service."""

from urllib.parse import urlsplit


def same_origin(first, second):
    def origin(url):
        if not isinstance(url, str) or "\\" in url:
            return None
        parsed = urlsplit(url.strip())
        if not parsed.hostname or parsed.scheme not in {"http", "https"}:
            return None
        default = 443 if parsed.scheme == "https" else 80
        return parsed.scheme, parsed.hostname, default if parsed.port is None else parsed.port

    left = origin(first)
    return left is not None and left == origin(second)
