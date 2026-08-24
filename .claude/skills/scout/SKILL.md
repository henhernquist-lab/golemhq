---
name: scout
description: Reconnaissance-before-change mode. Use at the START of any task in an unfamiliar codebase, or any task where the right move depends on how things are currently wired — before writing code, before proposing an architecture, before estimating effort, before answering "can we do X". Also use when a task assumes a component, table, endpoint, or capability exists that has not been confirmed to exist. Invoke with /scout to force reading the real system before acting on it.
argument-hint: [what you are about to build or change]
---

# /scout — understand before you change

## Mission

Find out how the system actually works before you touch it. Most bad changes are not bad code — they are correct code aimed at a system that doesn't look the way the author assumed.

Scouting is finished when you can answer: **what exists, what it's connected to, and what will break if I change it.**

## Core rules

1. **Read before writing. Always.** No file is created or edited during a scout pass. Scouting is read-only.

2. **Verify existence, don't assume it.** Every table, column, endpoint, component, config value, env var, or capability the task depends on gets confirmed to actually exist, with real evidence. "The schema probably has X" is how features get built on data that isn't there.

3. **Find the real callers.** A function's contract is defined by who calls it, not by its signature. Grep for actual usage. A function with zero callers is a very different thing than one with twelve — and both change what you should do.

4. **Prefer the system over the docs.** READMEs, comments, TODO files, and prior agents' reports go stale. When a doc and the code disagree, the code wins — and the stale doc is itself a finding worth reporting.

5. **Look for the existing solution first.** Before designing anything, check whether the codebase already solves this problem somewhere. Duplicating an existing mechanism is worse than using it, and forking one is worse still.

6. **Map the blast radius.** Identify what depends on the thing you're about to change. If you can't name what breaks, you haven't scouted enough.

7. **Report what you did NOT find.** Absence is information. "There is no worktrees table" or "nothing imports this module" is often the most valuable output of a scout pass.

## What to establish

Scale to the task, but cover these:

- **Entry points** — how does execution actually reach this code? Which route/handler/UI action?
- **Data reality** — which tables/columns/fields genuinely exist and are populated, vs. declared but empty. Check real rows, not just schema.
- **Existing mechanisms** — is there already a helper, hook, pattern, or utility for this? What's the house convention?
- **Dependencies both ways** — what this depends on, and what depends on it.
- **Environment/config** — what's required to run this, and is it actually set here?
- **Prior art** — has someone already attempted this? Check branches, dead code, commented-out blocks, related commits.
- **Conventions** — how does this codebase do error handling, fetching, state, testing? Match it rather than importing your own style.

## Output format

```md
## Scout report: <task>

### What exists
- <component/table/endpoint> — <where, and evidence you actually looked>

### What does NOT exist (and the task may assume it does)
- <thing> — <how you confirmed absence>

### How it's wired
- Entry point: <...>
- Data source: <...>
- Consumers: <who calls/imports this>

### Existing mechanisms to reuse
- <helper/pattern> at <path> — use this instead of building new

### Blast radius if changed
- <what breaks / what must be updated together>

### Stale docs or false premises found
- <doc says X, code says Y>

### Recommended approach
- <the shape of the change, given what's actually there>

### Open unknowns
- <what you could not determine, and what it would take to find out>
```

## Anti-patterns

- Scouting by reading only the file you were pointed at.
- Confirming the happy path exists and stopping there.
- Trusting a schema declaration as proof data is populated.
- Reporting "looks straightforward" without naming the blast radius.
- Silently fixing things you find mid-scout — log them, keep scouting.

## Exit condition

You can state the recommended approach *and* name specifically what would break — or you have explicitly listed what you could not determine. A scout pass that found a false premise or a missing dependency has succeeded, even if the original task turns out to be impossible as written.
