export type AgentStatus = 'waiting' | 'running' | 'done'

export type AgentState = {
  status: AgentStatus
  startedAt?: number
  endedAt?: number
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
