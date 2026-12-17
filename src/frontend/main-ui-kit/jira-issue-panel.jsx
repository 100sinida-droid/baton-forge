/**
 * issue-panel.jsx
 *
 * The same analysis, scoped to one issue. This is the surface a judge (or a
 * teammate who just got paged) meets first: open any issue, and Baton says what
 * was decided here, what is still open, what it is blocked by, and who actually
 * knows about it.
 */

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Heading,
  Inline,
  List,
  ListItem,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text
} from '@forge/react';
import { invoke } from '@forge/bridge';

function riskAppearance(level) {
  if (level === 'High') return 'removed';
  if (level === 'Medium') return 'moved';
  return 'success';
}

const IssuePanel = () => {
  const [context, setContext] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const data = await invoke('getIssueContext', {});
        setContext(data);
      } catch (e) {
        setError(e.message);
      }
    })();
  }, []);

  if (error) {
    return (
      <Box padding="space.200">
        <SectionMessage appearance="error" title="Baton could not read this issue">
          <Text>{error}</Text>
        </SectionMessage>
      </Box>
    );
  }

  if (!context) {
    return (
      <Box padding="space.200">
        <Spinner size="small" label="Reading issue context" />
      </Box>
    );
  }

  const { issue, decisions, openQuestions, risk, people, idleDays, commentCount } = context;

  return (
    <Box padding="space.200">
      <Stack space="space.200">
        <Stack space="space.050">
          <Heading size="small">Context before you touch this</Heading>
          <Inline space="space.100">
            <Lozenge appearance={riskAppearance(risk.level)}>
              {risk.level} risk {risk.score}
            </Lozenge>
            <Lozenge appearance="default">{commentCount} comments</Lozenge>
            <Lozenge appearance="default">quiet {idleDays}d</Lozenge>
          </Inline>
        </Stack>

        {risk.reasons.length > 0 && (
          <List>
            {risk.reasons.map((reason, index) => (
              <ListItem key={`reason-${index}`}>
                <Text>{reason}</Text>
              </ListItem>
            ))}
          </List>
        )}

        <Stack space="space.050">
          <Heading size="xsmall">Decisions written here</Heading>
          {decisions.length === 0 ? (
            <Text>The reasoning behind this issue is not written down anywhere Baton can read.</Text>
          ) : (
            <List>
              {decisions.map((decision) => (
                <ListItem key={`decision-${decision.commentId}`}>
                  <Text>
                    &quot;{decision.sentence}&quot;
                    {'  '}
                    <Strong>{decision.author}</Strong>
                  </Text>
                </ListItem>
              ))}
            </List>
          )}
        </Stack>

        {openQuestions.length > 0 && (
          <Stack space="space.050">
            <Heading size="xsmall">Waiting on an answer</Heading>
            <List>
              {openQuestions.map((question) => (
                <ListItem key={`question-${question.commentId}`}>
                  <Text>
                    &quot;{question.sentence}&quot; asked by {question.author}, {question.ageDays}{' '}
                    days ago
                  </Text>
                </ListItem>
              ))}
            </List>
          </Stack>
        )}

        {issue.blockedBy.length > 0 && (
          <Stack space="space.050">
            <Heading size="xsmall">Blocked by</Heading>
            <List>
              {issue.blockedBy.map((link) => (
                <ListItem key={`blocked-${link.key}`}>
                  <Text>
                    <Strong>{link.key}</Strong> {link.summary}
                  </Text>
                </ListItem>
              ))}
            </List>
          </Stack>
        )}

        {issue.blocks.length > 0 && (
          <Stack space="space.050">
            <Heading size="xsmall">Other people are waiting on this</Heading>
            <List>
              {issue.blocks.map((link) => (
                <ListItem key={`blocks-${link.key}`}>
                  <Text>
                    <Strong>{link.key}</Strong> {link.summary}
                  </Text>
                </ListItem>
              ))}
            </List>
          </Stack>
        )}

        <Stack space="space.050">
          <Heading size="xsmall">Ask these people</Heading>
          {people.length === 0 ? (
            <Text>Nobody has commented on this issue yet.</Text>
          ) : (
            <List>
              {people.map((person) => (
                <ListItem key={`person-${person.accountId}`}>
                  <Text>
                    {person.name}
                    {person.comments > 0 ? ` (${person.comments} comments)` : ''}
                  </Text>
                </ListItem>
              ))}
            </List>
          )}
        </Stack>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <IssuePanel />
  </React.StrictMode>
);
