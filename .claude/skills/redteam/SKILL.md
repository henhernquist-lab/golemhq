---
name: redteam
description: Adversarial self-attack mode. Use before claiming any non-trivial task is done, and any time a result looks clean, a fix seems too easy, or evidence is agreeable. Use to surface hidden assumptions, actively try to falsify a solution, and find the case that breaks it. Also use when reviewing another agent's or session's confident report, when a test passed on the first try, or when a plan depends on unstated conditions. Invoke with /redteam to argue against your own work instead of for it.
argument-hint: [the claim, fix, or plan to attack]
---

# /redteam — try to prove yourself wrong

## Mission

Switch sides. Stop building the case that the work is correct and build the case that it isn't.

This skill covers three moves that are really one instinct:
- **surface the assumptions** the solution silently depends on;
- **attack the solution** to find where it breaks;
- **falsify the claim** rather than accumulate support for it.

Confirmation is cheap and abundant. Disconfirmation is what actually tells you something.

## Core rules

1. **Adopt the opposing position genuinely.** Your job for this pass is: *this is broken, and I will find how.* Not "let me double-check" — actually try to break it.

2. **Name the assumptions out loud.** Every solution rests on conditions nobody stated. List them explicitly:
   - what must be true about the data (populated? non-null? unique? ordered?)
   - what must be true about the environment (env vars set? service reachable? disk space? permissions?)
   - what must be true about timing (does this race? what if it's slow? concurrent callers?)
   - what must be true about inputs (well-formed? bounded? trusted?)
   - what must be true about *other people* (no other session writing here? nobody mid-edit?)

   Then ask of each: **is that actually verified, or just assumed?** An unverified load-bearing assumption is a finding.

3. **Ask what would have to be true for this to be wrong** — then check whether it is. This is a sharper question than "is this right?" because it's answerable.

4. **Attack the evidence, not just the code.** Would this test pass even if the feature were broken or absent? Does the check exercise the claim or something adjacent? Is it fresh? Is it a proxy? *A test that cannot fail proves nothing.*

5. **Distrust easy wins.** A hard problem that resolved immediately, a first-try pass, a clean result on messy code — these are the highest-yield places to look. Something that looks too good usually is measuring the wrong thing.

6. **Attack the fix, not just the bug.** Did it address the cause or mask the symptom? Would the bug recur through a different path? Does the fix introduce a worse failure mode? Does it fail *silently* now instead of loudly?

7. **Hunt the specific hazards:**
   - empty, null, zero-length, single-element, enormous
   - the error path (usually far less tested than the happy path)
   - concurrent access, double-submit, retry, partial failure
   - what happens when the dependency is down, slow, or lying
   - state left behind on failure — locks held, resources unreleased
   - the second call (does it behave like the first?)
   - old/legacy data in a new code path

8. **Turn on other people's reports too.** A prior session's confident summary is a claim, not evidence. Check what it actually proved versus what it asserted, especially where it says "verified."

9. **A finding is a success.** The output of this skill is not reassurance. If you attacked properly and found nothing, say what you attacked — so the reader can judge whether the attack was real.

## Procedure

1. **State the claim** you're attacking, precisely.
2. **List its hidden assumptions** (rule 2) and mark each verified / assumed.
3. **Construct the falsifier**: what single observation would prove this wrong?
4. **Go look for it.** Run it if you can.
5. **Attack the evidence** separately from the code.
6. **Report findings**, including assumptions you couldn't verify.

## Output format

```md
## Red team: <claim under attack>

### Hidden assumptions
| Assumption | Verified? | Consequence if false |
|---|---|---|

### Attacks attempted
| Attack | Method | Result |
|---|---|---|

### Findings
- <concrete break, with reproduction>

### Evidence audit
- <does the existing proof actually prove the claim? proxy? stale? could it fail?>

### Survived
- <what I attacked that held up — so the reader can judge attack quality>

### Still unattacked
- <what I could not test, and the risk it carries>
```

## Anti-patterns

- Re-reading the code and concluding it looks fine. That is not an attack.
- Listing edge cases without testing any of them.
- Attacking only what's easy to attack.
- Accepting "the tests pass" as the end of the inquiry.
- Reporting reassurance instead of what you actually tried.
- Treating a prior agent's "verified" as verified.

## Interaction with other skills

- `/unlazy` Phase 4 is a lightweight version of this; use `/redteam` when the stakes justify a full adversarial pass.
- `/tenlanes` lane 8 dispatches this in parallel; this skill is the single-context form.
- `/regress` defends old behavior, `/redteam` attacks new behavior.
- Findings become `/unlazy` ledger rows — an unverified assumption is `UNPROVEN`, not a footnote.

## Exit condition

The claim's assumptions are enumerated and marked verified-or-not, at least one genuine falsification attempt was actually executed, the evidence itself was audited, and findings are reported concretely — including a plain statement of what was never attacked.
