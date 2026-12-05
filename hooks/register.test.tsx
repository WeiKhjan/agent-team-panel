import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'agent-team-panel',
  component: 'Pane',
  requestId: 'agent-team',
  props: {
    title: 'Agent team',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('the panel follows the team through a run, on every surface', async ($, on) => {
  let opened = 0
  on('ui.open', () => {
    opened++
    return { value: { isPlaced: true } }
  })
  // The engine's own answers beneath the plugin.
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  let t = 1_000_000
  on('clock.now', () => ({ value: (t += 5000) }))
  on('clock.every', () => ({ deny: 'no ticking in tests' }))
  // The engine's agent list, with each agent's per-request usage.
  const use = (input: number, read: number, write: number, output: number) => [
    { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: output },
  ]
  const usage: Record<string, ReturnType<typeof use>> = {
    o1: use(2_000, 25_000, 3_000, 4_000),
    w1: use(1_000, 10_000, 1_345, 900),
    w2: use(500, 0, 300, 100),
    w3: use(100, 1_000, 400, 0),
  }
  on('agent.list', () => ({
    value: Object.entries(usage).map(([id, u]) => ({ id, usage: u })) as never,
  }))

  // Orchestrator starts as a subagent (the /recommend-course path).
  await $.classic.SubagentStart({ agent_id: 'o1', agent_type: 'course-orchestrator' })
  await $.classic.SubagentStart({ agent_id: 'w1', agent_type: 'course-copilot' })
  await $.classic.SubagentStart({ agent_id: 'w2', agent_type: 'course-ai-automation' })
  await $.classic.SubagentStop({
    agent_id: 'w1',
    agent_type: 'course-copilot',
    stop_hook_active: false,
    agent_transcript_path: '/t',
  })
  expect(opened > 0).toBe(true)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /1\/3 done/ }))?.text).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /Done/ }))?.text).toMatch(/^✓ Done/)
    expect((await ui.find({ type: 'Text', text: /Running/ }))?.text).toMatch(/^● Running/)
    expect((await ui.find({ type: 'Text', text: /Waiting/ }))?.text).toBe('○ Waiting')
    await ui.unmount()
  }

  // Remaining workers finish, then the orchestrator reports.
  for (const [id, type] of [
    ['w2', 'course-ai-automation'],
    ['w3', 'course-claude-orchestration'],
  ] as const) {
    await $.classic.SubagentStart({ agent_id: id, agent_type: type })
    await $.classic.SubagentStop({
      agent_id: id,
      agent_type: type,
      stop_hook_active: false,
      agent_transcript_path: '/t',
    })
  }
  await $.classic.SubagentStop({
    agent_id: 'o1',
    agent_type: 'course-orchestrator',
    stop_hook_active: false,
    agent_transcript_path: '/t',
    last_assistant_message:
      '## Recommended course: Mastering Claude & Multi Agent Orchestration\n...\nSaved report: C:\\x\\outputs\\recommendations\\2026-12-06-ops.md',
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /3\/3 done/ }))?.text).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^In 12\.3k/ }))?.text).toBe('In 12.3k (10.0k cached) · Out 900')
  expect((await ui.find({ type: 'Text', text: /^In 30\.0k/ }))?.text).toBe('In 30.0k (25.0k cached) · Out 4.0k')
  // In: 30,000 + 12,345 + 800 + 1,500 = 44,645; Out: 4,000 + 900 + 100 + 0
  expect((await ui.find({ type: 'Text', text: /Team total/ }))?.text).toBe('Team total: In 44.6k · Out 5.0k')
  expect((await ui.find({ type: 'Text', text: /^Recommended$/ }))?.text).toBe('Recommended')
  expect((await ui.find({ type: 'Text', text: /Mastering/ }))?.text).toBe(
    'Mastering Claude & Multi Agent Orchestration',
  )
  expect((await ui.find({ type: 'Text', text: /Saved:/ }))?.text).toBe(
    'Saved: outputs\\recommendations\\2026-12-06-ops.md',
  )
  expect(await ui.find({ type: 'Text', text: /Running/ })).toBeUndefined()
  await ui.unmount()
})

test('other subagents leave the panel alone', async ($, on) => {
  let opened = 0
  on('ui.open', () => {
    opened++
    return { value: { isPlaced: true } }
  })
  // The engine's own answers beneath the plugin.
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  let t = 1_000_000
  on('clock.now', () => ({ value: (t += 5000) }))
  on('clock.every', () => ({ deny: 'no ticking in tests' }))
  await $.classic.SubagentStart({ agent_id: 'x', agent_type: 'Explore' })
  expect(opened).toBe(0)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Idle/ }))?.text).toBeDefined()
  await ui.unmount()
})
