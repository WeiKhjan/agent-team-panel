/** One agent as the project's .claude/agents/<file>.md defines it. */
export type AgentDef = {
  /** The agent's `name` (what SubagentStart reports as agent_type). */
  name: string
  /** `label` from the frontmatter, else the name. */
  label: string
  /** `role` from the frontmatter, else the start of its `description`. */
  role: string
  /** Its `model`, capitalised (Opus, Sonnet, Haiku, Inherit), if set. */
  model?: string
  /** True when its tools include the Agent (or Task) tool. */
  isOrchestrator: boolean
  /** The agents named in Agent(...); empty when it may start any. */
  children: string[]
}

export type TeamConfig = {
  /** The working directory the definitions were read from. */
  cwd: string
  defs: AgentDef[]
}

export type AgentStatus = 'waiting' | 'running' | 'done'

export type AgentState = {
  status: AgentStatus
  startedAt?: number
  endedAt?: number
  /** The engine's id for this run of the agent (SubagentStart's agent_id). */
  agentId?: string
  /** Input tokens over all its requests: uncached + cache read + cache write. */
  tokensIn?: number
  /** The part of tokensIn served from the prompt cache. */
  tokensCached?: number
  /** Output tokens over all its requests. */
  tokensOut?: number
  /** US dollars Claude Code's /cost credits to it: an estimate. */
  costUsd?: number
  /** Some of its requests used a model with no known price. */
  costUnknownPrice?: boolean
}

/** An agent Claude started on the spot, not defined in .claude/agents. */
export type ExtraAgent = {
  /** Its task's short description, else its type. */
  label: string
  /** Its type: general-purpose, Explore, … */
  role: string
  model?: string
}

export type TeamRun = {
  /** By agent name; on-the-spot agents by `id:<agentId>`. */
  agents: Record<string, AgentState>
  /** On-the-spot agents' card details, by the same `id:<agentId>` key. */
  extras?: Record<string, ExtraAgent>
  /** An orchestrator running as the main session (claude --agent), if any. */
  mainOrchestrator?: string
  /** The orchestrator that finished last, its answer's headline and saved file. */
  resultFrom?: string
  headline?: string
  savedPath?: string
}

declare module 'claude-code' {
  interface PluginState {
    'agent-team-panel': {
      team: Shaped<TeamConfig>
      run: Shaped<TeamRun>
      now: Shaped<number>
    }
  }
}
