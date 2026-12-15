#!/usr/bin/env python3
"""Verify a deployed release using a dedicated ordinary account."""

import argparse
import http.cookiejar
import json
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def smoke(origin, email, password):
    client = urllib.request.build_opener(
        NoRedirect(), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )

    def request(method, path, expected=200, payload=None):
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        headers = {
            "Origin": origin,
            "User-Agent": "noted-release-smoke/1.0",
            "X-Noted-Request": "1",
        }
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(origin + path, data, headers, method=method)
        try:
            with client.open(req, timeout=15) as response:
                if response.status != expected:
                    raise ValueError(f"{method} {path} returned HTTP {response.status}, expected {expected}")
                body = response.read(1_048_577)
                if len(body) > 1_048_576:
                    raise ValueError(f"{method} {path} exceeded the smoke test response limit")
                return json.loads(body) if body else None
        except urllib.error.HTTPError as exc:
            if exc.code != expected:
                raise ValueError(f"{method} {path} returned HTTP {exc.code}, expected {expected}") from None
            return None

    for health in ("/healthz", "/readyz"):
        if request("GET", health) != {"ok": True}:
            raise ValueError(f"Unexpected response from {health}")
    request("GET", "/api/v1/notes", expected=401)
    request("GET", "/api/v1/search/diagnostics", expected=401)
    request("POST", "/api/v1/auth/login", payload={"email": email, "password": password})
    note_id = str(uuid.uuid4())
    note_path = "/api/v1/notes/" + note_id
    device = str(uuid.uuid4())
    revision = None
    search_path = "/api/v1/search?" + urllib.parse.urlencode({"q": note_id})
    try:
        identity = request("GET", "/api/v1/auth/me")
        if identity["email"] != email:
            raise ValueError("The session does not match the release smoke account")
        body = "Durable Markdown **release smoke fixture**."
        write = request("POST", "/api/v1/sync", payload={
            "device": device,
            "mutation": {
                "id": str(uuid.uuid4()), "kind": "notes", "recordId": note_id, "base": 0,
                "data": {"title": "Release smoke " + note_id, "body": body, "state": "active"},
            },
        })
        if write["status"] != "applied":
            raise ValueError("Sync did not apply the smoke fixture")
        revision = write["record"]["revision"]
        read = request("GET", note_path)
        if read["revision"] != revision or read["data"]["body"] != body:
            raise ValueError("Persisted note content or revision did not match the fixture")
        hits = request("GET", search_path)
        if not any(hit["id"] == note_id and hit["revision"] == revision for hit in hits):
            raise ValueError("Search did not find the committed fixture")
        diagnostics = request("GET", "/api/v1/search/diagnostics")
        if diagnostics["status"] != "ready" or diagnostics["documents"] < 1:
            raise ValueError("The smoke account search index is unavailable")
        if request("GET", note_path + "/share")["enabled"]:
            raise ValueError("The new smoke note is unexpectedly public")
    finally:
        try:
            if revision is not None:
                removed = request("DELETE", note_path, payload={"base": revision})
                if not removed["deleted"]:
                    raise ValueError("The release smoke fixture was not removed")
                request("GET", note_path, expected=404)
                if any(hit["id"] == note_id for hit in request("GET", search_path)):
                    raise ValueError("Search still returns the removed fixture")
        finally:
            request("POST", "/api/v1/auth/logout", expected=204)
    request("GET", "/api/v1/auth/me", expected=401)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="the HTTPS application origin, or HTTP on loopback")
    parser.add_argument("email", help="email of the dedicated release smoke account")
    args = parser.parse_args()
    parsed = urllib.parse.urlsplit(args.origin)
    secure_origin = parsed.scheme == "https" or (
        parsed.scheme == "http" and parsed.hostname in ("localhost", "127.0.0.1", "::1")
    )
    if not secure_origin or not parsed.hostname or parsed.username or parsed.password or (
        parsed.path not in ("", "/") or parsed.query or parsed.fragment
    ):
        parser.error("expected an HTTPS or loopback origin without credentials, path, or query")
    if sys.stdin.isatty():
        parser.error("supply the account password through redirected stdin")
    password = sys.stdin.read(131).removesuffix("\n").removesuffix("\r")
    if not 12 <= len(password.encode("utf-8")) <= 128:
        parser.error("expected a valid account password on stdin")
    try:
        smoke(args.origin.rstrip("/"), args.email.strip().lower(), password)
    except (ValueError, urllib.error.URLError, TimeoutError, KeyError) as exc:
        print("Release smoke failed:", exc, file=sys.stderr)
        return 1
    print("Readiness, authentication, note sync, search, isolation, cleanup, and logout checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
