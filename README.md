# agent-team-panel

A Claude Code mod that shows a live **Agent team** panel beside the chat while your project's agents work. It reads the project's own `.claude/agents/*.md` files, so it fits any team: one orchestrator with any number of subagents, several orchestrators, or loose agents.

## What it shows

```
Orchestrator
Scores & recommends · Opus
In 30.0k (25.0k cached) · Out 4.0k · $0.123
✓ Done · 95s
  ↓ dispatches 3 subagents (3/3 done)
Microsoft Copilot
Fetches its course page · Haiku
In 12.3k (10.0k cached) · Out 900 · $0.012
✓ Done · 34s
…
Team total: In 44.6k · Out 5.0k · ≈ $0.15
```

- **One card per agent:** its name, role and model, its status (○ Waiting, ● Running with a seconds counter, ✓ Done with how long it took), and its tokens and cost.
- **In:** every input token over all the agent's requests, cached ones included (how many came from the cache is in brackets). **Out:** every token it wrote. **$:** the estimate Claude Code's `/cost` puts on the agent's requests, at API prices. On a Claude Pro or Max subscription it is what the work would cost at API prices, not an extra charge.
- **Team total** of tokens and cost under the cards.
- **Result:** when an orchestrator finishes, the first heading of its answer, and any file it says it saved.

- **On-the-spot agents:** agents Claude starts that the project doesn't define (general-purpose, Explore, …) get a card under **Other agents**, titled with their task, with their type and model as the role, and the same status, tokens and cost.

The panel opens by itself when a session starts in a project that has agents, and again whenever any subagent starts, so it also appears in projects with no `.claude/agents` folder once Claude starts one. Type `/agent-team` to open it, and to re-read the agent files after you edit them.

## How it reads your team

- An agent whose `tools` include `Agent(a, b, c)` (or the older `Task(...)`) is an **orchestrator**; `a`, `b` and `c` are drawn as its subagents. `tools` may be a comma string or a YAML list.
- An orchestrator with a bare `Agent` (no list) gets every agent no other orchestrator names.
- An agent with no `tools` line inherits every tool, Agent included: if its file names other agents of the folder, it is drawn as their orchestrator.
- Agents no orchestrator names appear under **Other agents**.
- It works whether the orchestrator runs as a subagent or as the main session (`claude --agent <orchestrator>`). As the main session it has no count of its own, so the total covers its subagents, and the panel says so.

Two optional frontmatter lines set what a card shows. Claude Code itself ignores them:

```yaml
---
name: course-copilot
label: Microsoft Copilot          # card title (default: the name)
role: Fetches its course page     # card subtitle (default: first sentence of description)
description: …
tools: WebFetch
model: haiku
---
```

## Install

From a shell, inside the project folder (project scope: the mod loads only in that project):

```
claude plugin install agent-team-panel --marketplace WeiKhjan/agent-team-panel --scope project
```

At the prompt of a Claude Code terminal session:

```
/plugin install agent-team-panel --marketplace WeiKhjan/agent-team-panel
```

Answer `y` to add the marketplace, then pick a scope. **Project** is recommended; **user** loads it in every session.

In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `WeiKhjan/agent-team-panel`, then **Add plugin**.

To update an installed copy:

```
claude plugin update agent-team-panel
```
