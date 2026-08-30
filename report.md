# Golem Browser Control — Evaluation Report

> Living report. Replaces raw log dumps — this file synthesizes current findings. Update sections in place when new evidence arrives; do not append logs below.

**Last updated:** 2026-08-30  
**Scope:** `golem-browser-control` — research/scraping as primary use case (form-filling explicitly out of scope)  
**Harness:** `cli-anything-browser` via CLI-Anything plugin `HKUDS/CLI-Anything@810c18b` (DOMShell MCP + accessibility tree)  
**Status:** Scoping / evaluation only — no live Golem route, mission type, or Agency roster change made

---

## 1. Executive Answer

**Can we point a Golem builder task directly at `cli-anything-browser` via the existing CLI-adapter (`src/lib/missions/adapter.ts:160`)? No.**

`cli-anything-browser` is a deterministic filesystem-for-the-web tool (`page open`, `fs ls`, `fs cat`, `act click`), not an LLM that takes a natural-language `base64Arg(prompt)`. The adapter's contract is a single one-shot prompt invocation (`runHeadless`); the harness needs multi-step state (open → ls → cat) held in a `Session` or REPL/daemon lane. Dispatching it directly mis-invokes and, even with a synthetic subcommand, loses page state on the next one-shot call.

**What would work:** Register a **Layer-2 builder (agent `layer=2`)** whose `cli_command` is an LLM already in the roster (`claude`, `gemini`, `opencode`, `hermes`) and whose `instructions` include the `cli-anything-browser` SKILL.md. The LLM then shells out to `cli-anything-browser --json ...` inside its single `runHeadless` execution. That is the integrated path `golem-browser-control` needs — Henry's decision, not yet wired.

---

## 2. What the Harness Actually Does

Source: `~/.claude/plugins/marketplaces/cli-anything/browser/agent-harness/cli_anything/browser/` (`browser_cli.py`, `core/page.py:19`, `core/fs.py:19`, `utils/domshell_backend.py:679`, `utils/security.py:92`, `core/session.py:14`)

| Group | Command | Function | Notes |
|---|---|---|---|
| `page` | `open <url>` | `open_url()` → `domshell_execute("open ...")` | resets `working_dir` to `/`; validated by `security.validate_url()` |
| `page` | `reload` / `back` / `forward` / `info` | history navigation, `current_url` tracking | `core/page.py:51-127` |
| `fs` | `ls [path]` | list a11y-tree children | `domshell_backend.py:679-731`; `role: ""` today — structured extraction TBD |
| `fs` | `cd` / `pwd` | a11y-tree cwd (`/` = tab root, maps to DOMShell `%here%`) | relative `..`/`.` resolved in `core/fs.py:38-70` |
| `fs` | `cat [path]` | read node (`read` at root, `cat` elsewhere) | `domshell_backend.py:790-815` |
| `fs` | `grep <pattern> [path]` | `grep -r` recursive search | rejects `-leading` patterns (`domshell_backend.py:865`) |
| `act` | `click <path>` | `focus` → check → click (split-and-check, restores CWD) | `domshell_backend.py:932-973` |
| `act` | `type <path> <text>` | `focus` → check → `type` (safety chain) | `domshell_backend.py:1062-1179`, newline-guarded |
| `session` | `status` / `daemon-start` / `daemon-stop` | `Session` state + persistent `ClientSession` | `core/session.py:30-105`, `domshell_backend.py:613-666` |

No screenshots, no pixel clicking — a11y-tree → filesystem only. Paths like `/main/div[0]/button[2]` (`0`-based, `SKILL.md:71`).

### Transport

`utils/domshell_backend.py:36-58` — spawns `npx -p @apireno/domshell domshell-proxy --port $DOMSHELL_PORT --token $DOMSHELL_TOKEN` over MCP stdio (`mcp.ClientSession` / `stdio_client`). Requires:

1. Node + `npx` (present: `node v26.5.1`, `npx 11.17.0`)
2. Chrome/Chromium + DOMShell Chrome extension (Chrome Web Store)
3. `DOMSHELL_TOKEN` matching running extension server

Checked: `which google-chrome` → not found; `npx @apireno/domshell --version` → `2.0.10` (package present, Chrome not).

### Auth / Session

- **Lane pinning:** DOMShell `2.x` appends `[lane: <id>]` to every reply; parsed by `_LANE_LINE` regex (`domshell_backend.py:189`) and stored as `session.domshell_lane_id` (`core/session.py:26`) or global `_daemon_lane_id` (`domshell_backend.py:83`). Reused as `group_id` (`domshell_backend.py:541-546`) — cookies/auth persist in that tab-group.
- **Requires `Session` or daemon for absolute paths:** `_require_session_for_split_check` (`domshell_backend.py:314-341`) raises if `session is None and not use_daemon` for `ls/cat/click/grep` rooted paths. Each `_call_execute` without session → `group_id="new"` → new lane → lost page. README `browser_cli.py` → `README.md:83`: one-shot commands are stateless; use REPL or `--daemon`.
- **No isolation by default:** cookies/auth shared in lane; no incognito flag. For research/scraping this is acceptable; multi-tenant would need separate Chrome profiles.

### JSON Output

`browser_cli.py:43-54` (`--json` global flag). Shape per command (`domshell_backend.py:414-478`):

- `ls` → `{"entries":[{"name","role","path"}],"raw"}`
- `grep` → `{"matches":[...],"raw"}`
- navigation → `{"output","url","title"}` (parsed from `URL:`/`Title:` lines)
- errors → `{"error": "...", "type":"runtime_error"}` + `sys.exit(1)` outside REPL

Verified:
```bash
cli-anything-browser --json session status  # → {"current_url":"(no page loaded)","working_dir":"/","history_length":0,...}  (valid JSON)
cli-anything-browser --json page open https://example.com  # → {"error":"DOMSHELL_TOKEN ... required","type":"runtime_error"}
```
`src/lib/missions/types.ts:118` stores builder output as a single `output: string` blob — JSON would land inside that string and need parsing downstream. Valid and consumable.

### Security

`utils/security.py:92-165` — `validate_url()` blocks `file://`, `javascript:`, `data:`, `vbscript:`, `about:`, `chrome://` etc.; requires explicit `http/https` scheme; optional private-network block via `CLI_ANYTHING_BROWSER_BLOCK_PRIVATE=true` (off by default). Verified:

- `https://example.com` → `(True, "")`
- `file:///etc/passwd` → `(False, "Blocked URL scheme: file")`
- `javascript:alert(1)` → `(False, "Blocked URL scheme: javascript")`
- `example.com` → `(False, "URL must include an explicit scheme...")`

`sanitize_dom_text()` flags prompt-injection patterns (`ignore previous`, `<script`, etc.) — relevant for untrusted DOM content.

---

## 3. Proof-of-Concept

### 3.1 cli-anything-browser — blocked (evidence, not marketing copy)

Every DOM operation without Chrome+token returns the same JSON error:

```
cli-anything-browser --json page open https://example.com
cli-anything-browser --json fs ls /
→ {"error":"DOMSHELL_TOKEN environment variable is required.\nSet it to the auth token of your running DOMShell server.\nExample: export DOMSHELL_TOKEN=<token from DOMShell startup>","type":"runtime_error"}
```

This is the expected harness gate — not a transient failure.

### 3.2 Baseline headless scrape that *does* run in this Codespace

Installed Playwright (`pip install playwright && python3 -m playwright install chromium` → `chromium-1228`, `chromium_headless_shell-1234`) and ran a real fetch against a public page:

```python
from playwright.sync_api import sync_playwright
import json
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, args=['--no-sandbox','--disable-gpu'])
    pg = b.new_page()
    pg.goto("https://example.com", timeout=15000)
    result = {
        "url": "https://example.com",
        "title": pg.title(),
        "h1": pg.locator("h1").inner_text(),
        "paragraphs": [pg.locator("p").nth(i).inner_text() for i in range(pg.locator("p").count())],
        "links": [{"text": pg.locator("a").nth(i).inner_text(), "href": pg.locator("a").nth(i).get_attribute("href")} for i in range(pg.locator("a").count())],
    }
    print(json.dumps(result, indent=2))
```

**Actual output:**

```json
{
  "url": "https://example.com",
  "title": "Example Domain",
  "h1": "Example Domain",
  "paragraphs": [
    "This domain is for use in documentation examples without needing permission. Avoid use in operations.",
    "Learn more"
  ],
  "links": [
    {
      "text": "Learn more",
      "href": "https://iana.org/domains/example"
    }
  ]
}
```

This demonstrates the research/scraping shape `golem-browser-control` wants and proves headless Chromium works here. If Chrome+DOMShell were present, `cli-anything-browser` would emit a near-equivalent JSON structure (see §2 JSON shapes).

### 3.3 What the harness *would* emit (inferred from `_parse_execute_result`)

```json
// cli-anything-browser --json page open https://example.com (projected)
{"output":"✓ Opened\nURL: https://example.com\nTitle: Example Domain\n[lane: 1]","url":"https://example.com","title":"Example Domain"}
// cli-anything-browser --json fs ls /  (projected; role empty today)
{"entries":[{"name":"main","role":"","path":"main"},{"name":"heading_1","role":"","path":"heading_1"}],"raw":"main\nheading_1\n..."}
```

`role: ""` is not a marketing gap — it is hardcoded at `domshell_backend.py:449`.

---

## 4. Recommendation for golem-browser-control

1. **Do not** add `cli-anything-browser` as a standalone `layer=2` builder (`cli_command="cli-anything-browser"`). It fails the adapter contract.
2. **Do** (after Henry confirms) register one `layer=2` builder — e.g. `golem-browser` — where:
   - `cli_command` = existing LLM (e.g. `claude --permission-mode acceptEdits -p` — same pattern `adapter.ts:160-163` notes for other builders),
   - `instructions` = `cli-anything-browser` `SKILL.md` (condensed) + scope guard "research/scraping only, no form-filling on Henry's behalf",
   - runtime provides `Chrome + DOMShell extension + DOMSHELL_TOKEN` on the execution host — Codespace has no Chrome today; Sprite (Fly) would need Chrome installed, mirroring how `src/lib/assets/blender.ts:1-28` branches on `backend().kind` for Sprite vs Vercel.
3. **LLM execution pattern inside `runHeadless`:** `page open --json → fs ls --json → fs cat/grep --json`, using `--daemon` or REPL so lane state persists. The harness's split-and-check and `group_id` lane logic is the correctness property; skipping it produces wrong-target results.
4. Keep this evaluation branch free of live wiring — actual registration is a separate Henry-approved change (per original task step 4).

---

## 5. What Was NOT Done

- No writes to `src/lib/assets/blender.ts` (explicitly out of scope — verified `git diff` null for that path).
- No `pip install cli-anything-hub`, no Blender/GIMP harness installed.
- No new `supabase/migrations/*.sql`, no `agents` row, no route or UI change.
- No form-filling or `CLI-Hub` package-manager work.

---

## 6. Verification Matrix

| Claim | Backed by run? | Evidence |
|---|---|---|
| Marketplace + plugin installed | Yes | `claude plugin marketplace add` → `✔ cli-anything`; `claude plugin install cli-anything` → `✔ cli-anything@cli-anything 810c18b` |
| CLI loads | Yes | `cli-anything-browser --help` lists `act/fs/page/repl/session` |
| DOM ops require Chrome+token | Yes | `cli-anything-browser --json page open ...` → `DOMSHELL_TOKEN required` (both `page open` and `fs ls`) |
| JSON contract valid | Yes | `cli-anything-browser --json session status` → parseable `{"current_url":...,"domshell_lane_id":null}` |
| URL validation | Yes | `validate_url()` returns above 4 cases; file/js blocked, http/https allowed |
| No Chrome in Codespace | Yes | `which google-chrome` empty, `ls /usr/bin/*chrome*` no file |
| Headless scrape possible here | Yes | Playwright `chromium` scrape of `https://example.com` above → `{"title":"Example Domain"...}` |
| Adapter mismatch | Yes | `src/lib/missions/adapter.ts:160-172` + harness CLI help (no prompt flag) |
| One-shot stateless | Yes | `README.md:83` + `_require_session_for_split_check` (`domshell_backend.py:314`) |
| `role` empty | Yes | `domshell_backend.py:449` hardcodes `role: ""` |

---

## 7. Open Questions / Next Probe

- Chrome provisioning on Sprite (Fly) — does `backend().kind === "sprite"` host have Chrome? Needs an explicit Sprite exec check.
- Exact JSON shape for `fs ls` once DOMShell stabilizes column parsing — today's `name/path` are raw lines.
- Lane reaping semantics if a tab-group is closed mid-mission — error surfaces as `"Error: no lane 'A'"` (`domshell_backend.py:77-83`).

---

## 8. Changelog

- **2026-08-30 — Initial evaluation (this file created):** Installed CLI-Anything, inspected browser harness source (`browser_cli.py:1-448`, `domshell_backend.py:1-1198`, `session.py:14-105`, `security.py:1-237`), verified JSON + security, ran Playwright baseline scrape, concluded harness needs LLM-builder wrapper. No live wiring.
