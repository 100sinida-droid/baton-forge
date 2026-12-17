#!/usr/bin/env python3
"""Second pass on the demo data: move issues into the right statuses and add
the blocking links (the create call cannot set workflow status or issue links)."""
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
    try:
        with urllib.request.urlopen(request) as response:
            raw = response.read().decode()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as error:
        print("HTTP", error.code, method, path, error.read().decode()[:300])
        return None


TARGET = {
    "PAY-1": "진행 중",
    "PAY-2": "진행 중",
    "PAY-5": "검토 중",
    "PAY-7": "진행 중",
    "PAY-11": "진행 중",
}

for key, wanted in TARGET.items():
    transitions = call("GET", f"/rest/api/2/issue/{key}/transitions") or {}
    for transition in transitions.get("transitions", []):
        if transition["to"]["name"] == wanted:
            call("POST", f"/rest/api/2/issue/{key}/transitions", {"transition": {"id": transition["id"]}})
            print(key, "->", wanted)
            break
    else:
        print(key, "no transition to", wanted, [t["to"]["name"] for t in transitions.get("transitions", [])])

LINKS = [
    # outwardBlocks version: PAY-3 blocks PAY-4
    ("PAY-3", "PAY-4"),
    ("PAY-9", "PAY-3"),
    ("PAY-5", "PAY-7"),
]
for outward, inward in LINKS:
    result = call(
        "POST",
        "/rest/api/3/issueLink",
        {"type": {"name": "Blocks"}, "outwardIssue": {"key": outward}, "inwardIssue": {"key": inward}},
    )
    print("link", outward, "blocks", inward, "ok" if result is not None else "failed")
