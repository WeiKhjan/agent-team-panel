import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, Timer } from 'claude-code'

import type { AgentDef, AgentState, ExtraAgent, TeamConfig, TeamRun } from '../types'

const PANE = 'agent-team'
const TITLE = 'Agent team'
const AGENTS_DIR = '.claude/agents'

// Change a tag when its type's fields change: it declines older stored values.
const teamAtom = atom(
  { plugin: 'agent-team-panel', key: 'team' } as const,
  { cwd: '', defs: [] } as TeamConfig,
  { shape: 'team-1' },
)
const runAtom = atom(
  { plugin: 'agent-team-panel', key: 'run' } as const,
  { agents: {} } as TeamRun,
  { shape: 'run-5' },
)
const nowAtom = atom({ plugin: 'agent-team-panel', key: 'now' } as const, 0, {
  shape: 'now-1',
})

// ---------- Reading the project's agent files ----------

const unquote = (v: string) => v.trim().replace(/^["']|["']$/g, '')

const capitalise = (v: string) => v.charAt(0).toUpperCase() + v.slice(1)

const shortRole = (description: string) => {
  const first = description.split(/(?<=[.!?])\s/)[0] ?? description
  return first.length > 70 ? `${first.slice(0, 67)}…` : first
}

/** Reads one agent file's frontmatter: name, label, role, description, model, tools. */
export function parseAgentFile(fileName: string, text: string): AgentDef | undefined {
  const m = text.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---/)
  if (!m) return undefined
  const front = m[1] ?? ''
  const field = (key: string) => {
    const line = front.match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'))
    return line ? unquote(line[1] ?? '') : undefined
  }
  const name = field('name') || fileName.replace(/\.md$/i, '')
  // tools may be a comma string or a YAML list; read the whole tools block.
  const toolsBlock = front.match(/^tools:[^\n]*(?:\n[ \t]+-[^\n]*)*/m)?.[0] ?? ''
  const call = toolsBlock.match(/\b(?:Agent|Task)\(([^)]*)\)/)
  const isOrchestrator = !!call || /\b(?:Agent|Task)\b/.test(toolsBlock)
  const children = call ? (call[1] ?? '').split(',').map(s => unquote(s)).filter(Boolean) : []
  const model = field('model')
  return {
    name,
    label: field('label') || name,
    role: field('role') || shortRole(field('description') ?? ''),
    model: model ? capitalise(model) : undefined,
    isOrchestrator,
    children,
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const frontmatterOf = (text: string) => text.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? ''

/**
 * Reads a whole agents folder (file name → text). An agent with no `tools`
 * line inherits every tool, the Agent tool included: when its file names other
 * agents of the folder, it is drawn as their orchestrator.
 */
export function resolveTeam(files: Record<string, string>): AgentDef[] {
  const parsed = Object.entries(files)
    .map(([fileName, text]) => ({ text, def: parseAgentFile(fileName, text) }))
    .filter((p): p is { text: string; def: AgentDef } => p.def !== undefined)
  const defs = parsed.map(p => p.def)
  const claimed = new Set(defs.filter(d => d.isOrchestrator).flatMap(d => d.children))
  const candidates = parsed
    .filter(p => !p.def.isOrchestrator && !/^tools:/m.test(frontmatterOf(p.text)))
    .map(p => ({
      def: p.def,
      named: defs
        .filter(d => d.name !== p.def.name)
        .map(d => ({ name: d.name, at: p.text.search(new RegExp(`(?<![\\w-])${escapeRe(d.name)}(?![\\w-])`)) }))
        .filter(m => m.at >= 0)
        .sort((a, b) => a.at - b.at)
        .map(m => m.name),
    }))
    // The one naming the most agents goes first, so a subagent that names its
    // orchestrator does not become the orchestrator's orchestrator.
    .sort((a, b) => b.named.length - a.named.length)
  for (const { def, named } of candidates) {
    if (claimed.has(def.name)) continue
    const children = named.filter(n => !claimed.has(n) && !defs.find(d => d.name === n)?.isOrchestrator)
    if (children.length === 0) continue
    def.isOrchestrator = true
    def.children = children
    for (const c of children) claimed.add(c)
  }
  return defs
}

async function loadTeam($: EngineInterface, cwd: string) {
  const files: Record<string, string> = {}
  let entries: { name: string; kind: string }[] = []
  try {
    entries = await $.fs.list(AGENTS_DIR)
  } catch {
    entries = [] // No .claude/agents folder: the panel stays out of the way.
  }
  for (const entry of entries) {
    if (entry.kind !== 'file' || !/\.md$/i.test(entry.name)) continue
    try {
      files[entry.name] = (await $.fs.read(`${AGENTS_DIR}/${entry.name}`)) as string
    } catch {
      // An unreadable file is skipped; the rest still load.
    }
  }
  const defs = resolveTeam(files)
  await update($, teamAtom, () => ({ cwd, defs }))
}

// ---------- The team's shape ----------

type Group = { orchestrator?: AgentDef; members: AgentDef[] }

const placeholder = (name: string): AgentDef => ({
  name,
  label: name,
  role: '',
  isOrchestrator: false,
  children: [],
})

/** Each orchestrator with its subagents; then the agents no orchestrator names. */
function groupsOf(defs: AgentDef[]): Group[] {
  const byName = new Map(defs.map(d => [d.name, d]))
  const orchestrators = defs.filter(d => d.isOrchestrator)
  const named = new Set(orchestrators.flatMap(o => o.children))
  const loose = defs.filter(d => !d.isOrchestrator && !named.has(d.name))
  const groups: Group[] = orchestrators.map(o => ({
    orchestrator: o,
    // An Agent tool with no list may start any agent: it gets the ones no one names.
    members: o.children.length > 0 ? o.children.map(c => byName.get(c) ?? placeholder(c)) : loose,
  }))
  const takenByBare = orchestrators.some(o => o.children.length === 0)
  if (!takenByBare && loose.length > 0) groups.push({ members: loose })
  return groups
}

const orchestratorOf = (defs: AgentDef[], name: string) =>
  groupsOf(defs).find(g => g.orchestrator && g.members.some(m => m.name === name))?.orchestrator

const defFor = (defs: AgentDef[], agentType: string | undefined) =>
  defs.find(d => agentType === d.name || agentType?.endsWith(`:${d.name}`))

const isBusy = (run: TeamRun) => Object.values(run.agents).some(a => a.status === 'running')

// ---------- What the orchestrator's answer says ----------

export function headlineOf(text: string | undefined) {
  if (!text) return undefined
  const lines = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
  const heading = lines.find(l => /^#{1,6}\s/.test(l)) ?? lines[0]
  if (!heading) return undefined
  const clean = heading.replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '').trim()
  return clean.length > 140 ? `${clean.slice(0, 137)}…` : clean
}

export function savedPathOf(text: string | undefined, cwd: string) {
  if (!text) return undefined
  const line = text
    .split(/\r?\n/)
    .reverse()
    .find(l => /\bsaved?\b/i.test(l))
  const path = line?.match(/(?:[A-Za-z]:)?(?:[\\/]?[\w.\- ]+[\\/])+[\w.\-]+\.\w{2,5}/)?.[0]?.trim()
  if (!path) return undefined
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase()
  if (cwd && norm(path).startsWith(norm(cwd))) return path.slice(cwd.length).replace(/^[\\/]+/, '')
  return path
}

// ---------- Tracking a run ----------

const fmtUsd = (usd: number) => (usd >= 1 ? `$${usd.toFixed(2)}` : `$${usd.toFixed(3)}`)

const fmtTokens = (n: number) =>
  n < 1000 ? `${n}` : n < 1_000_000 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1_000_000).toFixed(2)}M`

let ticker: Timer | undefined

// Reads each tracked agent's tokens and cost from the engine's agent list.
async function refreshTokens($: EngineInterface) {
  const run = await read($, runAtom)
  if (!Object.values(run.agents).some(a => a.agentId)) return
  const list = await $.agent.list()
  const byId = new Map(list.map(info => [info.id, info]))
  await update($, runAtom, prev => {
    const agents = { ...prev.agents }
    for (const [name, a] of Object.entries(agents)) {
      const info = a.agentId ? byId.get(a.agentId) : undefined
      if (!info) continue
      const next: AgentState = { ...a }
      const usage = info.usage ?? []
      if (usage.length > 0) {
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
          Object.assign(next, { tokensIn: input, tokensCached: cached, tokensOut: output })
        }
      }
      if (info.cost && info.cost.usd >= (a.costUsd ?? 0)) {
        next.costUsd = info.cost.usd
        next.costUnknownPrice = info.cost.hasUnknownPrice === true
      }
      agents[name] = next
    }
    // An on-the-spot agent's description and model may arrive after it starts.
    const extras = { ...(prev.extras ?? {}) }
    for (const [key, meta] of Object.entries(extras)) {
      const id = agents[key]?.agentId
      const info = id ? byId.get(id) : undefined
      if (info) extras[key] = extraMeta(info, meta.role, meta)
    }
    return { ...prev, agents, extras }
  })
}

const KEY_PREFIX = 'id:'

const prettyModel = (model: string | undefined) => {
  if (!model) return undefined
  const family = model.match(/opus|sonnet|haiku|fable/i)?.[0]
  return family ? capitalise(family.toLowerCase()) : model
}

/** Card details for an agent no file defines, from the engine's agent list. */
function extraMeta(
  info: { description?: string; label?: string; model?: string } | undefined,
  agentType: string,
  before?: ExtraAgent,
): ExtraAgent {
  const label = info?.description || info?.label || before?.label || agentType
  return {
    label: label.length > 80 ? `${label.slice(0, 77)}…` : label,
    role: agentType,
    model: prettyModel(info?.model) ?? before?.model,
  }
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

async function markStart($: EngineInterface, agentType: string | undefined, agentId: string) {
  let team = await read($, teamAtom)
  // An agent file added since the session started: read the folder again.
  if (!defFor(team.defs, agentType)) {
    await loadTeam($, team.cwd)
    team = await read($, teamAtom)
  }
  const def = defFor(team.defs, agentType)
  const t = await $.clock.now()
  if (def) {
    const parent = orchestratorOf(team.defs, def.name)
    await update($, runAtom, prev => {
      // A new run: an orchestrator starts, or an agent starts while nothing runs.
      const fresh = def.isOrchestrator || !isBusy(prev)
      const run: TeamRun = fresh
        ? { agents: {} }
        : { ...prev, agents: { ...prev.agents }, extras: { ...(prev.extras ?? {}) } }
      run.agents[def.name] = { status: 'running', startedAt: t, agentId }
      // Its orchestrator never started as a subagent: it is the main session.
      if (parent && !run.agents[parent.name]) {
        run.agents[parent.name] = { status: 'running', startedAt: t }
        run.mainOrchestrator = parent.name
      }
      return run
    })
  } else {
    // An agent Claude started on the spot (general-purpose, Explore, …).
    const list = await $.agent.list().catch(() => [])
    const meta = extraMeta(
      list.find(info => info.id === agentId),
      agentType ?? 'agent',
    )
    const key = `${KEY_PREFIX}${agentId}`
    await update($, runAtom, prev => {
      const fresh = !isBusy(prev)
      const run: TeamRun = fresh
        ? { agents: {}, extras: {} }
        : { ...prev, agents: { ...prev.agents }, extras: { ...(prev.extras ?? {}) } }
      run.agents[key] = { status: 'running', startedAt: t, agentId }
      run.extras = { ...(run.extras ?? {}), [key]: meta }
      return run
    })
  }
  await update($, nowAtom, () => t)
  void $.ui.open({ id: PANE, title: TITLE })
  await startTicking($)
}

async function markDone(
  $: EngineInterface,
  agentType: string | undefined,
  agentId: string | undefined,
  finalText?: string,
) {
  const team = await read($, teamAtom)
  const def = defFor(team.defs, agentType)
  const key = def ? def.name : `${KEY_PREFIX}${agentId}`
  if (!def && !(await read($, runAtom)).agents[key]) return
  await refreshTokens($).catch(() => undefined)
  const t = await $.clock.now()
  await update($, runAtom, prev => {
    const before: AgentState = prev.agents[key] ?? { status: 'running', startedAt: t }
    const run: TeamRun = { ...prev, agents: { ...prev.agents } }
    run.agents[key] = { ...before, status: 'done', endedAt: t }
    if (!def) return run
    if (def.isOrchestrator) {
      run.resultFrom = def.name
      run.headline = headlineOf(finalText)
      run.savedPath = savedPathOf(finalText, team.cwd)
    }
    return run
  })
  await stopTickingIfIdle($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'agent-team',
      description: "Show the live panel of this project's agent team",
    })
    await loadTeam($, e.cwd).catch(() => undefined)
    // A project with agents gets the panel from the start of the session. The
    // desktop app attaches its screen after this hook: the pane stays open,
    // undrawn, and is drawn as soon as a surface attaches.
    const team = await read($, teamAtom)
    if (team.defs.length > 0) void $.ui.open({ id: PANE, title: TITLE })
    return next(e)
  })

  on('command.run', { command: 'agent-team' }, async $ => {
    const team = await read($, teamAtom)
    await loadTeam($, team.cwd)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Agent team panel opened.' }
  })

  on('classic.SubagentStart', async ($, e, next) => {
    // The panel must never hold up or break a subagent.
    await markStart($, e.agent_type, e.agent_id).catch(() => undefined)
    return next(e)
  })

  on('classic.SubagentStop', async ($, e, next) => {
    await markDone($, e.agent_type, e.agent_id, e.last_assistant_message).catch(() => undefined)
    return next(e)
  })

  // An orchestrator that IS the main session has no SubagentStop: it is done
  // when its turn ends with every subagent it started finished.
  on('turn.complete', async ($, e, next) => {
    const run = await read($, runAtom)
    const main = run.mainOrchestrator
    if (main && run.agents[main]?.status === 'running') {
      const team = await read($, teamAtom)
      const group = groupsOf(team.defs).find(g => g.orchestrator?.name === main)
      const started = (group?.members ?? []).map(m => run.agents[m.name]).filter(a => a !== undefined)
      if (started.length > 0 && started.every(a => a.status === 'done')) {
        await markDone($, main, undefined, e.answer)
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const team = await read($, teamAtom)
    const run = await read($, runAtom)
    const now = await read($, nowAtom)

    const extras = Object.entries(run.extras ?? {})
    if (team.defs.length === 0 && extras.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No agents found in {AGENTS_DIR} of this project.</Text>
          <Text dimColor>Agents Claude starts on the spot will show here as they run.</Text>
        </Box>
      )
    }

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

    const card = (d: { label: string; role: string; model?: string }, key: string) => {
      const state = run.agents[key] ?? { status: 'waiting' as const }
      const s = statusLine(state)
      const meta = [d.role, d.model].filter(Boolean).join(' · ')
      return (
        <Box flexDirection="column" borderStyle="round" paddingX={1}>
          <Text weight="bold">{d.label}</Text>
          {meta !== '' && <Text dimColor>{meta}</Text>}
          {state.tokensIn !== undefined && (
            <Text dimColor>
              {`In ${fmtTokens(state.tokensIn)} (${fmtTokens(state.tokensCached ?? 0)} cached) · Out ${fmtTokens(state.tokensOut ?? 0)}`}
              {state.costUsd !== undefined ? ` · ${fmtUsd(state.costUsd)}${state.costUnknownPrice ? '*' : ''}` : ''}
            </Text>
          )}
          <Text color={s.color}>{s.text}</Text>
        </Box>
      )
    }

    const groups = groupsOf(team.defs)
    const teams = groups.filter(g => g.orchestrator)
    const loose = groups.find(g => !g.orchestrator)?.members ?? []
    const counted = Object.values(run.agents).filter(a => a.tokensIn !== undefined)
    const totalIn = counted.reduce((n, a) => n + (a.tokensIn ?? 0), 0)
    const totalOut = counted.reduce((n, a) => n + (a.tokensOut ?? 0), 0)
    const priced = Object.values(run.agents).filter(a => a.costUsd !== undefined)
    const totalUsd = priced.reduce((n, a) => n + (a.costUsd ?? 0), 0)
    const unknownPrice = priced.some(a => a.costUnknownPrice)
    const anyStarted = Object.keys(run.agents).length > 0

    return (
      <Box flexDirection="column">
        {!anyStarted && <Text dimColor>Idle. The panel fills in as the agents start.</Text>}
        {teams.map(g => {
          const n = g.members.length
          const done = g.members.filter(m => run.agents[m.name]?.status === 'done').length
          return (
            <Box flexDirection="column">
              {g.orchestrator && card(g.orchestrator, g.orchestrator.name)}
              <Text dimColor>{`  ↓ dispatches ${n} subagent${n === 1 ? '' : 's'} (${done}/${n} done)`}</Text>
              {g.members.map(m => card(m, m.name))}
            </Box>
          )
        })}
        {(loose.length > 0 || extras.length > 0) && (
          <Box flexDirection="column">
            <Text dimColor>
              {extras.length > 0
                ? `Other agents (${extras.filter(([key]) => run.agents[key]?.status === 'done').length}/${extras.length} on-the-spot done)`
                : 'Other agents'}
            </Text>
            {loose.map(m => card(m, m.name))}
            {extras.map(([key, meta]) => card(meta, key))}
          </Box>
        )}
        {counted.length > 0 && (
          <Text dimColor>
            {`Team total: In ${fmtTokens(totalIn)} · Out ${fmtTokens(totalOut)}`}
            {priced.length > 0 ? ` · ≈ ${fmtUsd(totalUsd)}${unknownPrice ? '*' : ''}` : ''}
            {run.mainOrchestrator ? ' (subagents only; the main-session orchestrator is not counted)' : ''}
          </Text>
        )}
        {priced.length > 0 && (
          <Text dimColor>
            $ is the estimate Claude Code's /cost uses (API prices).
            {unknownPrice ? ' * includes a model with no known price.' : ''}
          </Text>
        )}
        {run.headline && (
          <Box flexDirection="column" borderStyle="round" paddingX={1}>
            <Text dimColor>Result</Text>
            <Text weight="bold" color="success">
              {run.headline}
            </Text>
            {run.savedPath && <Text dimColor>Saved: {run.savedPath}</Text>}
          </Box>
        )}
      </Box>
    )
  })
}
