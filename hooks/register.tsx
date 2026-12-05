import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { AgentState, TeamRun } from '../types'

const PANE = 'agent-team'
const TITLE = 'Agent team'

const ORCH = 'course-orchestrator'
const TEAM = [
  { name: ORCH, label: 'Orchestrator', role: 'Scores & recommends', model: 'Opus' },
  { name: 'course-ai-automation', label: 'AI Automation (n8n)', role: 'Fetches its course page', model: 'Haiku' },
  { name: 'course-claude-orchestration', label: 'Claude AI Orchestration', role: 'Fetches its course page', model: 'Haiku' },
  { name: 'course-copilot', label: 'Microsoft Copilot', role: 'Fetches its course page', model: 'Haiku' },
] as const
const WORKERS = TEAM.filter(a => a.name !== ORCH).map(a => a.name as string)

const emptyRun = (): TeamRun => ({
  agents: Object.fromEntries(TEAM.map(a => [a.name, { status: 'waiting' }])),
  orchestratorIsSubagent: false,
})

// Change the tag when TeamRun's fields change: it declines older stored values.
const runAtom = atom({ plugin: 'agent-team-panel', key: 'run' } as const, emptyRun(), {
  shape: 'run-3',
})
const nowAtom = atom({ plugin: 'agent-team-panel', key: 'now' } as const, 0, {
  shape: 'now-1',
})

// Agent types may arrive bare or prefixed (e.g. "plugin:course-copilot").
const teamName = (agentType: string | undefined): string | undefined =>
  TEAM.find(a => agentType === a.name || agentType?.endsWith(`:${a.name}`))?.name

const isBusy = (run: TeamRun) => Object.values(run.agents).some(a => a.status === 'running')

const parseResult = (text: string | undefined) => {
  if (!text) return {}
  const rec = text.match(/Recommended course:\s*\**\s*([^\n*]+)/i)?.[1]?.trim()
  const path = text.match(/outputs[\\/]recommendations[\\/][^\s`)'"]+\.md/)?.[0]
  return { recommended: rec, savedPath: path }
}

const fmtTokens = (n: number) =>
  n < 1000 ? `${n}` : n < 1_000_000 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1_000_000).toFixed(2)}M`

let ticker: Timer | undefined

// Reads each team agent's input / output tokens from the engine's agent list.
async function refreshTokens($: EngineInterface) {
  const run = await read($, runAtom)
  if (!Object.values(run.agents).some(a => a.agentId)) return
  const list = await $.agent.list()
  const byId = new Map(list.map(info => [info.id, info.usage]))
  await update($, runAtom, prev => {
    const agents = { ...prev.agents }
    for (const [name, a] of Object.entries(agents)) {
      const usage = a.agentId ? byId.get(a.agentId) : undefined
      if (!usage || usage.length === 0) continue
      let input = 0
      let cached = 0
      let output = 0
      for (const u of usage) {
        input += u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
        cached += u.cache_read_input_tokens
        output += u.output_tokens
      }
      // Keep the highest reading: the row may drop once the agent ends.
      if (input + output >= (a.tokensIn ?? 0) + (a.tokensOut ?? 0)) {
        agents[name] = { ...a, tokensIn: input, tokensCached: cached, tokensOut: output }
      }
    }
    return { ...prev, agents }
  })
}

async function tick($: EngineInterface) {
  await refreshTokens($).catch(() => undefined)
  const t = await $.clock.now()
  await update($, nowAtom, () => t)
}

async function startTicking($: EngineInterface) {
  if (ticker) return
  ticker = $.clock.every(1000, () => {
    void tick($)
  })
}

async function stopTickingIfIdle($: EngineInterface) {
  if (!isBusy(await read($, runAtom))) {
    ticker?.cancel()
    ticker = undefined
    await tick($)
  }
}

async function markStart($: EngineInterface, name: string, viaSubagent: boolean, agentId?: string) {
  const t = await $.clock.now()
  await update($, runAtom, prev => {
    // A new run: the orchestrator starts, or a worker starts while nothing runs.
    const fresh = name === ORCH || !isBusy(prev)
    const run: TeamRun = fresh ? emptyRun() : { ...prev, agents: { ...prev.agents } }
    run.agents[name] = { status: 'running', startedAt: t, agentId }
    if (name === ORCH) run.orchestratorIsSubagent = viaSubagent
    // Workers started straight from the main thread (claude --agent course-orchestrator).
    if (name !== ORCH && run.agents[ORCH]?.status === 'waiting') {
      run.agents[ORCH] = { status: 'running', startedAt: t }
      run.orchestratorIsSubagent = false
    }
    return run
  })
  await update($, nowAtom, () => t)
  void $.ui.open({ id: PANE, title: TITLE })
  await startTicking($)
}

async function markDone($: EngineInterface, name: string, finalText?: string) {
  await refreshTokens($).catch(() => undefined)
  const t = await $.clock.now()
  await update($, runAtom, prev => {
    const before: AgentState = prev.agents[name] ?? { status: 'waiting' }
    const run: TeamRun = { ...prev, agents: { ...prev.agents } }
    run.agents[name] = { ...before, status: 'done', endedAt: t }
    if (name === ORCH) Object.assign(run, parseResult(finalText))
    return run
  })
  await stopTickingIfIdle($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'agent-team',
      description: 'Show the course-recommender agent team panel',
    })
    return next(e)
  })

  on('command.run', { command: 'agent-team' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Agent team panel opened.' }
  })

  on('classic.SubagentStart', async ($, e, next) => {
    const name = teamName(e.agent_type)
    // The panel must never hold up or break a subagent.
    if (name) await markStart($, name, true, e.agent_id).catch(() => undefined)
    return next(e)
  })

  on('classic.SubagentStop', async ($, e, next) => {
    const name = teamName(e.agent_type)
    if (name) await markDone($, name, e.last_assistant_message).catch(() => undefined)
    return next(e)
  })

  // When the orchestrator IS the main session, it has no SubagentStop:
  // it is done when its turn ends after all three workers finished.
  on('turn.complete', async ($, e, next) => {
    const run = await read($, runAtom)
    const orch = run.agents[ORCH]
    const workersDone = WORKERS.every(w => run.agents[w]?.status === 'done')
    if (orch?.status === 'running' && !run.orchestratorIsSubagent && workersDone) {
      await markDone($, ORCH, e.answer)
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const run = await read($, runAtom)
    const now = await read($, nowAtom)

    const secs = (a: AgentState) => {
      if (!a.startedAt) return ''
      const end = a.endedAt ?? Math.max(now, a.startedAt)
      return `${Math.max(0, Math.round((end - a.startedAt) / 1000))}s`
    }
    const statusLine = (a: AgentState) =>
      a.status === 'running'
        ? { text: `● Running · ${secs(a)}`, color: 'warning' as const }
        : a.status === 'done'
          ? { text: `✓ Done · ${secs(a)}`, color: 'success' as const }
          : { text: '○ Waiting', color: 'inactive' as const }

    const card = (a: (typeof TEAM)[number]) => {
      const state = run.agents[a.name] ?? { status: 'waiting' as const }
      const s = statusLine(state)
      return (
        <Box flexDirection="column" borderStyle="round" paddingX={1}>
          <Text weight="bold">{a.label}</Text>
          <Text dimColor>
            {a.role} · {a.model}
          </Text>
          {state.tokensIn !== undefined && (
            <Text dimColor>
              In {fmtTokens(state.tokensIn)} ({fmtTokens(state.tokensCached ?? 0)} cached) · Out{' '}
              {fmtTokens(state.tokensOut ?? 0)}
            </Text>
          )}
          <Text color={s.color}>{s.text}</Text>
        </Box>
      )
    }

    const anyStarted = Object.values(run.agents).some(a => a.status !== 'waiting')
    const doneCount = WORKERS.filter(w => run.agents[w]?.status === 'done').length
    const counted = Object.values(run.agents).filter(a => a.tokensIn !== undefined)
    const totalIn = counted.reduce((n, a) => n + (a.tokensIn ?? 0), 0)
    const totalOut = counted.reduce((n, a) => n + (a.tokensOut ?? 0), 0)

    return (
      <Box flexDirection="column">
        {!anyStarted && (
          <Text dimColor>Idle. Ask for a course recommendation to start the team.</Text>
        )}
        {card(TEAM[0])}
        <Text dimColor>  ↓ dispatches 3 subagents in parallel ({doneCount}/3 done)</Text>
        {TEAM.slice(1).map(card)}
        {counted.length > 0 && (
          <Text dimColor>
            Team total: In {fmtTokens(totalIn)} · Out {fmtTokens(totalOut)}
            {run.agents[ORCH]?.tokensIn === undefined && run.agents[ORCH]?.status !== 'waiting'
              ? ' (subagents only; the main-session orchestrator is not counted)'
              : ''}
          </Text>
        )}
        {run.recommended && (
          <Box flexDirection="column" borderStyle="round" paddingX={1}>
            <Text dimColor>Recommended</Text>
            <Text weight="bold" color="success">
              {run.recommended}
            </Text>
            {run.savedPath && <Text dimColor>Saved: {run.savedPath}</Text>}
          </Box>
        )}
      </Box>
    )
  })
}
