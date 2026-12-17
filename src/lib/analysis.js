/**
 * analysis.js
 *
 * Pure, dependency-free analysis of Jira work. Everything in this module takes
 * already-fetched data and returns plain objects, so it can be unit tested with
 * `node --test` and reused from resolvers, Rovo actions and the MCP tools.
 *
 * Design note: Baton deliberately does not summarise with an LLM. A handover
 * brief is a document somebody relies on when the original owner is gone, so
 * every line must be traceable to an issue or a comment. Instead of guessing, we
 * apply transparent rules: where a decision was written down, which question
 * nobody answered, which issue is rotting, who actually talked about it.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/* -------------------------------------------------------------------------- */
/* Comment classification                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Phrases that, in issue comments, usually mark a decision rather than chatter.
 * Both English and Korean are covered because a lot of teams write comments in
 * their own language.
 */
const DECISION_PATTERNS = [
  /\bwe(?:'ve| have)? decided\b/i,
  /\bdecision\s*[:\-]/i,
  /\bwe agreed\b/i,
  /\bagreed (?:to|on|that)\b/i,
  /\b(?:we(?:'re| are)?|let'?s) go(?:ing)? with\b/i,
  /\bgoing with\b/i,
  /\bfinal (?:call|answer|decision)\b/i,
  /\bfinali[sz]ed\b/i,
  /\bapproved\b/i,
  /\bsigned? off\b/i,
  /\bwe(?:'ll| will) (?:use|ship|do)\b/i,
  /\bparked\b/i,
  /결정/,
  /합의/,
  /확정/,
  /승인/,
  /진행하기로/,
  /채택/,
  /(?:하기로|쓰기로|가기로)\s*(?:했|함|결정)/
];

/** Phrases that mark a blocker even when the issue link is missing. */
const BLOCKER_PATTERNS = [
  /\bblocked\b/i,
  /\bblocker\b/i,
  /\bwaiting (?:on|for)\b/i,
  /\bcan'?t (?:start|proceed|merge)\b/i,
  /\bstuck\b/i,
  /블로킹/,
  /막혀/,
  /대기 중/,
  /선행 필요/
];

/** Split a comment body into sentences so we can quote the decision itself. */
export function splitSentences(text) {
  if (!text) return [];
  return text
    .split(/(?<=[.!?。？！])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Decide what kind of comment this is.
 * Returns { kind, sentence } where kind is 'decision' | 'blocker' | 'question'
 * | 'info'. `sentence` is the specific sentence that matched, so the brief can
 * quote what was actually written instead of paraphrasing it.
 */
export function classifyComment(text) {
  const sentences = splitSentences(text);
  for (const sentence of sentences) {
    if (DECISION_PATTERNS.some((re) => re.test(sentence))) {
      return { kind: 'decision', sentence };
    }
  }
  for (const sentence of sentences) {
    if (BLOCKER_PATTERNS.some((re) => re.test(sentence))) {
      return { kind: 'blocker', sentence };
    }
  }
  const question = sentences.find((s) => /\?\s*$/.test(s));
  if (question) return { kind: 'question', sentence: question };
  return { kind: 'info', sentence: sentences[0] || '' };
}

/* -------------------------------------------------------------------------- */
/* Decision trail and open questions                                           */
/* -------------------------------------------------------------------------- */

/**
 * Every comment that records a decision, newest first.
 * `comments` is [{ id, author: { accountId, displayName }, body, created }].
 */
export function findDecisions(comments = []) {
  return comments
    .map((comment) => {
      const { kind, sentence } = classifyComment(comment.body);
      if (kind !== 'decision') return null;
      return {
        issueKey: comment.issueKey,
        commentId: comment.id,
        author: comment.author?.displayName || 'Unknown',
        authorId: comment.author?.accountId || null,
        created: comment.created,
        sentence: sentence.length > 280 ? `${sentence.slice(0, 277)}...` : sentence
      };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(b.created) - new Date(a.created));
}

/**
 * Questions nobody answered.
 *
 * A question counts as open when the comment that asks it has no later comment
 * from a different person on the same issue. That is a deliberately simple rule:
 * it is right often enough to be useful and it never invents an answer.
 */
export function findOpenQuestions(comments = [], now = new Date()) {
  const open = [];
  for (let i = 0; i < comments.length; i += 1) {
    const comment = comments[i];
    const { kind, sentence } = classifyComment(comment.body);
    if (kind !== 'question') continue;
    const authorId = comment.author?.accountId;
    const answered = comments
      .slice(i + 1)
      .some((later) => later.author?.accountId && later.author.accountId !== authorId);
    if (!answered) {
      open.push({
        issueKey: comment.issueKey,
        commentId: comment.id,
        author: comment.author?.displayName || 'Unknown',
        created: comment.created,
        sentence: sentence.length > 280 ? `${sentence.slice(0, 277)}...` : sentence,
        ageDays: daysSince(comment.created, now)
      });
    }
  }
  return open.sort((a, b) => b.ageDays - a.ageDays);
}

/* -------------------------------------------------------------------------- */
/* Risk and coverage                                                           */
/* -------------------------------------------------------------------------- */

export function daysSince(isoDate, now = new Date()) {
  if (!isoDate) return null;
  const then = new Date(isoDate);
  if (Number.isNaN(then.getTime())) return null;
  return Math.max(0, Math.floor((now.getTime() - then.getTime()) / MS_PER_DAY));
}

function dueInDays(dueDate, now = new Date()) {
  if (!dueDate) return null;
  const due = new Date(`${dueDate}T00:00:00Z`);
  if (Number.isNaN(due.getTime())) return null;
  return Math.ceil((due.getTime() - now.getTime()) / MS_PER_DAY);
}

const PRIORITY_WEIGHT = {
  Highest: 25,
  High: 15,
  Medium: 5,
  Low: 0,
  Lowest: 0
};

/**
 * A 0-100 risk score with human-readable reasons. The score is only used to
 * order work; the reasons are what a human reads, so they are written as
 * complete statements.
 */
export function issueRisk(issue, { staleDays = 7, now = new Date() } = {}) {
  const reasons = [];
  let score = 0;

  const due = dueInDays(issue.duedate, now);
  if (due !== null) {
    if (due < 0) {
      // Overdue work is the first thing a new owner has to deal with, so a lone
      // overdue issue already lands in the High band on its own.
      score += 50;
      reasons.push(`Overdue by ${Math.abs(due)} day${Math.abs(due) === 1 ? '' : 's'}`);
    } else if (due <= 3) {
      score += 20;
      reasons.push(`Due in ${due} day${due === 1 ? '' : 's'}`);
    }
  } else if (issue.priority === 'Highest' || issue.priority === 'High') {
    score += 8;
    reasons.push('High priority with no due date');
  }

  const idle = daysSince(issue.updated, now);
  if (idle !== null && idle >= staleDays) {
    score += 15;
    reasons.push(`No update for ${idle} days`);
  }

  score += PRIORITY_WEIGHT[issue.priority] ?? 0;
  if (issue.priority === 'Highest' || issue.priority === 'High') {
    reasons.push(`${issue.priority} priority`);
  }

  if (issue.blockedBy.length > 0) {
    score += 25;
    reasons.push(`Blocked by ${issue.blockedBy.map((link) => link.key).join(', ')}`);
  }
  if (issue.blocks.length > 0) {
    score += 10;
    reasons.push(`Blocks ${issue.blocks.map((link) => link.key).join(', ')} - others are waiting`);
  }
  if (!issue.assignee) {
    score += 10;
    reasons.push('Unassigned');
  }

  const capped = Math.min(100, score);
  const level = capped >= 60 ? 'High' : capped >= 30 ? 'Medium' : 'Low';
  return { score: capped, level, reasons };
}

/**
 * Issues that would be dangerous to hand over as they stand.
 * Each entry names the specific gap, so a manager can fix it before the owner
 * disappears rather than discovering it afterwards.
 */
export function coverageGaps(issues, { staleDays = 7, now = new Date() } = {}) {
  const gaps = [];
  for (const issue of issues) {
    const found = [];
    if (!issue.duedate) found.push('No due date');
    if (daysSince(issue.updated, now) >= staleDays) found.push('Going stale');
    if (issue.blockedBy.length > 0) {
      found.push(`Blocked by ${issue.blockedBy.map((l) => l.key).join(', ')}`);
    }
    if (issue.description.length < 120) found.push('Thin description - context lives only with the owner');
    if (!issue.assignee) found.push('Unassigned');
    if (found.length > 0) {
      gaps.push({ key: issue.key, summary: issue.summary, gaps: found });
    }
  }
  return gaps.sort((a, b) => b.gaps.length - a.gaps.length);
}

/* -------------------------------------------------------------------------- */
/* Aggregates used by the brief                                                */
/* -------------------------------------------------------------------------- */

export function summarizeIssues(issues, { staleDays = 7, now = new Date() } = {}) {
  const byStatus = {};
  const byPriority = {};
  for (const issue of issues) {
    byStatus[issue.status] = (byStatus[issue.status] || 0) + 1;
    byPriority[issue.priority] = (byPriority[issue.priority] || 0) + 1;
  }
  const overdue = issues.filter((issue) => {
    const due = dueInDays(issue.duedate, now);
    return due !== null && due < 0;
  }).length;
  const stale = issues.filter((issue) => daysSince(issue.updated, now) >= staleDays).length;
  const blocked = issues.filter((issue) => issue.blockedBy.length > 0).length;
  return {
    total: issues.length,
    byStatus,
    byPriority,
    overdue,
    stale,
    blocked,
    inFlight: issues.filter((i) => i.statusCategory === 'indeterminate').length
  };
}

/**
 * Who actually knows about this work. Built from comment authorship and from
 * assignment, because the people who answer questions are usually the people
 * who wrote the comments, not the people on the org chart.
 */
export function peopleIndex(issues, commentsByKey = {}) {
  const people = new Map();
  const touch = (person, key, kind) => {
    if (!person || !person.accountId) return;
    const current = people.get(person.accountId) || {
      accountId: person.accountId,
      name: person.displayName || 'Unknown',
      comments: 0,
      issues: new Set()
    };
    if (kind === 'comment') current.comments += 1;
    current.issues.add(key);
    people.set(person.accountId, current);
  };
  for (const issue of issues) {
    touch(issue.assignee, issue.key, 'assignee');
    touch(issue.reporter, issue.key, 'reporter');
  }
  for (const [key, comments] of Object.entries(commentsByKey)) {
    for (const comment of comments) touch(comment.author, key, 'comment');
  }
  return [...people.values()]
    .map((person) => ({ ...person, issues: [...person.issues] }))
    .sort((a, b) => b.comments - a.comments || b.issues.length - a.issues.length);
}

/** The most recent context-changing comments across the whole handover. */
export function activityDigest(issues, commentsByKey = {}, limit = 8) {
  const events = [];
  for (const issue of issues) {
    for (const comment of commentsByKey[issue.key] || []) {
      const { kind, sentence } = classifyComment(comment.body);
      events.push({
        key: issue.key,
        summary: issue.summary,
        author: comment.author?.displayName || 'Unknown',
        created: comment.created,
        kind,
        text: sentence.length > 200 ? `${sentence.slice(0, 197)}...` : sentence
      });
    }
  }
  return events.sort((a, b) => new Date(b.created) - new Date(a.created)).slice(0, limit);
}

/**
 * A first-day plan, produced by rules rather than prose generation: overdue
 * work, then blocked work, then questions waiting on an answer, then the rest in
 * due-date order. The list is short on purpose - a handover document that says
 * "do everything" is the same as no handover document.
 */
export function firstDayPlan(brief) {
  const steps = [];
  const { issues, openQuestions, risks, people } = brief;

  const overdue = issues
    .filter((issue) => risks[issue.key]?.reasons.some((r) => r.startsWith('Overdue')))
    .slice(0, 3);
  if (overdue.length > 0) {
    steps.push(
      `Chase the overdue work first: ${overdue.map((i) => i.key).join(', ')}. Re-confirm the date with the requester before you touch the code.`
    );
  }

  const blocked = issues.filter((issue) => issue.blockedBy.length > 0).slice(0, 3);
  if (blocked.length > 0) {
    steps.push(
      `Unblock or escalate ${blocked.map((i) => i.key).join(', ')} - these are waiting on something outside the team.`
    );
  }

  if (openQuestions.length > 0) {
    const count = openQuestions.length;
    const noun = count === 1 ? 'question has' : 'questions have';
    const ask = people.length > 1 ? people[0]?.name : null;
    steps.push(
      `${count} ${noun} no answer yet (oldest on ${openQuestions[0].issueKey}). ${ask ? `Start with ${ask}.` : 'Decide who owns the answer before you need it.'}`
    );
  }

  const soon = issues
    .filter((issue) => {
      const due = dueInDays(issue.duedate);
      return due !== null && due >= 0 && due <= 7;
    })
    .sort((a, b) => (a.duedate < b.duedate ? -1 : 1))
    .slice(0, 3);
  if (soon.length > 0) {
    steps.push(`Due this week: ${soon.map((i) => `${i.key} (${i.duedate})`).join(', ')}.`);
  }

  if (steps.length === 0) {
    steps.push('Nothing is on fire. Read the decision trail below before changing anything: the reasons behind the current design are written there.');
  }
  return steps;
}
