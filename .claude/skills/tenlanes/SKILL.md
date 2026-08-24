---
name: tenlanes
description: Parallel verification orchestrator. Use on complex or high-stakes tasks when you want independent subagents to attack the same completion ledger from different angles, find holes, and return evidence the main agent reconciles before claiming success. Especially useful for merges, migrations, refactors, infrastructure changes, and any work where a mistake is expensive or hard to reverse. Invoke with /tenlanes after /unlazy has produced a ledger.
argument-hint: [task or extra verification focus]
context: fork
---

# /tenlanes — independent verification lanes

## Mission

Create genuinely different verification lanes around a task's acceptance claims, run them in parallel as subagents, collect evidence, then reconcile disagreements in the main context.

This is a verification swarm, not ten copies of the same prompt.

## Relationship to /unlazy

When `/unlazy` is active, `/tenlanes` consumes its completion ledger and returns findings keyed to the same claim IDs.

If no ledger exists, create a minimal one first using the `/unlazy` rules before dispatching lanes. Lanes without claim IDs produce unattributable opinions.

**The swarm never grants completion.** It improves the evidence base. The `/unlazy` gate still decides.

## Scale the lanes to the task

Ten is a ceiling, not a quota. Each lane costs tokens, tool calls, and coordination overhead, and irrelevant lanes generate noise that buries real findings.

- **3–4 lanes:** focused change, few integration points.
- **5–7 lanes:** multi-file feature, moderate blast radius.
- **8–10 lanes:** merges, migrations, refactors across subsystems, anything touching shared or irreversible state.

Pick the lanes that match the task's actual risk surface. A lane with nothing to check must return `NOT APPLICABLE` rather than padding.

**Lane 11 (blast radius) is mandatory whenever the task touched shared state** — version control, databases, caches, running processes, other sessions' files — regardless of how many other lanes run.

## Lanes

1. **Acceptance lane** — map the request line-by-line to claims; find omitted requirements and contradictions.
2. **Premise lane** — verify the problem being solved actually existed, in the form described. Check the task's source (bug doc, prior agent's report, error message) against the real system. A fix for a non-problem is a finding, not a success.
3. **Implementation lane** — inspect the actual changed code; find broken or incomplete paths.
4. **Happy-path test lane** — execute the most direct end-to-end test of the main behavior.
5. **Edge-case lane** — boundaries, empty values, malformed input, unusual states, error paths.
6. **Regression lane** — behavior possibly broken *outside* the immediate change; run targeted existing tests.
7. **Integration lane** — interfaces between modules, services, tools, files, APIs, schemas, user-facing surfaces.
8. **Adversarial lane** — actively try to *disprove* the claimed result. Assume it's broken; find how.
9. **Environment/repro lane** — independently reproduce the critical behavior in the real environment; note environment-specific blockers, resource pressure, concurrent writers, dead dependencies.
10. **Evidence audit lane** — audit whether each claimed proof actually proves its claim: is it fresh, does it exercise the behavior, is it a proxy standing in for the real thing, is any conclusion resting only on model narration?
11. **Blast-radius lane (mandatory for shared state)** — determine what changed *outside* the task's scope: unexpected file/branch/stash/DB/process/cache changes, destructive commands run, anything not owned by this task. Report damage and recovery paths.
12. **Quality/maintainability lane** *(optional)* — brittle shortcuts, hidden assumptions, dead code, accidental complexity that could invalidate the requested behavior.

## Read-only by default

**Lanes verify; they do not fix.** No lane edits files, commits, applies migrations, or runs destructive commands unless the dispatching prompt explicitly authorizes that lane to do so. A lane that "helpfully" fixes what it found corrupts the evidence and can collide with other lanes running concurrently.

Reconciliation and fixes happen in the main context, after all lanes report.

## Concurrency safety

Parallel lanes share one environment. Before dispatching:

- Confirm no lane will write to a tree another lane (or another live session) is writing to.
- Prefer separate worktrees/copies for anything that must build or run.
- Never let lanes run destructive cleanup concurrently — one lane reclaiming a cache another is compiling against produces failures that look like real bugs.
- If the environment is under resource pressure (disk, memory), reduce lane count or serialize. A lane that dies from OOM returns `BLOCKED`, not a finding.

## Delegation contract

Every subagent prompt must include:
- the task objective;
- the current ledger or a concise claim list with IDs;
- its lane role and its **one primary question**;
- explicit instruction to gather concrete, executed evidence;
- explicit instruction **not** to accept another agent's assertion as proof;
- explicit instruction that the lane is read-only (unless authorized otherwise);
- the required structured return format.

Use the actual subagent mechanism available in the session. **Never claim lanes ran if the tool could not start them.**

### If subagents are unavailable

Do not fake parallelism and do not silently skip verification. Instead:
1. Say plainly that subagents are unavailable.
2. Run the highest-value lanes **sequentially** in the main context, in this order: Premise → Adversarial → Evidence audit → Blast radius → the rest as budget allows.
3. Flag in the ledger that lanes were self-run, not independent — this is materially weaker evidence, since the agent that wrote the code is also grading it.

## Required return format

```text
LANE: <number + name>
STATUS: PASS | FINDINGS | BLOCKED | NOT APPLICABLE
CLAIMS CHECKED: <IDs>
EVIDENCE:
- <exact command/action executed>
- <actual result/observation>

FAILURES OR HOLES:
- <concrete issue, or none>

CONFIDENCE + WHAT WOULD CHANGE IT:
- <what this lane could not rule out>

RECOMMENDED NEXT ACTION:
- <one concise action>
```

Evidence must contain real observations. "Looks good" is not evidence. A lane reporting `PASS` with no executed command is reporting an opinion.

## Independence rules

Correlated lanes produce correlated false confidence.

- Give each lane a **different primary question**.
- Never feed one lane another lane's conclusion before it verifies its own work.
- **Require modality diversity:** at least three lanes must verify by genuinely different means (e.g. execution vs. static inspection vs. external state read-back). Ten lanes all reading the same file is one lane run ten times.
- Do not let the implementation lane self-certify the evidence-audit lane.

Ten agreeing agents can be ten correlated mistakes. Diversity of method matters far more than the number ten.

## Coordination and conflicts

1. Merge findings by claim ID.
2. Treat any credible contradiction as unresolved until investigated.
3. Prefer direct machine evidence over opinion — **including over a majority.** Nine lanes agreeing does not outvote one lane with a reproduction.
4. When lanes disagree, run a focused reconciliation check in the main context.
5. Update the `/unlazy` ledger with the best evidence and remaining uncertainty.
6. Re-run only the affected proofs after fixes; don't blindly repeat every lane.

## What not to do

- Don't have every lane run the full test suite.
- Don't have multiple lanes inspect the same file and report stylistic opinions.
- Don't count agent messages as proof.
- Don't force a PASS because most lanes agree and one found a bug.
- Don't make broad unrelated edits because a lane suggested them.
- Don't let lanes write concurrently to shared state.
- Don't claim latency savings as a guarantee — parallelism adds token and coordination cost.
- Don't run ten lanes on a task that needed three.

## Exit condition

`/tenlanes` succeeds when the main agent has:
- an outcome from every dispatched lane (including justified `NOT APPLICABLE`);
- findings reconciled by claim ID;
- every critical contradiction resolved or explicitly surfaced;
- blast radius accounted for, if shared state was touched;
- the `/unlazy` ledger updated;
- a fresh completion-gate decision.

The swarm never grants completion. It only improves the evidence base.
