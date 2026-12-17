#!/usr/bin/env python3
"""Rewrite the demo issue links so the dependency direction reads sensibly."""
import base64
import json
import os
import urllib.request

SITE = os.environ.get("JIRA_SITE", "https://shinlab2026.atlassian.net")
EMAIL = os.environ.get("JIRA_EMAIL", "100sinida@gmail.com")
TOKEN = os.environ["ATLASSIAN_API_TOKEN"]
AUTH = "Basic " + base64.b64encode(f"{EMAIL}:{TOKEN}".encode()).decode()


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(
        f"{SITE}{path}",
        data=data,
        method=method,
        headers={"Authorization": AUTH, "Accept": "application/json", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request) as response:
        raw = response.read().decode()
        return json.loads(raw) if raw else {}


seen = set()
for key in ["PAY-3", "PAY-4", "PAY-5", "PAY-7", "PAY-9", "PAY-1", "PAY-8"]:
    data = call("GET", f"/rest/api/3/issue/{key}?fields=issuelinks")
    for link in data["fields"]["issuelinks"]:
        if link["id"] in seen:
            continue
        seen.add(link["id"])
        call("DELETE", f"/rest/api/3/issueLink/{link['id']}")
        print("deleted link", link["id"])

# Empirically, the issue that is blocked goes in outwardIssue.
LINKS = [
    ("PAY-3", "PAY-9"),  # sandbox key rotation is blocked by production credentials
    ("PAY-7", "PAY-8"),  # payout v2 migration is blocked by the error taxonomy
    ("PAY-4", "PAY-1"),  # circuit breaker is blocked by the retry implementation
]
for blocked, blocker in LINKS:
    call(
        "POST",
        "/rest/api/3/issueLink",
        {"type": {"name": "Blocks"}, "outwardIssue": {"key": blocked}, "inwardIssue": {"key": blocker}},
    )
    print(f"{blocked} is blocked by {blocker}")

for key in ["PAY-3", "PAY-7", "PAY-4"]:
    data = call("GET", f"/rest/api/3/issue/{key}?fields=issuelinks")
    for link in data["fields"]["issuelinks"]:
        other = (link.get("inwardIssue") or link.get("outwardIssue") or {}).get("key")
        side = "inwardIssue" if link.get("inwardIssue") else "outwardIssue"
        print(f"check {key}: {side} -> {other}")
