---
name: diffcheck
description: Diff inspection mode. Use before every commit, before claiming a change is complete, after any merge or rebase, and any time Claude is about to describe what it changed. Also use when a diff is large, when multiple sessions share a working tree, when conflicts were resolved, or when the change touched files it wasn't supposed to. Invoke with /diffcheck to read the real diff line by line and confirm it contains what you think it contains — and nothing else.
argument-hint: [optional: branch, commit range, or paths to inspect]
---

# /diffcheck — read what you actually changed

## Mission

Your description of a change and the change itself are two different artifacts. This skill checks the second one.

Most "I don't know how that got there" bugs are visible in the diff and were never looked at. Reading the diff is the cheapest high-yield verification that exists.

## Core rules

1. **Read the real diff, not your memory of it.** Run the diff command and read the output. Do not describe changes from recollection of what you intended to do.

2. **Check the staged/committed content, not the working tree.** These diverge constantly — a fix made after staging is not in the commit. Verify what will actually land: `git diff --cached` for staged, `git show` for committed.

3. **Account for every changed file.** For each file in the diff, state why it's there. Any file you can't explain is the finding. Unexpected files in a diff mean scope creep, a bad merge, a stray tool, or another session's work riding along.

4. **Look for what should be there and isn't.** A diff that's smaller than expected is as suspicious as one that's larger. Did every intended change actually make it in?

5. **Hunt the specific hazards:**
   - conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`)
   - debug leftovers: `console.log`, `print`, `debugger`, `TODO`, commented-out blocks, hardcoded test values
   - secrets, keys, tokens, real credentials, `.env` content
   - whitespace-only or reformatting noise burying the real change
   - a file truncated or emptied rather than edited
   - dependency/lockfile changes you didn't intend
   - generated/build artifacts committed by accident
   - deletions you didn't consciously make

6. **Deletions get scrutiny.** Every removed line should be intentional. A merge or a careless write can drop code silently, and deletions are far easier to miss than additions when skimming.

7. **Verify conflict resolutions kept both sides' intent.** After a merge, resolved regions are the highest-risk lines in the diff. Confirm each resolution combined what it should rather than discarding a side. Read the merged result, not just the conflict.

8. **Confirm the diff matches the stated scope.** Compare against what was asked. Anything beyond it is disclosed, not shipped quietly.

## Procedure

1. `git status` — what's staged, unstaged, untracked. Untracked files that the change depends on will break a clean checkout.
2. `git diff` / `git diff --cached` — the actual content.
3. `git diff --check` — whitespace errors and conflict markers.
4. `git diff --stat` — shape: are the file count and line counts what you expect?
5. Walk each file: **why is this here, and is every hunk intentional?**
6. Scan deletions specifically.
7. For merges: re-read every previously-conflicted region.

## Output format

```md
## Diff check: <what was inspected>

Shape: <N files, +X/-Y>  — matches expectation? <yes/no>

### Files and why
| File | Why it's here | Intentional? |
|---|---|---|

### Unexplained / unexpected
- <file or hunk> — <what it is, why it's a concern>

### Hazards found
- conflict markers: <none / where>
- debug/leftovers: <none / where>
- secrets: <none / where>
- suspicious deletions: <none / where>
- noise (formatting/whitespace): <none / where>

### Missing
- <intended change not present in the diff>

### Verdict
<clean to commit | needs fixes: list>
```

## Anti-patterns

- Describing the change without running a diff command.
- Diffing the working tree when the commit is what matters.
- Skimming additions and never reading deletions.
- Assuming a conflict resolution was right because the file compiles.
- Waving off unexpected files as "probably fine."
- Committing untracked files' dependents without noticing they're untracked.

## Interaction with other skills

- `/scope` defines what the diff should contain; `/diffcheck` verifies it does.
- `/unlazy`'s blast-radius section is often populated directly from what this finds.
- A clean diff check is `Good` evidence, not `Strong` — it proves what changed, not that the change works. Pair it with an actual behavioral test.

## Exit condition

Every file and every hunk in the diff is accounted for, hazards are checked explicitly rather than assumed absent, and nothing intended is missing.
