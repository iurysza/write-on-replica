---
name: writeon
description: Inspect open drafts and leave non-destructive review comments and in-place suggestions in Write On for macOS via the `writeon` CLI. Use when asked to read, review, proofread, critique, or annotate a document open in Write On.
---

# Write On CLI

Write On exposes strictly read-only inspection and non-destructive review annotations over its local Unix socket (`~/Library/Application Support/Write_On/control.sock`). Direct text editing is intentionally disallowed: you read the draft and leave comments or suggestions; the writer applies or dismisses them in Write On.

Never edit an open Write On `.md` file directly on disk. Autosave will race with your edit, and saved files carry trailing `<!-- write_on {...} -->` metadata.

## Binary and connection

1. Use `writeon` if it is on `PATH`.
2. Otherwise invoke `/Applications/Write_On.app/Contents/SharedSupport/bin/writeon` directly (or symlink it to `~/.local/bin/writeon`).
3. Run `writeon --help` for full command syntax and flags.

Global flags: `--window <id>` (default: frontmost window), `--json` (machine-readable output), `--socket <path>` (or `WRITEON_SOCKET`), and `--request-id <id>` (idempotency key for safely retrying mutating review calls).

If a command fails with `connection_failed`, Write On is not running or its socket is missing. Ask the user to launch Write On and retry.

## Review workflow

1. **Discover windows:** Run `writeon windows --json`. Pass `--window <id>` to later commands when multiple windows are open.
2. **Read structured blocks:** Run `writeon read --format json` before anchoring any note. It returns `blocks` (0-based `index`, `kind`, and plain `text`), `markdown`, `text`, `selection`, `counts`, `ui`, and `reviewCount`. Use `read --format markdown` or `read --format text` only when reading prose without anchoring.
3. **Check existing notes:** Run `writeon review list --status open --json` before adding notes on a follow-up pass so you do not duplicate feedback.
4. **Submit notes atomically:** Pipe a JSON array into `writeon review batch --json` whenever leaving two or more notes. Batch validates every item before adding any, so a bad quote never leaves a partial review.
5. **Single-note and sidebar commands:**
   - `writeon review comment` (document, paragraph, or inline comment)
   - `writeon review suggest` (paragraph or inline replacement suggestion)
   - `writeon review focus <id>` (open sidebar, scroll to note, pulse highlight)
   - `writeon review resolve <id>`, `writeon review delete <id>`, `writeon review clear [--resolved]`
   - `writeon review open`, `writeon review close`

## Anchoring rules

- **Quote from `blocks[i].text`, never from `markdown`:** `blocks[i].text` is plain run text without Markdown markers (`**`, `*`, `` ` ``, `# `). Quoting `**bold**` or `# Title` fails with `quote_not_found`.
- **Skip blank blocks:** Blocks with `kind: "blank"` reject anchors (`blank_block`).
- **Disambiguate repeats:** If a quote matches multiple places, the CLI fails with `ambiguous_quote` and lists `[occurrence] block N: preview`. Pass `block` (preferred) or 1-based `occurrence`.
- **Pick the right scope:**
  - `general: true` pins a whole-document note at the top of the Review sidebar.
  - `block` without `quote` marks the paragraph on the right margin.
  - `quote` (ideally paired with `block`) highlights that exact span inline.
- **Keep suggestions surgical:** `replace` must differ from the quoted text (`no_change`). Write On applies a suggestion verbatim in place (separate from Alternatives), so quote only the word, phrase, or sentence you want replaced. Keep `body` to a brief reason why.
- **Set `author`:** Pass `--author "<YourName>"` (or `"author"` in batch items) so the writer sees who left the notes.

## Batch JSON format

```bash
writeon review batch --json <<'EOF'
[
  { "general": true, "body": "Strong opening; tighten section 2.", "author": "Agent" },
  { "block": 2, "body": "Consider splitting this paragraph.", "author": "Agent" },
  { "block": 4, "quote": "steady rhythm", "body": "Good phrasing here.", "author": "Agent" },
  { "block": 2, "quote": "very good", "replace": "sharp", "body": "Stronger adjective", "author": "Agent" }
]
EOF
```

In batch items, `"replace"` implies a suggestion, `"general": true` implies a document-level comment, and otherwise the item is a comment. Optional fields: `block`, `quote`, `occurrence`, `author`, `kind`.

## Editorial habits

- Lead with at most one `general` note for overall structure or tone.
- Use `suggest` for concrete rewrites and `comment` for open questions or structural feedback where the writer should decide.
- Favor high-signal notes over flooding the sidebar with minor nitpicks.
- On follow-up passes, re-read `read --format json` and `review list --status open --json` to see which notes were applied, resolved, or detached. Only resolve, delete, or clear notes when the writer asks.
