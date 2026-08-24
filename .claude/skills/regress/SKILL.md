---
name: regress
description: Regression-checking mode. Use after any change that touches shared code, common components, data layers, merges, dependency updates, refactors, or anything with more than one caller. Also use when a fix worked but you haven't checked what else uses that code path, after resolving merge conflicts, and before merging a long-lived branch. Invoke with /regress to verify that behavior which worked before still works now.
argument-hint: [what changed, so callers can be traced]
---

# /regress — did the fix break something else?

## Mission

Verifying the new behavior proves the change works. It says nothing about everything that was already working.

Regressions are uniquely expensive because nobody is watching for them: the change is tested, the feature is fine, and something unrelated quietly stops working until a user finds it.

## Core rules

1. **Trace the real callers.** Find every place that uses what you changed — functions, components, endpoints, event types, DB columns, shared utilities. Grep the actual codebase; don't reason about who "probably" calls it. The caller list defines the regression surface.

2. **A shared thing changed is many things changed.** Editing a helper with twelve callers is twelve potential regressions, not one change. Scale checking to the caller count, not to the diff size.

3. **Prioritize by blast radius, not by proximity.** The most dangerous caller is usually not the one you were working in.

4. **Check the paths you didn't touch but did affect.** Changing a shared type, an event shape, an error format, a default value, or a return signature affects consumers you never opened.

5. **Old data still exists.** If you changed a shape — an event payload, a serialized format, a DB row structure — historical records still carry the old shape. Verify old records still render/parse correctly, or handle both shapes. **Dropping support for the old shape is a regression against every existing row.**

6. **Run the existing tests, especially the ones you consider unrelated.** "Unrelated" is a hypothesis, and it's the hypothesis regressions hide behind.

7. **Removing something is a change to everything that used it.** Deletions, renames, and moved files need caller checks at least as much as edits.

8. **Merges are regression events.** Any conflict resolution is a place where one side's behavior can vanish silently while everything still compiles.

9. **A green test suite with no coverage of the affected path proves nothing.** Check whether a test actually exercises the caller in question before counting it as evidence.

## Procedure

1. **Enumerate what changed** — functions, types, components, endpoints, schemas, shared constants.
2. **Find every consumer** of each, by search, not by memory.
3. **Rank** by risk: most-used, most-critical, furthest from where you were working.
4. **Verify** each of the top ones — run its tests, exercise it, or inspect it if execution isn't possible.
5. **Check historical/persisted data** if any shape changed.
6. **Run the broader suite** and read what failed, including flakes — a "flaky" test that started failing with your change is not flaky.

## Output format

```md
## Regression check: <what changed>

### Regression surface
| Changed thing | Consumers found | Risk |
|---|---|---|

### Verified still working
| Consumer | How verified | Result |
|---|---|---|

### Old-data compatibility
- <shape changed?> — <do existing records still work? evidence>

### Not verified
- <consumer> — <why not, and what the risk is>

### Regressions found
- <what broke, where, and whether it's fixed>
```

## Anti-patterns

- Testing only the thing you were asked to fix.
- Assuming a shared utility's other callers use it the same way.
- Treating a passing suite as coverage without checking what it actually exercises.
- Dropping an old event/payload shape because the new one is better — while old rows still exist.
- Dismissing a newly-failing test as pre-existing flakiness without checking.
- Skipping regression checks after a merge because "it was just conflict resolution."

## Interaction with other skills

- `/scout` maps dependencies before the change; `/regress` re-checks them after.
- `/diffcheck` catches what changed textually; `/regress` catches what changed behaviorally.
- `/redteam` attacks the new behavior; `/regress` defends the old behavior. Both are needed.
- Feed results into `/unlazy` as their own claims — "existing behavior X still works" is a material claim, not an assumption.

## Exit condition

Every consumer of the changed code is either verified working or explicitly listed as unverified with its risk stated, and any shape change has been checked against data that already exists.
