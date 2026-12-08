# copilot-commitmsg-formatter

Port of `claude-commitmsg-formatter` to a GitHub Copilot `preToolUse` hook. The hook validates the message of each `git commit` that a shell tool runs.

## Rules

- The subject has at most 50 code points (`subjectMax`).
- The subject opens with exactly one gitmoji glyph from the bundled official list. Stacked emoji and `:shortcodes:` are denied.
- The subject has no colon.
- The commit has a body. Trailers alone do not count.
- No `disallowedPatterns` regular expression matches the message.
- The body wraps at 72 characters (`bodyWrap`). Lists, trailers and long URLs follow the rules in `hooks/message.ts`.
- Forms that open an editor are denied. Messages that git generates (`--amend --no-edit`, `--fixup=<commit>`, `-C <commit>`, `--no-edit` during a merge) are not checked.
- A message from a shell expansion or from a pipe cannot be checked and is denied.
- If the check fails, the hook denies the commit.

## Difference from the Claude mod

Copilot hooks cannot rewrite the command. When the message needs normalizing, the hook denies the commit and prints the normalized message. The agent runs the commit again with that message.

## Install

1. Install Node 24 or later.
2. Copy `hooks.example.json` to `~/.copilot/hooks/commitmsg-formatter.json`. Change the path to the clone.
3. Optional. Copy `commitmsg-formatter.example.json` to `~/.copilot/commitmsg-formatter.json`.

## Limits

- Commits that run through `bash -c '...'`, `xargs` or scripts are not seen.
- The shell parser reads POSIX syntax. PowerShell quoting and here-strings are not parsed.
- `cd` is tracked in command order, not by subshell scope.

## Test

```
node --test tests/commit.test.ts tests/message.test.ts
```
