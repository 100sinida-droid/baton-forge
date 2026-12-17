/**
 * analysis.test.js
 *
 * Unit tests for the rules that turn Jira data into a handover brief. These are
 * the parts that must never lie to a person taking over work, so they are tested
 * directly with fixtures rather than through the Jira API.
 *
 * Run with: npm test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyComment,
  coverageGaps,
  findDecisions,
  findOpenQuestions,
  firstDayPlan,
  issueRisk,
  peopleIndex,
  summarizeIssues
} from '../src/lib/analysis.js';
import { assembleBrief, assembleIssueContext, briefToMarkdown, issueContextToMarkdown } from '../src/lib/brief.js';
import { adfToText, textToAdf } from '../src/lib/adf.js';

const NOW = new Date('2026-12-17T09:00:00Z');

function issue(overrides = {}) {
  return {
    key: 'PAY-1',
    summary: 'Retry failed card payments',
    status: 'In Progress',
    statusCategory: 'indeterminate',
    priority: 'High',
    duedate: null,
    updated: '2026-12-16T09:00:00Z',
    created: '2026-12-01T09:00:00Z',
    assignee: { accountId: 'u1', displayName: 'Namho Shin' },
    reporter: { accountId: 'u2', displayName: 'Jisoo Park' },
    labels: [],
    description: 'A description long enough to count as real context for the person taking over this work, because the rule checks the length.',
    blockedBy: [],
    blocks: [],
    related: [],
    ...overrides
  };
}

function comment(id, authorId, authorName, body, created) {
  return { id, issueKey: 'PAY-1', author: { accountId: authorId, displayName: authorName }, body, created };
}

test('classifyComment finds a decision sentence in English', () => {
  const result = classifyComment('Checked the logs. We decided to retry with exponential backoff instead of a queue.');
  assert.equal(result.kind, 'decision');
  assert.match(result.sentence, /exponential backoff/);
});

test('classifyComment finds a decision written in Korean', () => {
  const result = classifyComment('리뷰 완료했습니다. 재시도는 3회로 결정했습니다.');
  assert.equal(result.kind, 'decision');
});

test('classifyComment marks a trailing question as a question', () => {
  const result = classifyComment('The webhook fires twice for the same payment. Do we dedupe by idempotency key?');
  assert.equal(result.kind, 'question');
});

test('classifyComment detects a blocker mentioned in prose', () => {
  const result = classifyComment('Still blocked on the PSP sandbox keys, nothing I can do from here.');
  assert.equal(result.kind, 'blocker');
});

test('classifyComment falls back to info', () => {
  const result = classifyComment('Deployed to staging.');
  assert.equal(result.kind, 'info');
});

test('findDecisions returns quotes newest first', () => {
  const comments = [
    comment('1', 'u2', 'Jisoo', 'We agreed to ship the retry logic behind a flag.', '2026-12-10T09:00:00Z'),
    comment('2', 'u3', 'Min', 'Looks fine to me.', '2026-12-11T09:00:00Z'),
    comment('3', 'u1', 'Namho', 'Decision: keep the old endpoint for one release.', '2026-12-15T09:00:00Z')
  ];
  const decisions = findDecisions(comments);
  assert.equal(decisions.length, 2);
  assert.equal(decisions[0].commentId, '3');
  assert.equal(decisions[0].author, 'Namho');
});

test('findOpenQuestions ignores questions somebody answered', () => {
  const comments = [
    comment('1', 'u2', 'Jisoo', 'Should we dedupe by idempotency key?', '2026-12-10T09:00:00Z'),
    comment('2', 'u1', 'Namho', 'Yes, by key plus amount.', '2026-12-11T09:00:00Z'),
    comment('3', 'u1', 'Namho', 'What happens if the PSP returns 429?', '2026-12-16T09:00:00Z')
  ];
  const open = findOpenQuestions(comments, NOW);
  assert.equal(open.length, 1);
  assert.match(open[0].sentence, /429/);
  assert.equal(open[0].ageDays, 1);
});

test('findOpenQuestions treats a reply from the same author as unanswered', () => {
  const comments = [
    comment('1', 'u1', 'Namho', 'Do we still need the fallback?', '2026-12-10T09:00:00Z'),
    comment('2', 'u1', 'Namho', 'Bumping this, do we still need the fallback?', '2026-12-12T09:00:00Z')
  ];
  assert.equal(findOpenQuestions(comments, NOW).length, 2);
});

test('issueRisk scores overdue work high and explains why', () => {
  const risk = issueRisk(issue({ duedate: '2026-12-10' }), { now: NOW });
  assert.ok(risk.score >= 60, `expected high risk, got ${risk.score}`);
  assert.equal(risk.level, 'High');
  assert.ok(risk.reasons.some((reason) => reason.startsWith('Overdue by 7 days')));
});

test('issueRisk flags stale work and blockers', () => {
  const risk = issueRisk(
    issue({
      updated: '2026-12-01T09:00:00Z',
      blockedBy: [{ key: 'PAY-9', summary: 'PSP keys', status: 'To Do' }]
    }),
    { now: NOW }
  );
  assert.ok(risk.reasons.some((reason) => reason.includes('No update for 16 days')));
  assert.ok(risk.reasons.some((reason) => reason.includes('Blocked by PAY-9')));
});

test('issueRisk gives calm work a low score', () => {
  const risk = issueRisk(
    issue({ priority: 'Low', updated: '2026-12-17T08:00:00Z', duedate: '2027-01-20' }),
    { now: NOW }
  );
  assert.equal(risk.level, 'Low');
});

test('coverageGaps names the gaps instead of just counting them', () => {
  const gaps = coverageGaps(
    [
      issue({ key: 'PAY-1' }),
      issue({ key: 'PAY-2', description: 'short', duedate: '2026-12-20' })
    ],
    { now: NOW }
  );
  assert.equal(gaps.length, 2);
  const first = gaps.find((gap) => gap.key === 'PAY-1');
  assert.ok(first.gaps.includes('No due date'));
  const second = gaps.find((gap) => gap.key === 'PAY-2');
  assert.ok(second.gaps.some((gap) => gap.startsWith('Thin description')));
});

test('summarizeIssues counts status, overdue and stale', () => {
  const summary = summarizeIssues(
    [
      issue({ key: 'PAY-1', duedate: '2026-12-01' }),
      issue({ key: 'PAY-2', status: 'To Do', statusCategory: 'new', updated: '2026-12-01T09:00:00Z' })
    ],
    { now: NOW }
  );
  assert.equal(summary.total, 2);
  assert.equal(summary.overdue, 1);
  assert.equal(summary.stale, 1);
  assert.equal(summary.byStatus['To Do'], 1);
});

test('peopleIndex ranks the people who actually talked', () => {
  const issues = [issue({ key: 'PAY-1' }), issue({ key: 'PAY-2' })];
  const people = peopleIndex(issues, {
    'PAY-1': [
      comment('1', 'u3', 'Min', 'Comment', '2026-12-10T09:00:00Z'),
      comment('2', 'u3', 'Min', 'Comment again', '2026-12-11T09:00:00Z')
    ],
    'PAY-2': [comment('3', 'u2', 'Jisoo', 'One comment', '2026-12-11T09:00:00Z')]
  });
  assert.equal(people[0].accountId, 'u3');
  assert.equal(people[0].comments, 2);
});

test('assembleBrief and briefToMarkdown produce a readable, sourced document', () => {
  const brief = assembleBrief({
    person: { accountId: 'u1', displayName: 'Namho Shin' },
    issues: [issue({ duedate: '2026-12-14', blockedBy: [{ key: 'PAY-9', summary: 'PSP keys', status: 'To Do' }] })],
    commentsByKey: {
      'PAY-1': [
        comment('1', 'u2', 'Jisoo', 'We decided to retry three times.', '2026-12-15T09:00:00Z'),
        comment('2', 'u3', 'Min', 'Do we need a circuit breaker too?', '2026-12-16T09:00:00Z')
      ]
    },
    now: NOW
  });

  assert.equal(brief.summary.total, 1);
  assert.equal(brief.decisions.length, 1);
  assert.equal(brief.openQuestions.length, 1);
  assert.ok(brief.plan.length > 0);

  const markdown = briefToMarkdown(brief, 'https://example.atlassian.net');
  assert.match(markdown, /# Handover brief: Namho Shin/);
  assert.match(markdown, /PAY-1/);
  assert.match(markdown, /We decided to retry three times/);
  assert.match(markdown, /Do we need a circuit breaker too/);
  assert.match(markdown, /Blocked by PAY-9/);
  assert.match(markdown, /https:\/\/example\.atlassian\.net\/browse\/PAY-1/);
});

test('firstDayPlan stays short when nothing is at risk', () => {
  const brief = assembleBrief({
    person: { accountId: 'u1', displayName: 'Namho Shin' },
    issues: [issue({ priority: 'Low', duedate: '2027-02-01', updated: '2026-12-17T08:00:00Z' })],
    commentsByKey: {},
    now: NOW
  });
  assert.equal(brief.plan.length, 1);
  assert.match(brief.plan[0], /Nothing is on fire/);
});

test('assembleIssueContext and its markdown work for a single issue', () => {
  const context = assembleIssueContext({
    issue: issue({ key: 'PAY-7', duedate: '2026-12-16' }),
    comments: [comment('1', 'u2', 'Jisoo', 'Decision: keep the old endpoint.', '2026-12-15T09:00:00Z')],
    now: NOW
  });
  assert.equal(context.commentCount, 1);
  assert.equal(context.decisions.length, 1);
  const markdown = issueContextToMarkdown(context);
  assert.match(markdown, /# PAY-7/);
  assert.match(markdown, /keep the old endpoint/);
});

test('adfToText flattens a real ADF comment', () => {
  const adf = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'We decided to ' }, { type: 'text', text: 'ship it.' }] },
      { type: 'paragraph', content: [{ type: 'mention', attrs: { text: 'Jisoo Park' } }, { type: 'text', text: ' agrees' }] }
    ]
  };
  const text = adfToText(adf);
  assert.match(text, /We decided to ship it\./);
  assert.match(text, /@Jisoo Park agrees/);
});

test('textToAdf round-trips plain text into paragraphs', () => {
  const adf = textToAdf('# Handover brief\nFirst line\n\nsecond paragraph');
  assert.equal(adf.type, 'doc');
  assert.equal(adf.content[0].type, 'heading');
  assert.ok(adf.content.length >= 3);
});
