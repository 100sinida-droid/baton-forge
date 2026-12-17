#!/usr/bin/env python3
"""Seed a demo project in the test Jira site so Baton has something to read.

This only writes to the developer's own free site (shinlab2026.atlassian.net).
"""
import base64
import json
import os
import time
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
        headers={
            "Authorization": AUTH,
            "Accept": "application/json",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request) as response:
            raw = response.read().decode()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as error:
        print("HTTP", error.code, error.read().decode()[:500])
        raise


me = call("GET", "/rest/api/3/myself")
account_id = me["accountId"]
print("user:", me["displayName"], account_id)

# ---------------------------------------------------------------------------
# Project
# ---------------------------------------------------------------------------
PROJECT_KEY = "PAY"
try:
    project = call("GET", f"/rest/api/3/project/{PROJECT_KEY}")
    print("project exists:", project["key"])
except Exception:
    project = call(
        "POST",
        "/rest/api/2/project",
        {
            "key": PROJECT_KEY,
            "name": "Payments Platform",
            "projectTypeKey": "software",
            "projectTemplateKey": "com.pyxis.greenhopper.jira:gh-simplified-agility-kanban",
            "leadAccountId": account_id,
            "description": "Card payments, refunds and payouts.",
        },
    )
    print("project created:", project["key"])

# Dev status ids differ per site, so look the statuses up by name.
statuses = {}
for status in call("GET", "/rest/api/3/status"):
    statuses.setdefault(status["name"].lower(), status["id"])

priorities = {p["name"].lower(): p["id"] for p in call("GET", "/rest/api/3/priority")}
print("statuses:", sorted(statuses))
print("priorities:", sorted(priorities))


def make_issue(spec):
    fields = {
        "project": {"key": PROJECT_KEY},
        "summary": spec["summary"],
        "issuetype": {"name": "Task"},
        "assignee": {"accountId": account_id},
        "description": spec.get("description", ""),
    }
    status_id = statuses.get(spec.get("status", "to do").lower())
    if status_id:
        fields["status"] = {"id": status_id}
    priority_id = priorities.get(spec.get("priority", "medium").lower())
    if priority_id:
        fields["priority"] = {"id": priority_id}
    if spec.get("duedate"):
        fields["duedate"] = spec["duedate"]
    if spec.get("labels"):
        fields["labels"] = spec["labels"]

    created = call("POST", "/rest/api/2/issue", {"fields": fields})
    key = created["key"]
    # Transition to the requested status through the workflow, because the
    # create call ignores "status" on most workflows.
    if spec.get("status") and spec["status"].lower() != "to do":
        transitions = call("GET", f"/rest/api/2/issue/{key}/transitions")["transitions"]
        target = spec["status"].lower()
        for transition in transitions:
            name = transition["to"]["name"].lower()
            if target in name or (target == "in progress" and "progress" in name):
                call("POST", f"/rest/api/2/issue/{key}/transitions", {"transition": {"id": transition["id"]}})
                break
    print("issue:", key, spec["summary"])
    return key


ISSUES = [
    {
        "summary": "Retry failed card authorisations with exponential backoff",
        "status": "In Progress",
        "priority": "High",
        "duedate": "2026-12-19",
        "description": "When the PSP returns a 5xx, we currently fail the payment. Retry three times with exponential backoff, then fall back to the manual queue. See the incident on 2 Dec where 4% of authorisations were dropped.",
        "comments": [
            "Read the incident timeline. The PSP was unavailable for 90 seconds and we dropped every authorisation in that window.",
            "We decided to retry three times with exponential backoff (1s, 4s, 12s) before falling back to the manual queue. A queue based retry was rejected because it doubles the reconciliation work.",
            "Implemented the first two retries. The third retry needs the PSP timeout config from platform team.",
            "Do we need to cap the total retry window at 30 seconds, or is a minute acceptable for the customer?",
        ],
    },
    {
        "summary": "Dedupe webhook events by idempotency key",
        "status": "In Progress",
        "priority": "Highest",
        "duedate": "2026-12-16",
        "description": "The PSP sends the same payment event more than once under network retries, so a single payment can be recorded twice. Dedupe on the idempotency key before writing to the ledger.",
        "comments": [
            "Reproduced twice on staging with a repeated payment.succeeded event for the same charge.",
            "We agreed to dedupe on the idempotency key, not on the charge id, because the charge id is generated by the PSP after the first call.",
            "Dedupe store is on Redis with a 24 hour TTL. That feels short for a retry that lands the next morning.",
        ],
    },
    {
        "summary": "Rotate PSP sandbox keys before the contract renewal",
        "status": "To Do",
        "priority": "High",
        "description": "Sandbox keys expire with the contract on 31 Dec. Rotation needs the new key set from the PSP portal, which only the finance admin can generate.",
        "comments": ["Still blocked on the PSP sandbox keys. Nothing to do from engineering until finance generates the new set."],
    },
    {
        "summary": "Add a circuit breaker for PSP timeouts",
        "status": "To Do",
        "priority": "Medium",
        "description": "Breaker opens after five consecutive timeouts.",
        "comments": [],
    },
    {
        "summary": "Partial refunds on the refund screen",
        "status": "In Review",
        "priority": "High",
        "duedate": "2026-12-18",
        "description": "Support cannot refund part of an order from the admin screen, so they refund the whole order and re-charge. Add an amount field with validation against the captured amount.",
        "comments": [
            "Decision: refunds older than 30 days go to manual review, because the PSP charges a fee on those and finance wants to see them first.",
            "Reviewed with support. They want the amount prefilled with the full capture and an explicit confirm step.",
        ],
    },
    {
        "summary": "Nightly ledger reconciliation job",
        "status": "To Do",
        "priority": "Medium",
        "labels": ["reconciliation"],
        "description": "Compare the PSP settlement file with our ledger every night and open a ticket when the totals differ by more than 1 cent. The settlement file lands at 03:00 KST.",
        "comments": ["Settlement file format changed, so the parser needs the new column order."],
    },
    {
        "summary": "Migrate payouts to PSP API v2",
        "status": "In Progress",
        "priority": "Medium",
        "duedate": "2027-01-15",
        "description": "v1 payouts are deprecated in March 2027. Move to v2 endpoints, keep the same payout schedule and the same status mapping for the operations team.",
        "comments": ["v2 returns a different failure shape, so the error taxonomy work has to land first."],
    },
    {
        "summary": "Error taxonomy for payment failures",
        "status": "To Do",
        "priority": "Low",
        "description": "Right now every failure is 'payment failed'. Operations needs to tell a declined card from a PSP outage without reading logs.",
        "comments": [],
    },
    {
        "summary": "Get PSP production credentials for the new merchant account",
        "status": "To Do",
        "priority": "High",
        "duedate": "2026-12-20",
        "description": "The new merchant account is approved. Production credentials are issued by the PSP onboarding portal and need the signed contract upload.",
        "comments": ["Finance uploaded the contract on 15 Dec. Waiting for the PSP to issue the key set."],
    },
    {
        "summary": "Dashboard for retry and failure metrics",
        "status": "To Do",
        "priority": "Low",
        "description": "Operations wants a daily view of retry success rate, manual queue depth and PSP error mix.",
        "comments": [],
    },
    {
        "summary": "Duplicate charge reported by a customer",
        "status": "In Progress",
        "priority": "Highest",
        "duedate": "2026-12-15",
        "description": "Customer was charged twice for order 88231 on 14 Dec. Refund one charge, then confirm the duplicate came from the webhook duplication path and not from the retry logic.",
        "comments": [
            "Refunded the second charge. Both charges came from the same idempotency key, so this is the webhook duplication path.",
            "We decided to ship the dedupe behind a feature flag today and enable it for the EU tenant first.",
            "Which tenant do we enable second, and who signs off the rollout?",
        ],
    },
    {
        "summary": "Write the refund policy into Confluence",
        "status": "To Do",
        "priority": "Low",
        "description": "The 30 day manual review rule is only in a comment. Move it into the Confluence page the support team actually reads.",
        "comments": [],
    },
]

created = {}
for spec in ISSUES:
    key = make_issue(spec)
    created[spec["summary"]] = key
    for body in spec.get("comments", []):
        call("POST", f"/rest/api/2/issue/{key}/comment", {"body": body})
    time.sleep(0.2)

# ---------------------------------------------------------------------------
# Links: the sandbox key rotation blocks the circuit breaker work, and the
# credentials task blocks the sandbox rotation.
# ---------------------------------------------------------------------------
call(
    "PUT",
    f"/rest/api/2/issue/{created['Add a circuit breaker for PSP timeouts']}",
    {"fields": {"issuelinks": [{"type": {"name": "Blocks"}, "inwardIssue": {"key": created["Rotate PSP sandbox keys before the contract renewal"]}}]}},
)
call(
    "PUT",
    f"/rest/api/2/issue/{created['Rotate PSP sandbox keys before the contract renewal']}",
    {"fields": {"issuelinks": [{"type": {"name": "Blocks"}, "inwardIssue": {"key": created["Get PSP production credentials for the new merchant account"]}}]}},
)
call(
    "PUT",
    f"/rest/api/2/issue/{created['Partial refunds on the refund screen']}",
    {"fields": {"issuelinks": [{"type": {"name": "Blocks"}, "inwardIssue": {"key": created["Migrate payouts to PSP API v2"]}}]}},
)

print("seeded", len(created), "issues")
print(json.dumps(created, indent=1))
