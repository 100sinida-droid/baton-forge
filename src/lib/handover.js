/**
 * handover.js
 *
 * The orchestration step that joins the Jira data layer to the pure analysis:
 * resolve a person, read their open work, read the comments that matter, and
 * assemble the brief. Resolvers and Rovo/MCP actions both call in here.
 */

import { assembleBrief, assembleIssueContext, DEFAULT_STALE_DAYS } from './brief';
import {
  MAX_ISSUES,
  getComments,
  getCommentsForIssues,
  getIssue,
  resolvePerson,
  searchOpenIssues
} from './jira';

/**
 * Which issues deserve a comment read when we cannot read them all: blocked
 * work first, then in-flight work, then the highest priority.
 */
function commentPriority(issue) {
  let score = 0;
  if (issue.blockedBy.length > 0) score += 50;
  if (issue.statusCategory === 'indeterminate') score += 30;
  if (/review|검토/i.test(issue.status)) score += 20;
  if (issue.priority === 'Highest') score += 20;
  else if (issue.priority === 'High') score += 12;
  if (issue.duedate) score += 5;
  return score;
}

export async function buildBriefForPerson({
  assigneeQuery = '',
  accountId,
  staleDays = DEFAULT_STALE_DAYS
}) {
  const person = await resolvePerson(assigneeQuery, accountId);
  const issues = await searchOpenIssues(person.accountId, MAX_ISSUES);
  const prioritized = [...issues].sort((a, b) => commentPriority(b) - commentPriority(a));
  const commentsByKey = await getCommentsForIssues(prioritized);
  return assembleBrief({
    person,
    issues,
    commentsByKey,
    staleDays: Number.isFinite(staleDays) ? staleDays : DEFAULT_STALE_DAYS
  });
}

export async function buildIssueContext(issueKey) {
  if (!issueKey || !/^[A-Z][A-Z0-9_]+-\d+$/.test(String(issueKey).trim())) {
    throw new Error(`"${issueKey}" is not a Jira issue key like PROJ-123.`);
  }
  const issue = await getIssue(String(issueKey).trim());
  const comments = await getComments(issue.key);
  return assembleIssueContext({ issue, comments });
}

/** The subset of a brief a "coverage gaps" question needs. */
export async function gapsForPerson({ assigneeQuery = '', accountId, staleDays = DEFAULT_STALE_DAYS }) {
  const person = await resolvePerson(assigneeQuery, accountId);
  const issues = await searchOpenIssues(person.accountId, MAX_ISSUES);
  const brief = assembleBrief({ person, issues, commentsByKey: {}, staleDays });
  return { person, gaps: brief.gaps, total: issues.length };
}
