# Privacy policy — Baton

Baton is an Atlassian Forge app that runs entirely on Atlassian's platform.

## What Baton reads

When a user opens Baton, the app reads Jira data on that user's behalf using the
Atlassian Forge `asUser()` API: the issues assigned to the person whose handover
is being prepared (summary, status, priority, due date, description, issue
links), the comments on those issues, and the display names of the people in
them.

## Where the data goes

Nowhere outside Atlassian. Baton has no external servers, makes no outbound
network requests, and writes nothing to app storage. The analysis runs inside the
Forge function and the result is returned to the page that asked for it.

If the user presses **Save as Jira issue**, Baton creates one Jira issue in the
project the user chose, containing the handover brief. That issue lives in the
customer's own Jira site under the customer's own data policies.

## What is stored

Nothing. Baton does not persist personal data, does not use cookies of its own,
and does not send analytics.

## Permissions

Baton requests `read:jira-work`, `write:jira-work` (only to create the handover
issue when asked) and `read:jira-user` (to list people in the picker). Jira's own
permission model then decides what each user can see through the app.

## Contact

Open an issue at https://github.com/100sinida-droid/baton-forge/issues.
