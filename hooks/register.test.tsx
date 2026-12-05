import { expect, test } from 'claude-code/testing'

import { headlineOf, parseAgentFile, resolveTeam, savedPathOf } from './register'

const PANE = {
  plugin: 'agent-team-panel',
  component: 'Pane',
  requestId: 'agent-team',
  props: {
    title: 'Agent team',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const CWD = 'C:\\proj'

// The course-recommender project: an orchestrator with three named subagents.
const COURSE_FILES: Record<string, string> = {
  'course-orchestrator.md': `---
name: course-orchestrator
label: Orchestrator
role: Scores & recommends
description: Main agent. Recommends the best course for a client.
tools: Agent(course-ai-automation, course-claude-orchestration, course-copilot), Read, Write
model: opus
---
body`,
  'course-ai-automation.md': `---
name: course-ai-automation
label: AI Automation (n8n)
description: Retrieves the program info of one course.
tools: WebFetch
model: haiku
---`,
  'course-claude-orchestration.md': `---
name: course-claude-orchestration
label: Claude AI Orchestration
description: Retrieves the program info of one course.
tools: WebFetch
model: haiku
---`,
  'course-copilot.md': `---
name: course-copilot
label: Microsoft Copilot
description: Retrieves the program info of one course.
tools: WebFetch
model: haiku
---`,
}

// A differently shaped project: tools as a YAML list, no labels, a loose agent.
const OTHER_FILES: Record<string, string> = {
  'lead.md': `---
name: lead
description: Plans the article and hands out the work. Then checks it.
tools:
  - Agent(writer, reviewer)
  - Read
model: sonnet
---`,
  'writer.md': `---
name: writer
description: Writes the draft.
model: haiku
---`,
  'reviewer.md': `---
name: reviewer
description: Reviews the draft.
---`,
  'helper.md': `---
name: helper
description: Answers quick questions.
---`,
  'notes.txt': 'not an agent',
}

// An orchestrator with no tools line (it inherits Agent) that names its team in
// its text, and a subagent that names the orchestrator back.
const INHERIT_FILES: Record<string, string> = {
  'boss.md': `---
name: boss
description: Lead assessor. Coordinates the screeners (screener-a, screener-b), weighs their findings.
model: sonnet
---
Brief screener-a and screener-b in parallel.`,
  'screener-a.md': `---
name: screener-a
description: Screens one thing. Briefed by boss.
tools: WebSearch, Read
model: haiku
---`,
  'screener-b.md': `---
name: screener-b
description: Screens another thing.
model: haiku
---
Report back to boss.`,
}

type Body = Extract<Parameters<typeof test>[1], (...args: any) => any>
type Engine = Parameters<Body>[0]
type Mock = Parameters<Body>[1]

type Usage = { input_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number; output_tokens: number }[]
const COST: Record<string, number> = { o1: 0.1234, w1: 0.0123, w2: 0.002, w3: 1.5 }

/** Stands in for the engine beneath the plugin, with a project's agent files. */
async function startProject(
  $: Engine,
  on: Mock,
  files: Record<string, string> | undefined,
  usage: Record<string, Usage> = {},
  // The REPL starts with a terminal and a person; the desktop app and the SDK
  // start with neither and attach their screen afterwards.
  start: { surface: 'desktop' | null; isInteractive: boolean } = { surface: 'desktop', isInteractive: true },
  // More of each agent's row in the engine's agent list (description, model).
  info: Record<string, { description?: string; model?: string }> = {},
) {
  const opened = { count: 0 }
  on('command.register', () => ({ value: { command: 'agent-team' } }))
  on('ui.open', () => {
    opened.count++
    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.list', () =>
    files
      ? { value: Object.keys(files).map(name => ({ name, kind: 'file', size: 1 })) as never }
      : { deny: 'no such folder' },
  )
  on('fs.read', (_, e) => {
    const name = e.path.split(/[\\/]/).pop() ?? ''
    return files?.[name] !== undefined ? { value: files[name] } : { deny: 'missing' }
  })
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  let t = 1_000_000
  on('clock.now', () => ({ value: (t += 5000) }))
  on('clock.every', () => ({ deny: 'no ticking in tests' }))
  on('agent.list', () => ({
    value: [...new Set([...Object.keys(usage), ...Object.keys(info)])].map(id => ({
      id,
      ...info[id],
      ...(usage[id] ? { usage: usage[id], cost: { usd: COST[id] ?? 0 } } : {}),
    })) as never,
  }))
  await $.session.start({ cwd: CWD, ...start })
  return opened
}

const stop = (agent_id: string, agent_type: string, last_assistant_message?: string) => ({
  agent_id,
  agent_type,
  stop_hook_active: false,
  agent_transcript_path: '/t',
  last_assistant_message,
})

test('reads an agent file: label, role, model, and who it may start', () => {
  const lead = parseAgentFile('lead.md', OTHER_FILES['lead.md'] as string)
  expect(lead?.name).toBe('lead')
  expect(lead?.label).toBe('lead')
  expect(lead?.role).toBe('Plans the article and hands out the work.')
  expect(lead?.model).toBe('Sonnet')
  expect(lead?.isOrchestrator).toBe(true)
  expect(lead?.children).toEqual(['writer', 'reviewer'])

  const orch = parseAgentFile('x.md', COURSE_FILES['course-orchestrator.md'] as string)
  expect(orch?.label).toBe('Orchestrator')
  expect(orch?.children).toEqual(['course-ai-automation', 'course-claude-orchestration', 'course-copilot'])

  expect(parseAgentFile('writer.md', OTHER_FILES['writer.md'] as string)?.isOrchestrator).toBe(false)
  expect(parseAgentFile('notes.txt', 'no frontmatter')).toBeUndefined()

  expect(headlineOf('Intro line\n## Recommended course: **Copilot**\nmore')).toBe(
    'Recommended course: Copilot',
  )
  expect(savedPathOf('Saved report: C:\\proj\\outputs\\r.md', CWD)).toBe('outputs\\r.md')
})

test('the course team: a full run, on every surface', async ($, on) => {
  const use = (input: number, read: number, write: number, output: number): Usage => [
    { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: output },
  ]
  const opened = await startProject($, on, COURSE_FILES, {
    o1: use(2_000, 25_000, 3_000, 4_000),
    w1: use(1_000, 10_000, 1_345, 900),
    w2: use(500, 0, 300, 100),
    w3: use(100, 1_000, 400, 0),
  })

  // Before anything runs: four waiting cards with the files' labels.
  const idle = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await idle.find({ type: 'Text', text: /^Idle/ }))?.text).toBeDefined()
  expect((await idle.find({ type: 'Text', text: /^Microsoft Copilot$/ }))?.text).toBeDefined()
  expect((await idle.find({ type: 'Text', text: /dispatches/ }))?.text).toBe('  ↓ dispatches 3 subagents (0/3 done)')
  await idle.unmount()

  await $.classic.SubagentStart({ agent_id: 'o1', agent_type: 'course-orchestrator' })
  await $.classic.SubagentStart({ agent_id: 'w1', agent_type: 'course-copilot' })
  await $.classic.SubagentStart({ agent_id: 'w2', agent_type: 'course-ai-automation' })
  await $.classic.SubagentStop(stop('w1', 'course-copilot'))
  expect(opened.count > 0).toBe(true)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /dispatches/ }))?.text).toBe('  ↓ dispatches 3 subagents (1/3 done)')
    expect((await ui.find({ type: 'Text', text: /Done/ }))?.text).toMatch(/^✓ Done/)
    expect((await ui.find({ type: 'Text', text: /Running/ }))?.text).toMatch(/^● Running/)
    expect((await ui.find({ type: 'Text', text: /Waiting/ }))?.text).toBe('○ Waiting')
    expect((await ui.find({ type: 'Text', text: /Opus/ }))?.text).toBe('Scores & recommends · Opus')
    await ui.unmount()
  }

  for (const [id, type] of [
    ['w2', 'course-ai-automation'],
    ['w3', 'course-claude-orchestration'],
  ] as const) {
    await $.classic.SubagentStart({ agent_id: id, agent_type: type })
    await $.classic.SubagentStop(stop(id, type))
  }
  await $.classic.SubagentStop(
    stop(
      'o1',
      'course-orchestrator',
      '## Recommended course: Mastering Claude & Multi Agent Orchestration\n...\nSaved report: C:\\proj\\outputs\\recommendations\\2026-12-06-ops.md',
    ),
  )

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /dispatches/ }))?.text).toBe('  ↓ dispatches 3 subagents (3/3 done)')
  expect((await ui.find({ type: 'Text', text: /^In 12\.3k/ }))?.text).toBe('In 12.3k (10.0k cached) · Out 900 · $0.012')
  expect((await ui.find({ type: 'Text', text: /^In 30\.0k/ }))?.text).toBe('In 30.0k (25.0k cached) · Out 4.0k · $0.123')
  // In: 30,000 + 12,345 + 800 + 1,500 = 44,645; Out: 4,000 + 900 + 100 + 0; USD: 0.1234 + 0.0123 + 0.002 + 1.5
  expect((await ui.find({ type: 'Text', text: /Team total/ }))?.text).toBe('Team total: In 44.6k · Out 5.0k · ≈ $1.64')
  expect((await ui.find({ type: 'Text', text: /^Result$/ }))?.text).toBe('Result')
  expect((await ui.find({ type: 'Text', text: /Mastering/ }))?.text).toBe(
    'Recommended course: Mastering Claude & Multi Agent Orchestration',
  )
  expect((await ui.find({ type: 'Text', text: /Saved:/ }))?.text).toBe(
    'Saved: outputs\\recommendations\\2026-12-06-ops.md',
  )
  expect(await ui.find({ type: 'Text', text: /Running/ })).toBeUndefined()
  await ui.unmount()
})

test('another team shape: YAML tools list, main-session lead, a loose agent', async ($, on) => {
  await startProject($, on, OTHER_FILES)

  // The lead runs as the main session: only its subagents raise events.
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'writer' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /dispatches/ }))?.text).toBe('  ↓ dispatches 2 subagents (0/2 done)')
  expect((await ui.find({ type: 'Text', text: /^lead$/ }))?.text).toBe('lead')
  expect((await ui.find({ type: 'Text', text: /Plans the article/ }))?.text).toBe(
    'Plans the article and hands out the work. · Sonnet',
  )
  expect((await ui.find({ type: 'Text', text: /^Other agents$/ }))?.text).toBe('Other agents')
  expect((await ui.find({ type: 'Text', text: /^helper$/ }))?.text).toBe('helper')
  // lead (main session) and writer run; reviewer and helper wait.
  expect((await ui.find({ type: 'Text', text: /Waiting/ }))?.text).toBe('○ Waiting')
  expect((await ui.find({ type: 'Text', text: /Running/ }))?.text).toMatch(/^● Running/)
  await ui.unmount()
})

test('an orchestrator with no tools line, run as the main session', async ($, on) => {
  const defs = resolveTeam(INHERIT_FILES)
  expect(defs.find(d => d.name === 'boss')?.children).toEqual(['screener-a', 'screener-b'])
  expect(defs.find(d => d.name === 'screener-b')?.isOrchestrator).toBe(false)
  expect(resolveTeam(OTHER_FILES).find(d => d.name === 'helper')?.isOrchestrator).toBe(false)

  await startProject($, on, INHERIT_FILES)
  await $.classic.SubagentStart({ agent_id: 's1', agent_type: 'screener-a' })
  await $.classic.SubagentStart({ agent_id: 's2', agent_type: 'screener-b' })

  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /dispatches/ }))?.text).toBe('  ↓ dispatches 2 subagents (0/2 done)')
  expect(await ui.find({ type: 'Text', text: /Waiting/ })).toBeUndefined()
  await ui.unmount()

  await $.classic.SubagentStop(stop('s1', 'screener-a'))
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /dispatches/ }))?.text).toBe('  ↓ dispatches 2 subagents (1/2 done)')
  // boss is the main session: it runs until its own turn ends.
  expect((await ui.find({ type: 'Text', text: /^boss$/ }))?.text).toBe('boss')
  expect((await ui.find({ type: 'Text', text: /Running/ }))?.text).toMatch(/^● Running/)
  await ui.unmount()
})

test('a project with agents gets the panel when the session starts', async ($, on) => {
  const opened = await startProject($, on, COURSE_FILES)
  expect(opened.count).toBe(1)
})

test('it opens at start in the desktop app too, before a surface attaches', async ($, on) => {
  const opened = await startProject($, on, COURSE_FILES, {}, { surface: null, isInteractive: false })
  expect(opened.count).toBe(1)
})

test('agents Claude starts on the spot get their own cards', async ($, on) => {
  const opened = await startProject(
    $,
    on,
    COURSE_FILES,
    { a1: [{ input_tokens: 1_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 200 }] },
    undefined,
    { a1: { description: "Lotus's Farm Fresh prices", model: 'claude-haiku-5-5' } },
  )
  const atStart = opened.count
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'general-purpose' })
  expect(opened.count).toBe(atStart + 1)

  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Other agents/ }))?.text).toBe('Other agents (0/1 on-the-spot done)')
  expect((await ui.find({ type: 'Text', text: /Farm Fresh/ }))?.text).toBe("Lotus's Farm Fresh prices")
  expect((await ui.find({ type: 'Text', text: /^general-purpose/ }))?.text).toBe('general-purpose · Haiku')
  expect((await ui.find({ type: 'Text', text: /Running/ }))?.text).toMatch(/^● Running/)
  // The project's own team is untouched: still waiting.
  expect((await ui.find({ type: 'Text', text: /dispatches/ }))?.text).toBe('  ↓ dispatches 3 subagents (0/3 done)')
  await ui.unmount()

  await $.classic.SubagentStop(stop('a1', 'general-purpose'))
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /^Other agents/ }))?.text).toBe('Other agents (1/1 on-the-spot done)')
  expect((await ui.find({ type: 'Text', text: /Done/ }))?.text).toMatch(/^✓ Done/)
  expect((await ui.find({ type: 'Text', text: /^In 1\.0k/ }))?.text).toBe('In 1.0k (0 cached) · Out 200 · $0.000')
  await ui.unmount()
})

test('a project with no agents folder says so, then shows on-the-spot agents', async ($, on) => {
  const opened = await startProject($, on, undefined)
  // Nothing to show yet, so it doesn't open by itself.
  expect(opened.count).toBe(0)

  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /No agents found/ }))?.text).toBe(
    'No agents found in .claude/agents of this project.',
  )
  await ui.unmount()

  await $.classic.SubagentStart({ agent_id: 'x', agent_type: 'Explore' })
  expect(opened.count).toBe(1)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /No agents found/ })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /^Explore$/ }))?.text).toBe('Explore')
  await ui.unmount()
})
