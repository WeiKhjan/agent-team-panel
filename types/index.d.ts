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
}

export type TeamRun = {
  agents: Record<string, AgentState>
  orchestratorIsSubagent: boolean
  recommended?: string
  savedPath?: string
}

declare module 'claude-code' {
  interface PluginState {
    'agent-team-panel': {
      run: Shaped<TeamRun>
      now: Shaped<number>
    }
  }
}
