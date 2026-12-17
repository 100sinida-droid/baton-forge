/**
 * brief.js
 *
 * Assembles the handover brief from raw Jira data, and renders it as Markdown.
 * The same assembled object feeds the Jira UI (which renders it with UI Kit) and
 * the Rovo agent / MCP tools (which return Markdown text), so a judge sees the
 * same analysis in every surface.
 */

import {
  activityDigest,
  coverageGaps,
  daysSince,
  findDecisions,
  findOpenQuestions,
  firstDayPlan,
  issueRisk,
  peopleIndex,
  summarizeIssues
} from './analysis';

export const DEFAULT_STALE_DAYS = 7;

/** Build the full brief object. */
export function assembleBrief({
  person,
  issues,
  commentsByKey = {},
  staleDays = DEFAULT_STALE_DAYS,
  now = new Date()
}) {
  const risks = {};
  for (const issue of issues) {
    risks[issue.key] = issueRisk(issue, { staleDays, now });
  }

  const allComments = Object.values(commentsByKey).flat();
  const decisions = findDecisions(allComments).slice(0, 12);
  const openQuestions = findOpenQuestions(allComments, now).slice(0, 10);
  const summary = summarizeIssues(issues, { staleDays, now });
  const gaps = coverageGaps(issues, { staleDays, now });
  const people = peopleIndex(issues, commentsByKey).slice(0, 6);
  const activity = activityDigest(issues, commentsByKey, 8);

  // Highest risk first: that is the order somebody taking over should read in.
  const ordered = [...issues].sort((a, b) => risks[b.key].score - risks[a.key].score);

  const brief = {
    person,
    generatedAt: now.toISOString(),
    staleDays,
    summary,
    risks,
    issues: ordered,
    decisions,
    openQuestions,
    gaps,
    people,
    activity,
    inFlight: ordered.filter((issue) => issue.statusCategory === 'indeterminate'),
    blocked: ordered.filter((issue) => issue.blockedBy.length > 0 || issue.blocks.length > 0),
    commentsRead: allComments.length
  };

  brief.plan = firstDayPlan(brief);
  return brief;
}

/** Context for a single issue, used by the issue panel and the async actions. */
export function assembleIssueContext({ issue, comments = [], now = new Date() }) {
  const decisions = findDecisions(comments).slice(0, 6);
  const openQuestions = findOpenQuestions(comments, now).slice(0, 5);
  const risk = issueRisk(issue, { now });
  const people = peopleIndex([issue], { [issue.key]: comments }).slice(0, 4);
  const idleDays = daysSince(issue.updated, now);
  return { issue, decisions, openQuestions, risk, people, idleDays, commentCount: comments.length };
}

/* -------------------------------------------------------------------------- */
/* Markdown rendering                                                          */
/* -------------------------------------------------------------------------- */

function ago(isoDate, now = new Date()) {
  const days = daysSince(isoDate, now);
  if (days === null) return 'unknown';
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

function cell(text) {
  return String(text || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/** The brief as the Markdown a Rovo agent, an MCP client or a person reads. */
export function briefToMarkdown(brief, baseUrl = '') {
  const { person, summary, issues, risks, decisions, openQuestions, gaps, people, activity, plan } =
    brief;
  const now = new Date(brief.generatedAt);
  const link = (key) => (baseUrl ? `[${key}](${baseUrl}/browse/${key})` : key);
  const lines = [];

  lines.push(`# Handover brief: ${person.displayName}`);
  lines.push('');
  lines.push(
    `Built from ${summary.total} open Jira issue${summary.total === 1 ? '' : 's'} and ${brief.commentsRead} comments. Every statement below is traceable to an issue.`
  );
  lines.push('');

  lines.push('## Where things stand');
  const statusLine = Object.entries(summary.byStatus)
    .map(([status, count]) => `${status} ${count}`)
    .join(', ');
  lines.push(`- ${summary.total} open issues${statusLine ? `: ${statusLine}` : ''}`);
  lines.push(`- ${summary.inFlight} in flight, ${summary.blocked} blocked`);
  lines.push(`- ${summary.overdue} overdue, ${summary.stale} with no update in ${brief.staleDays}+ days`);
  lines.push('');

  lines.push('## Do these first');
  plan.forEach((step, index) => lines.push(`${index + 1}. ${step}`));
  lines.push('');

  lines.push('## In flight, highest risk first');
  lines.push('| Issue | Summary | Status | Due | Risk | Why |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const issue of issues.slice(0, 15)) {
    const risk = risks[issue.key];
    lines.push(
      `| ${link(issue.key)} | ${cell(issue.summary)} | ${cell(issue.status)} | ${issue.duedate || '-'} | ${risk.level} (${risk.score}) | ${cell(risk.reasons.join('; ') || 'No risk signals')} |`
    );
  }
  lines.push('');

  if (brief.blocked.length > 0) {
    lines.push('## Blocked or blocking');
    for (const issue of brief.blocked) {
      const parts = [];
      if (issue.blockedBy.length > 0) {
        parts.push(`blocked by ${issue.blockedBy.map((l) => l.key).join(', ')}`);
      }
      if (issue.blocks.length > 0) {
        parts.push(`blocks ${issue.blocks.map((l) => l.key).join(', ')}`);
      }
      lines.push(`- ${link(issue.key)} ${issue.summary}: ${parts.join('; ')}`);
    }
    lines.push('');
  }

  lines.push('## Decisions already made (quote these, do not relitigate)');
  if (decisions.length === 0) {
    lines.push('- No decision was written into a comment. Treat the current setup as undecided and confirm with the owner.');
  } else {
    for (const decision of decisions) {
      lines.push(
        `- ${link(decision.issueKey)} "${decision.sentence}" - ${decision.author}, ${ago(decision.created, now)}`
      );
    }
  }
  lines.push('');

  lines.push('## Questions still open');
  if (openQuestions.length === 0) {
    lines.push('- No unanswered question found in the comments Baton read.');
  } else {
    for (const question of openQuestions) {
      lines.push(
        `- ${link(question.issueKey)} "${question.sentence}" - asked by ${question.author}, ${ago(question.created, now)}`
      );
    }
  }
  lines.push('');

  lines.push('## Gaps to close before the handover');
  if (gaps.length === 0) {
    lines.push('- No coverage gap detected.');
  } else {
    for (const gap of gaps.slice(0, 10)) {
      lines.push(`- ${link(gap.key)} ${gap.summary}: ${gap.gaps.join('; ')}`);
    }
  }
  lines.push('');

  lines.push('## People to ask');
  for (const personRef of people) {
    lines.push(
      `- ${personRef.name}: ${personRef.comments} comment${personRef.comments === 1 ? '' : 's'} across ${personRef.issues.slice(0, 5).join(', ')}`
    );
  }
  lines.push('');

  lines.push('## Recent activity');
  for (const event of activity) {
    lines.push(`- ${link(event.key)} ${event.author} (${ago(event.created, now)}): ${event.text}`);
  }
  lines.push('');
  lines.push(
    `_Generated by Baton at ${brief.generatedAt}. Baton reads only what the viewer is allowed to see in Jira._`
  );

  return lines.join('\n');
}

/** Markdown for one issue's context, used by the issue panel action and MCP tool. */
export function issueContextToMarkdown(context, baseUrl = '') {
  const { issue, decisions, openQuestions, risk, people, idleDays, commentCount } = context;
  const link = (key) => (baseUrl ? `[${key}](${baseUrl}/browse/${key})` : key);
  const lines = [];
  lines.push(`# ${issue.key}: ${issue.summary}`);
  lines.push('');
  lines.push(
    `${issue.status} | ${issue.priority} priority | ${issue.assignee ? `assignee ${issue.assignee.displayName}` : 'unassigned'} | due ${issue.duedate || 'not set'} | last updated ${idleDays} days ago`
  );
  lines.push('');
  lines.push(`**Risk: ${risk.level} (${risk.score}/100)**`);
  for (const reason of risk.reasons) lines.push(`- ${reason}`);
  lines.push('');

  lines.push('## Decisions recorded in this issue');
  if (decisions.length === 0) {
    lines.push('- None. The rationale is not written down anywhere Baton can read.');
  } else {
    for (const decision of decisions) {
      lines.push(`- "${decision.sentence}" - ${decision.author}, ${ago(decision.created)}`);
    }
  }
  lines.push('');

  lines.push('## Open questions');
  if (openQuestions.length === 0) lines.push('- None found.');
  else for (const question of openQuestions) lines.push(`- "${question.sentence}" - ${question.author}, ${ago(question.created)}`);
  lines.push('');

  if (issue.blockedBy.length > 0) {
    lines.push(`## Blocked by\n${issue.blockedBy.map((l) => `- ${link(l.key)} ${l.summary} (${l.status})`).join('\n')}`);
    lines.push('');
  }
  if (issue.blocks.length > 0) {
    lines.push(`## Blocks\n${issue.blocks.map((l) => `- ${link(l.key)} ${l.summary} (${l.status})`).join('\n')}`);
    lines.push('');
  }
  if (issue.related.length > 0) {
    lines.push(
      `## Related work\n${issue.related
        .slice(0, 8)
        .map((l) => `- ${link(l.key)} ${l.summary} (${l.relation})`)
        .join('\n')}`
    );
    lines.push('');
  }

  lines.push('## Who knows this issue');
  if (people.length === 0) lines.push('- No commenter found.');
  else for (const person of people) lines.push(`- ${person.name} (${person.comments} comments)`);
  lines.push('');
  lines.push(`_Read ${commentCount} comments through Baton._`);
  return lines.join('\n');
}
