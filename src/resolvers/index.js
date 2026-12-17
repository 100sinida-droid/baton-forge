/**
 * resolvers/index.js
 *
 * The bridge between the UI Kit front end and the analysis. Every definition
 * returns plain JSON that the UI can render.
 */

import Resolver from '@forge/resolver';
import { briefToMarkdown, issueContextToMarkdown } from '../lib/brief';
import { buildBriefForPerson, buildIssueContext } from '../lib/handover';
import { getMyself, listProjects, searchAssignableUsers, createBriefIssue } from '../lib/jira';
import { textToAdf } from '../lib/adf';

const resolver = new Resolver();

/** Who am I, and who could I hand work to or from? */
resolver.define('bootstrap', async () => {
  const me = await getMyself();
  let people = [];
  try {
    people = await searchAssignableUsers('', 30);
  } catch (error) {
    console.warn(`User search unavailable: ${error.message}`);
  }
  return {
    me: { accountId: me.accountId, displayName: me.displayName },
    people,
    cloudId: null
  };
});

/** Build the brief for the selected person (defaults to the current user). */
resolver.define('buildBrief', async (req) => {
  const payload = req.payload || {};
  const brief = await buildBriefForPerson({
    assigneeQuery: payload.assigneeQuery || '',
    accountId: payload.accountId || req.context?.accountId,
    staleDays: payload.staleDays
  });
  return brief;
});

/** Context for a single issue; issueKey comes from the panel context or the payload. */
resolver.define('getIssueContext', async (req) => {
  const issueKey =
    req.payload?.issueKey || req.context?.extension?.issue?.key || req.context?.extension?.issueKey;
  return buildIssueContext(issueKey);
});

/** Projects the user may create the handover issue in. */
resolver.define('listProjects', async () => {
  const projects = await listProjects();
  return { projects };
});

/** Save the brief into Jira so it lives next to the work it describes. */
resolver.define('createBriefIssue', async (req) => {
  const payload = req.payload || {};
  if (!payload.projectKey) throw new Error('Choose a project for the handover issue.');
  const brief = await buildBriefForPerson({
    assigneeQuery: payload.assigneeQuery || '',
    accountId: payload.accountId || req.context?.accountId,
    staleDays: payload.staleDays
  });
  const markdown = briefToMarkdown(brief);
  const created = await createBriefIssue({
    projectKey: payload.projectKey,
    summary: `Handover brief: ${brief.person.displayName} (${brief.summary.total} open issues)`,
    description: textToAdf(markdown)
  });
  return { key: created.key };
});

/** Markdown copy of the brief, for pasting into Slack, Confluence or email. */
resolver.define('briefMarkdown', async (req) => {
  const payload = req.payload || {};
  const brief = await buildBriefForPerson({
    assigneeQuery: payload.assigneeQuery || '',
    accountId: payload.accountId || req.context?.accountId,
    staleDays: payload.staleDays
  });
  return { markdown: briefToMarkdown(brief) };
});

export const handler = resolver.getDefinitions();

export { issueContextToMarkdown };
