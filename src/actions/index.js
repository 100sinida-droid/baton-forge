/**
 * actions/index.js
 *
 * The Rovo agent actions and the MCP tools. Both surfaces call the same
 * functions; they differ only in who invokes them. Each returns Markdown text,
 * because that is what an agent or an MCP client can pass straight through to a
 * person.
 */

import { briefToMarkdown, issueContextToMarkdown } from '../lib/brief';
import { buildBriefForPerson, buildIssueContext, gapsForPerson } from '../lib/handover';

/** The invoking user, whichever way the platform hands us the context. */
function callerAccountId(payload, context) {
  return (
    context?.accountId ||
    context?.principal?.accountId ||
    payload?.context?.accountId ||
    null
  );
}

function baseUrlFrom(context) {
  const url = context?.siteUrl || context?.jira?.url || '';
  if (!url) return '';
  const match = String(url).match(/^(https?:\/\/[^/]+)/);
  return match ? match[1] : '';
}

/** Map any failure into a message the agent can relay instead of a stack trace. */
function failureText(error) {
  return `Baton could not build this handover: ${error.message}`;
}

export async function buildBriefAction(payload = {}, context = {}) {
  try {
    const accountId = callerAccountId(payload, context);
    const brief = await buildBriefForPerson({
      assigneeQuery: payload.assignee || '',
      accountId,
      staleDays: payload.staleDays
    });
    return briefToMarkdown(brief, baseUrlFrom(context));
  } catch (error) {
    return failureText(error);
  }
}

export async function issueContextAction(payload = {}, context = {}) {
  try {
    const issueKey = payload.issueKey || context?.jira?.issueKey || context?.extension?.issueKey;
    const issueContext = await buildIssueContext(issueKey);
    return issueContextToMarkdown(issueContext, baseUrlFrom(context));
  } catch (error) {
    return failureText(error);
  }
}

export async function coverageGapsAction(payload = {}, context = {}) {
  try {
    const accountId = callerAccountId(payload, context);
    const { person, gaps, total } = await gapsForPerson({
      assigneeQuery: payload.assignee || '',
      accountId,
      staleDays: payload.staleDays
    });
    const lines = [`# Coverage gaps: ${person.displayName}`, ''];
    if (total === 0) {
      lines.push('No open issues are assigned to this person.');
      return lines.join('\n');
    }
    if (gaps.length === 0) {
      lines.push(`All ${total} open issues look safe to hand over: each has a due date, a recent update and a usable description.`);
      return lines.join('\n');
    }
    lines.push(`${gaps.length} of ${total} open issues would be risky to hand over as they stand:`);
    lines.push('');
    for (const gap of gaps) {
      lines.push(`- ${gap.key} ${gap.summary}`);
      for (const item of gap.gaps) lines.push(`  - ${item}`);
    }
    return lines.join('\n');
  } catch (error) {
    return failureText(error);
  }
}
