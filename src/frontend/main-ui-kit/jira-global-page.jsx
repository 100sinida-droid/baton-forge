/**
 * global-page.jsx
 *
 * Baton's product home. Choose a person, build the brief, read it, and save it
 * into Jira so it survives after the owner is gone.
 *
 * Built with UI Kit 2 (`render: native` in the manifest), so there is no bundler
 * and only components from @forge/react are used.
 */

import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tabs,
  Tab,
  TabList,
  TabPanel,
  Text
} from '@forge/react';
import { invoke } from '@forge/bridge';

const STALE_OPTIONS = [
  { label: 'Stale after 3 days', value: '3' },
  { label: 'Stale after 7 days', value: '7' },
  { label: 'Stale after 14 days', value: '14' }
];

/** UI Kit selects hand back { label, value } (or just the value, depending on version). */
function optionValue(option) {
  if (!option) return null;
  return typeof option === 'object' ? option.value : option;
}

function riskAppearance(level) {
  if (level === 'High') return 'removed';
  if (level === 'Medium') return 'moved';
  return 'success';
}

const GlobalPage = () => {
  const [booting, setBooting] = useState(true);
  const [me, setMe] = useState(null);
  const [people, setPeople] = useState([]);
  const [personOption, setPersonOption] = useState(null);
  const [staleOption, setStaleOption] = useState(STALE_OPTIONS[1]);
  const [brief, setBrief] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const [projects, setProjects] = useState([]);
  const [projectOption, setProjectOption] = useState(null);
  const [saving, setSaving] = useState(false);
  const [savedKey, setSavedKey] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const data = await invoke('bootstrap');
        setMe(data.me);
        const options = (data.people || []).map((person) => ({
          label: person.displayName,
          value: person.accountId
        }));
        setPeople(options);
        const mine = options.find((option) => option.value === data.me.accountId);
        setPersonOption(mine || options[0] || null);
      } catch (e) {
        setError(e.message);
      } finally {
        setBooting(false);
      }
    })();
  }, []);

  const buildBrief = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSavedKey(null);
    try {
      const accountId = optionValue(personOption) || me?.accountId;
      const data = await invoke('buildBrief', {
        accountId,
        staleDays: Number(optionValue(staleOption) || 7)
      });
      setBrief(data);
      try {
        const projectData = await invoke('listProjects');
        setProjects(
          (projectData.projects || []).map((project) => ({
            label: `${project.name} (${project.key})`,
            value: project.key
          }))
        );
      } catch (projectError) {
        // Creating the handover issue is optional; the brief still works.
        setProjects([]);
      }
    } catch (e) {
      setError(e.message);
      setBrief(null);
    } finally {
      setLoading(false);
    }
  }, [personOption, staleOption, me]);

  const saveBrief = useCallback(async () => {
    const projectKey = optionValue(projectOption);
    if (!projectKey) {
      setError('Choose a project first.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await invoke('createBriefIssue', {
        accountId: optionValue(personOption) || me?.accountId,
        staleDays: Number(optionValue(staleOption) || 7),
        projectKey
      });
      setSavedKey(result.key);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }, [projectOption, personOption, staleOption, me]);

  if (booting) {
    return (
      <Box padding="space.400">
        <Spinner size="medium" label="Loading Baton" />
      </Box>
    );
  }

  return (
    <Box padding="space.400">
      <Stack space="space.300">
        <Stack space="space.100">
          <Heading size="large">Baton</Heading>
          <Text>
            Hand over work with context, not guesswork. Baton reads the open Jira work of one
            person and shows what is in flight, what was already decided, what nobody answered,
            and what to do first.
          </Text>
        </Stack>

        <Stack space="space.200">
          <Select
            label="Whose work is being handed over?"
            options={people}
            value={personOption}
            onChange={setPersonOption}
            placeholder="Choose a person"
          />
          <Select
            label="Freshness"
            options={STALE_OPTIONS}
            value={staleOption}
            onChange={setStaleOption}
          />
          <Inline>
            <Button appearance="primary" onClick={buildBrief} isDisabled={loading || !personOption}>
              Build handover brief
            </Button>
          </Inline>
        </Stack>

        {loading && <Spinner size="medium" label="Reading Jira work" />}

        {error && (
          <SectionMessage appearance="error" title="Baton could not finish">
            <Text>{error}</Text>
          </SectionMessage>
        )}

        {!loading && !brief && !error && (
          <EmptyState
            header="Nobody forgets to write a handover. They just run out of time."
            description="Pick a person and press Build handover brief. Baton reads only what you are allowed to see in Jira."
          />
        )}

        {brief && (
          <Stack space="space.400">
            <Stack space="space.100">
              <Heading size="medium">
                {brief.person.displayName}: {brief.summary.total} open issues
              </Heading>
              <Inline space="space.100">
                <Lozenge appearance="inprogress">{brief.summary.inFlight} in flight</Lozenge>
                <Lozenge appearance="removed">{brief.summary.blocked} blocked</Lozenge>
                <Lozenge appearance="moved">{brief.summary.overdue} overdue</Lozenge>
                <Lozenge appearance="default">
                  {brief.summary.stale} quiet for {brief.staleDays}+ days
                </Lozenge>
                <Lozenge>{brief.commentsRead} comments read</Lozenge>
              </Inline>
            </Stack>

            <Stack space="space.100">
              <Heading size="small">Do these first</Heading>
              <List>
                {brief.plan.map((step, index) => (
                  <ListItem key={`plan-${index}`}>
                    <Text>{step}</Text>
                  </ListItem>
                ))}
              </List>
            </Stack>

            <Tabs id="brief-tabs">
              <TabList>
                <Tab>In flight</Tab>
                <Tab>Decisions</Tab>
                <Tab>Open questions</Tab>
                <Tab>Gaps</Tab>
                <Tab>People</Tab>
                <Tab>Activity</Tab>
              </TabList>

              <TabPanel>
                <DynamicTable
                  head={{
                    cells: [
                      { key: 'key', content: 'Issue', width: 12 },
                      { key: 'summary', content: 'Summary', width: 34 },
                      { key: 'status', content: 'Status', width: 14 },
                      { key: 'due', content: 'Due', width: 12 },
                      { key: 'risk', content: 'Risk', width: 10 },
                      { key: 'why', content: 'Why', width: 30 }
                    ]
                  }}
                  rows={brief.issues.slice(0, 20).map((issue, index) => ({
                    key: `issue-${index}`,
                    cells: [
                      { key: 'key', content: issue.key },
                      { key: 'summary', content: issue.summary },
                      { key: 'status', content: issue.status },
                      { key: 'due', content: issue.duedate || '-' },
                      {
                        key: 'risk',
                        content: `${brief.risks[issue.key].level} ${brief.risks[issue.key].score}`
                      },
                      {
                        key: 'why',
                        content: brief.risks[issue.key].reasons.join('; ') || 'No risk signals'
                      }
                    ]
                  }))}
                  rowsPerPage={8}
                />
              </TabPanel>

              <TabPanel>
                {brief.decisions.length === 0 ? (
                  <Text>
                    No decision was written into a comment. Treat the current setup as undecided
                    and confirm it with the owner before changing it.
                  </Text>
                ) : (
                  <List>
                    {brief.decisions.map((decision) => (
                      <ListItem key={`decision-${decision.commentId}`}>
                        <Text>
                          <Strong>{decision.issueKey}</Strong> &quot;{decision.sentence}&quot; by{' '}
                          {decision.author}
                        </Text>
                      </ListItem>
                    ))}
                  </List>
                )}
              </TabPanel>

              <TabPanel>
                {brief.openQuestions.length === 0 ? (
                  <Text>No unanswered question was found in the comments Baton read.</Text>
                ) : (
                  <List>
                    {brief.openQuestions.map((question) => (
                      <ListItem key={`question-${question.commentId}`}>
                        <Text>
                          <Strong>{question.issueKey}</Strong> &quot;{question.sentence}&quot; asked
                          by {question.author}, {question.ageDays} days ago and still unanswered
                        </Text>
                      </ListItem>
                    ))}
                  </List>
                )}
              </TabPanel>

              <TabPanel>
                {brief.gaps.length === 0 ? (
                  <Text>Every open issue has a due date, a recent update and a usable description.</Text>
                ) : (
                  <List>
                    {brief.gaps.map((gap) => (
                      <ListItem key={`gap-${gap.key}`}>
                        <Text>
                          <Strong>{gap.key}</Strong> {gap.summary}: {gap.gaps.join('; ')}
                        </Text>
                      </ListItem>
                    ))}
                  </List>
                )}
              </TabPanel>

              <TabPanel>
                <List>
                  {brief.people.map((person) => (
                    <ListItem key={`person-${person.accountId}`}>
                      <Text>
                        <Strong>{person.name}</Strong> wrote {person.comments} comments across{' '}
                        {person.issues.slice(0, 5).join(', ')}
                      </Text>
                    </ListItem>
                  ))}
                </List>
              </TabPanel>

              <TabPanel>
                <List>
                  {brief.activity.map((event, index) => (
                    <ListItem key={`activity-${index}`}>
                      <Text>
                        <Strong>{event.key}</Strong> {event.author}: {event.text}
                      </Text>
                    </ListItem>
                  ))}
                </List>
              </TabPanel>
            </Tabs>

            <Stack space="space.100">
              <Heading size="small">Keep this brief</Heading>
              <Text>
                Saving writes the brief as a Jira issue, so the next person finds it next to the
                work instead of in a chat history.
              </Text>
              <Select
                label="Project"
                options={projects}
                value={projectOption}
                onChange={setProjectOption}
                placeholder={projects.length ? 'Choose a project' : 'No project available'}
              />
              <Inline>
                <LoadingButton
                  appearance="default"
                  onClick={saveBrief}
                  isLoading={saving}
                  isDisabled={!projectOption}
                >
                  Save as Jira issue
                </LoadingButton>
              </Inline>
              {savedKey && (
                <SectionMessage appearance="success" title="Handover issue created">
                  <Text>
                    Baton created <Strong>{savedKey}</Strong>. Paste it into your out-of-office
                    message.
                  </Text>
                </SectionMessage>
              )}
            </Stack>
          </Stack>
        )}
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <GlobalPage />
  </React.StrictMode>
);
