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
  ]) {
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
