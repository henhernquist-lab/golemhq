---
name: checkpoint
description: State-preservation mode for long or risky work. Use on any task likely to outlast a single context window, span many steps, run in an unstable environment, or be picked up later by a different session. Also use when a session is approaching a context limit, when the environment is under resource pressure, when multiple sessions share a working tree, or before starting anything with an irreversible step. Invoke with /checkpoint to write durable state so work survives interruption, crashes, and handoffs.
argument-hint: [optional: task name or checkpoint file location]
---

# /checkpoint — make the work survive the session

## Mission

Work that only exists in a context window is one interruption away from gone.

Long tasks end in three ways: finished, abandoned, or *silently lost* — the session hits a limit, the environment dies, the disk fills, and everything learned along the way evaporates. This skill makes the third outcome recoverable.

The test: **if this session ended right now, could a fresh one pick this up without re-deriving anything?**

## Core rules

1. **Write state to disk, not to the conversation.** A summary in chat is not durable. Default location: `.claude/checkpoint/<task>.md` unless told otherwise.

2. **Checkpoint on a cadence, not at the end.** Write after each meaningful step, not when you feel done or when you notice you're running low. The checkpoint you skipped is always the one you needed.

3. **Record decisions and their reasons, not just status.** "Chose approach B" is half a checkpoint. *Why* B, and what A and C were, is what stops the next session from relitigating or silently reversing it.

4. **Record what was ruled out and why.** Dead ends are expensive knowledge. Without them the next session repeats your failures at full price.

5. **Record what you verified and how.** So the successor knows what's actually proven versus assumed — and doesn't re-trust a claim you never checked. Keep verification status honest across the handoff.

6. **Record the environment's state.** Branch, worktree, dirty files, uncommitted work, resource pressure, other sessions active, services down, migrations pending. A successor in a different environment will otherwise draw wrong conclusions from right observations.

7. **Commit or tag real work before risky steps.** Uncommitted work is not checkpointed work. Before anything destructive, irreversible, or long-running: get it into git (a commit, a branch, or at minimum a tag) so it's recoverable independent of the filesystem.

8. **Name the next action explicitly.** Not "continue the migration" — the actual next command or decision, with enough context to execute it cold.

9. **Flag anything mid-flight.** Half-applied changes, partially-run migrations, in-progress merges, held locks, spawned processes, resources acquired but not released. These are the states that cause real damage when picked up blind.

10. **Update in place; don't append forever.** A checkpoint is current state, not a log. Keep it short enough to actually be read.

## Checkpoint format

```md
# Checkpoint: <task>
Updated: <timestamp>

## Goal
<one or two lines — what "done" means>

## Status
<where things actually stand right now>

## Environment
- Branch / worktree: <...>
- Uncommitted work: <what, where — or none>
- Other sessions active: <yes/no, where>
- Resource pressure / degraded services: <...>
- Pending but not applied: <migrations, config, deploys>

## Decisions made (and why)
- <decision> — <reason> — <alternatives rejected>

## Ruled out
- <approach> — <why it failed>

## Verified
- <claim> — <how> — <when>

## Unverified / assumed
- <claim> — <why it wasn't checked>

## Mid-flight (⚠️ handle before anything else)
- <partial state, held resource, unfinished step>

## Next action
1. <the literal next thing to do>
2. <then this>

## Do not
- <traps, destructive commands to avoid, things a fresh session might wrongly assume safe>
```

## When to write

- After completing any meaningful step.
- Before any irreversible or destructive action.
- Before a long-running operation that might not return.
- When the environment shows stress (low disk, OOM, timeouts, flaky services).
- When context is getting long — do it *before* you're near the limit, not at it.
- When handing off, pausing, or switching tasks.
- Whenever you learn something that would be expensive to rediscover.

## Anti-patterns

- Keeping state only in the conversation.
- One giant checkpoint at the very end.
- Status without reasons ("working on step 3").
- Omitting dead ends, so the next session repeats them.
- Recording assumptions as if they were verified.
- Leaving uncommitted work as the only copy before a risky step.
- A checkpoint so long nobody reads it.

## Interaction with other skills

- `/unlazy`'s ledger already records claims and evidence — a checkpoint should reference or absorb it rather than duplicate it.
- `/scout` findings are exactly the expensive-to-rediscover knowledge worth checkpointing.
- `/scope`'s deferred list survives handoff through the checkpoint; otherwise the next session re-finds those issues and may "helpfully" fix them.

## Exit condition

A fresh session, with no memory of this one, could read the checkpoint and continue correctly — including knowing what's proven, what's assumed, what's mid-flight, and what not to touch.
