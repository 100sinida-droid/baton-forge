/**
 * jira.js
 *
 * Everything Baton reads from or writes to Jira goes through here, so the
 * resolvers, the Rovo actions and the MCP tools share one implementation and one
 * set of limits.
 *
 * All requests run as the invoking user (`asUser`). That means Jira's own
 * permission model decides what Baton can see: if a teammate cannot open an
 * issue in the browser, Baton cannot leak it into a handover brief either.
 */

import api, { route } from '@forge/api';
import { adfToText } from './adf';

const JSON_HEADERS = {
  Accept: 'application/json',
  'Content-Type': 'application/json'
};

/** Issues Baton will analyse in one brief. Keeps a run inside the function's time budget. */
export const MAX_ISSUES = 100;

/** Issues whose comments Baton reads. Comments are the expensive call, so we cap them. */
export const MAX_COMMENT_ISSUES = 14;

/** Comments read per issue. */
export const MAX_COMMENTS_PER_ISSUE = 50;

const ISSUE_FIELDS = [
  'summary',
  'status',
  'priority',
  'issuetype',
  'assignee',
  'reporter',
  'duedate',
  'updated',
  'created',
  'labels',
  'description',
  'issuelinks'
];

async function jiraFetch(path, init = {}) {
  const response = await api.asUser().requestJira(path, init);
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Jira ${init.method || 'GET'} ${path} failed: ${response.status} ${body.slice(0, 200)}`);
  }
  return response.json();
}

/** The person using the app. Used when no assignee is given. */
export async function getMyself() {
  return jiraFetch(route`/rest/api/3/myself`);
}

/**
 * People who can be assigned work on this site, for the picker on the global
 * page. Jira's own endpoint already respects "browse users" permission.
 */
export async function searchAssignableUsers(query = '', limit = 25) {
  // Jira's assignable-user search refuses an empty query (it wants a query, an
  // issue or a project), so an empty search lists the site's users instead. The
  // picker then filters as the person types.
  const users = query
    ? await jiraFetch(
        route`/rest/api/3/user/assignable/search?query=${encodeURIComponent(query)}&maxResults=${limit}`
      )
    : await jiraFetch(route`/rest/api/3/users/search?maxResults=${limit}`);
  return (users || []).map(mapUser);
}

function mapUser(user) {
  return {
    accountId: user.accountId,
    displayName: user.displayName,
    email: user.emailAddress || null,
    active: user.active !== false
  };
}

/** Resolve a free-text person ("namho", "namho@example.com") to one account. */
export async function resolvePerson(query, fallbackAccountId) {
  if (!query || query.trim().length === 0) {
    if (!fallbackAccountId) throw new Error('No assignee given and no current user available');
    const me = await getMyself();
    return {
      accountId: me.accountId,
      displayName: me.displayName,
      email: me.emailAddress || null
    };
  }
  const candidates = await searchAssignableUsers(query.trim(), 20);
  if (candidates.length === 0) {
    throw new Error(
      `No assignable user matches "${query}". Try a display name or an email address.`
    );
  }
  const needle = query.trim().toLowerCase();
  const exact =
    candidates.find((user) => (user.email || '').toLowerCase() === needle) ||
    candidates.find((user) => user.displayName.toLowerCase() === needle) ||
    candidates.find((user) => user.displayName.toLowerCase().startsWith(needle)) ||
    candidates[0];
  return exact;
}

/**
 * Open work assigned to a person.
 *
 * `statusCategory != Done` is used rather than a list of status names because
 * every team names its columns differently.
 */
export async function searchOpenIssues(accountId, maxResults = MAX_ISSUES) {
  const jql = `assignee = "${accountId}" AND statusCategory != Done ORDER BY updated DESC`;
  const data = await jiraFetch(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ jql, maxResults, fields: ISSUE_FIELDS })
  });
  return (data.issues || []).map(parseIssue);
}

/** One issue with the fields Baton needs. */
export async function getIssue(issueKey) {
  const data = await jiraFetch(
    route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS.join(',')}`
  );
  return parseIssue(data);
}

/**
 * Turn a REST issue into Baton's flat shape. Keeping the shape small makes the
 * analysis functions easy to test and the UI cheap to render.
 */
export function parseIssue(raw) {
  const fields = raw.fields || {};
  const blockedBy = [];
  const blocks = [];
  const related = [];

  for (const link of fields.issuelinks || []) {
    const type = link.type || {};
    if (link.inwardIssue && /blocked by/i.test(type.inward || '')) {
      blockedBy.push(linkRef(link.inwardIssue));
    } else if (link.outwardIssue && /blocks/i.test(type.outward || '')) {
      blocks.push(linkRef(link.outwardIssue));
    } else if (link.inwardIssue) {
      related.push({ ...linkRef(link.inwardIssue), relation: type.inward || type.name });
    } else if (link.outwardIssue) {
      related.push({ ...linkRef(link.outwardIssue), relation: type.outward || type.name });
    }
  }

  return {
    key: raw.key,
    id: raw.id,
    summary: fields.summary || '(no summary)',
    status: fields.status?.name || 'Unknown',
    // The category key ('new' | 'indeterminate' | 'done') is language
    // independent, unlike the status name, which every site translates.
    statusCategory: fields.status?.statusCategory?.key || 'new',
    statusCategoryName: fields.status?.statusCategory?.name || 'Unknown',
    priority: fields.priority?.name || 'None',
    type: fields.issuetype?.name || 'Task',
    assignee: fields.assignee
      ? {
          accountId: fields.assignee.accountId,
          displayName: fields.assignee.displayName
        }
      : null,
    reporter: fields.reporter
      ? {
          accountId: fields.reporter.accountId,
          displayName: fields.reporter.displayName
        }
      : null,
    duedate: fields.duedate || null,
    created: fields.created,
    updated: fields.updated,
    labels: fields.labels || [],
    description: adfToText(fields.description),
    blockedBy,
    blocks,
    related
  };
}

function linkRef(issue) {
  return {
    key: issue.key,
    summary: issue.fields?.summary || '',
    status: issue.fields?.status?.name || ''
  };
}

/** Comments of one issue, oldest first so "who answered whom" can be reasoned about. */
export async function getComments(issueKey, maxResults = MAX_COMMENTS_PER_ISSUE) {
  const data = await jiraFetch(
    route`/rest/api/3/issue/${issueKey}/comment?maxResults=${maxResults}&orderBy=-created`
  );
  return (data.comments || [])
    .map((comment) => ({
      id: comment.id,
      issueKey,
      author: comment.author
        ? { accountId: comment.author.accountId, displayName: comment.author.displayName }
        : null,
      body: adfToText(comment.body),
      created: comment.created
    }))
    .sort((a, b) => new Date(a.created) - new Date(b.created));
}

/**
 * Read comments for the issues that matter most, a few at a time. Chosen issues
 * are those in flight or at risk; a low-priority backlog issue does not need its
 * comment history in the brief.
 */
export async function getCommentsForIssues(issues, limit = MAX_COMMENT_ISSUES) {
  const selected = issues.slice(0, limit);
  const result = {};
  const concurrency = 5;
  for (let i = 0; i < selected.length; i += concurrency) {
    const batch = selected.slice(i, i + concurrency);
    const settled = await Promise.all(
      batch.map(async (issue) => {
        try {
          return [issue.key, await getComments(issue.key)];
        } catch (error) {
          // One unreadable issue must not fail the whole brief.
          console.warn(`Could not read comments for ${issue.key}: ${error.message}`);
          return [issue.key, []];
        }
      })
    );
    for (const [key, comments] of settled) result[key] = comments;
  }
  return result;
}

/** Projects the user can create issues in, for the "save the brief" step. */
export async function listProjects(limit = 50) {
  const data = await jiraFetch(
    route`/rest/api/3/project/search?action=create&maxResults=${limit}`
  );
  return (data.values || []).map((project) => ({
    key: project.key,
    name: project.name
  }));
}

/** Write a brief into Jira as an issue, so it lives next to the work it describes. */
export async function createBriefIssue({ projectKey, summary, description }) {
  const data = await jiraFetch(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        summary,
        description,
        issuetype: { name: 'Task' }
      }
    })
  });
  return { key: data.key, id: data.id };
}
