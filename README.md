# agent-team-panel

A Claude Code mod that shows a live **Agent team** panel beside the chat while a multi-agent course-recommender team works: one orchestrator plus three course subagents.

The panel opens by itself when any team agent starts. Each card shows the agent's name, role and model, and its status: ○ Waiting, ● Running (with a seconds counter) or ✓ Done (with how long it took). Each card also shows the agent's tokens as `In … (… cached) · Out …`, and a team total sits under the cards. In counts every input token over all the agent's requests, cached ones included; Out counts every token it wrote. When the orchestrator runs as the main session (`claude --agent`), it has no count of its own and the total covers the subagents only. When the orchestrator finishes, a final card shows the recommended course and the path of the saved report. Type `/agent-team` to open the panel at any time.

It tracks these agent names (from a project's `.claude/agents/`):

| Agent | Role |
|---|---|
| `course-orchestrator` | Main agent: scores & recommends |
| `course-ai-automation` | Fetches its course page |
| `course-claude-orchestration` | Fetches its course page |
| `course-copilot` | Fetches its course page |

Other subagents (Explore, general-purpose, …) are ignored. It works whether the orchestrator runs as a subagent or as the main session (`claude --agent course-orchestrator`). To track different agents, edit the `TEAM` list in `hooks/register.tsx`.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install agent-team-panel --marketplace WeiKhjan/agent-team-panel
```

Answer `y` to add the marketplace, then pick a scope. **Project** scope is recommended: the mod then loads only in that project's sessions. User scope loads it in every session.

From a shell, run inside the project folder (project scope):

```
claude plugin install agent-team-panel --marketplace WeiKhjan/agent-team-panel --scope project
```

In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `WeiKhjan/agent-team-panel`, then **Add plugin**.
