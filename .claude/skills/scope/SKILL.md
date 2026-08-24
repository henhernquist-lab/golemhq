---
name: scope
description: Scope discipline mode. Use on any task where Claude might do more than was asked — refactors, bug fixes in messy code, migrations, cleanup work, or any task where tempting adjacent problems are visible. Also use when a task is vague, when a previous attempt ballooned, when working in a shared tree with other sessions, or when the user says "just" fix/change/add one thing. Invoke with /scope to lock the boundary, log temptations instead of acting on them, and keep the diff to what was actually requested.
argument-hint: [the task, stated as narrowly as possible]
---

# /scope — do the asked thing, and only the asked thing

## Mission

An unrequested change is a defect, even when it is an improvement.

Extra changes cost review time, hide the real fix inside noise, break things nobody was watching, collide with other people's work, and make a clean revert impossible. The value of a change is not just its quality — it's whether someone asked for it.

## Core rules

1. **Write the boundary down before starting.** State in one line what is IN scope, and list what is explicitly OUT. If you can't state it crisply, the task is underspecified — ask before building.

2. **Log temptations; don't act on them.** You will find unrelated bugs, ugly code, dead files, and better ways. Every one goes in the Deferred list with a one-line description. None of them gets fixed in this pass.

3. **Report findings; that IS the deliverable for out-of-scope issues.** Finding a real bug and reporting it cleanly is a success. Finding it and silently fixing it is scope creep, even if the fix is correct.

4. **One task, one diff.** Don't bundle. If you must touch something adjacent to make the requested change work, say so explicitly and explain why it was unavoidable — don't let it ride along silently.

5. **The blast radius is part of the scope.** "Just fix this bug" does not authorize deleting a cache, reorganizing files, upgrading a dependency, applying a migration, cleaning up branches, or reformatting a file. Destructive or environmental actions are always out of scope unless explicitly requested.

6. **Don't improve style you weren't asked to improve.** Matching the existing convention beats imposing a better one. Reformatting unrelated lines pollutes the diff and buries the real change.

7. **When scope is ambiguous, choose the narrower reading and say so.** Then offer the broader interpretation as a question. Under-delivering with a clear question is recoverable; over-delivering is not.

8. **Stop and ask when the task grows.** If the requested change turns out to require substantially more than expected, stop and report the discovery. Don't unilaterally expand into a bigger job because it "needed doing."

## Scope contract

Produce this at the start:

```md
## Scope contract

IN: <the one thing being changed, specifically>
OUT: <adjacent things explicitly not being touched>
Files expected to change: <list, or "unknown — will report actual">
Destructive actions authorized: <none | explicit list>
Ambiguity resolved as: <the narrow reading you chose, if any>
```

And this at the end:

```md
## Scope report

Files actually changed: <list>
Unplanned changes: <any file touched that wasn't expected, and why>

### Deferred (found, not fixed)
- <issue> — <where> — <why it's out of scope>

### Scope pressure
- <anything that pushed toward expanding, and how it was handled>
```

## Anti-patterns

- "While I was in there, I also…"
- Fixing a second bug because it was adjacent to the first.
- Reformatting/reorganizing a file you only needed to edit two lines of.
- Deleting "dead" code you didn't confirm is dead.
- Cleaning up the environment (caches, branches, stashes, temp files) as an unrequested courtesy.
- Bundling an unrelated improvement into a bug-fix commit.
- Expanding a small fix into a refactor because the code was bad.

## Interaction with other skills

- `/scout` establishes what exists; `/scope` decides how much of it you're allowed to touch.
- `/unlazy`'s blast-radius ledger and this skill's Deferred list serve the same instinct — keep them consistent.
- If a deferred item is genuinely urgent (data loss, security, active breakage), say so loudly and immediately rather than burying it in the list. Urgency justifies *raising it now*, not fixing it silently.

## Exit condition

The diff contains what was asked and nothing else, every temptation is logged rather than acted on, and any unavoidable adjacent change is explicitly disclosed with its reason.
