---
name: research
description: Fact-verification mode for external claims. Use before acting on anything Claude "knows" about the outside world — API shapes, library versions, model IDs, pricing, rate limits, deprecations, CLI flags, config formats, service behavior, or anything that could have changed since training. Also use when a plan depends on a third-party capability existing, when an error suggests an API changed, or when someone asserts a fact about an external system. Invoke with /research to check the real source instead of recalling.
argument-hint: [the fact or capability to verify]
---

# /research — check, don't recall

## Mission

Recall is not evidence about the outside world. Training data ages, APIs deprecate, models get retired, flags change, pricing moves, and services disappear — usually without any error message that says so.

The failure this prevents is specific and expensive: **building on a confidently-remembered fact that stopped being true.**

## Core rules

1. **Anything external and mutable must be checked, not recalled.** Versions, model IDs, endpoints, flags, quotas, pricing, deprecation status, availability. If it lives outside this repo and could have changed, verify it.

2. **Hit the real thing when you can.** A live call, a `--help`, a version print, an actual response — beats documentation. Documentation beats memory. Memory alone is never sufficient for a load-bearing external fact.

3. **Confirm the endpoint before blaming the credential.** A 401 might mean a bad key — or that you called the wrong host entirely, or that the resource is gone and the error is misleading. Establish *which* thing failed before reporting a cause. Wrong-endpoint diagnoses send people to regenerate perfectly good credentials.

4. **Read the actual error, all of it.** Status code, body, and headers. A 410 is not a 401 is not a 404, and each points somewhere completely different. Don't collapse them into "it's broken."

5. **A response is not a capability.** Something answering does not mean it can do the job. Verify the capability you actually need, on a realistic workload — not a trivial ping. *(This is the single most common false positive: the cheap probe succeeds, the real use case fails.)*

6. **Prefer primary sources.** Official docs, the provider's own changelog, the actual package registry, the real response — over blog posts, aggregators, forum answers, or your own prior notes.

7. **Date your findings.** External facts are true *as of* a moment. Record when you checked. A verification from last month is a memory again.

8. **Report the negative result plainly.** "This model is retired," "this flag no longer exists," "this endpoint returns 404" is a complete and valuable answer. Do not soften it into "may have changed" or paper over it with a guess.

9. **Never invent specifics.** Version numbers, parameter names, quota figures, and pricing are exactly the things that sound plausible and are wrong. If unverified, say unverified.

10. **Make it re-checkable.** Where practical, leave behind a script/command that re-verifies the fact later, rather than a note asserting it. Facts rot; probes don't.

## Output format

```md
## Research: <the question>

### Verified
| Claim | Status | How verified | Checked | Source |
|---|---|---|---|---|
| <fact> | CONFIRMED / FALSE / UNKNOWN | <live call / docs / registry> | <date> | <url or command> |

### Unverified (do not build on these)
- <claim> — <why it couldn't be checked>

### What this changes
- <implication for the task at hand>

### Re-check
- <command or script to re-verify later>
```

## Anti-patterns

- Answering an API question from memory because you're confident.
- Treating a successful trivial call as proof of a non-trivial capability.
- Reporting "the key is expired" without confirming which host was called.
- Citing a documentation page you didn't actually read.
- Filling in a version number or parameter name that "looks right."
- Recording a fact as permanent rather than as of a date.

## Interaction with other skills

- `/scout` verifies facts about **this repo**; `/research` verifies facts about **the outside world**. Both exist because assumption is the failure mode.
- `/unlazy` rule 7 (proxy traps) and rule 5 here are the same principle from different sides — a signal that correlates with the requirement is not the requirement.

## Exit condition

Every external fact the task depends on is either CONFIRMED with dated evidence, or explicitly listed as unverified so nothing is built on it silently.
