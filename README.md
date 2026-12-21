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
- A message from a shell expansion, or from a pipe that is not a literal string, cannot be checked and is denied.
- If the check fails, the hook denies the commit.

## PowerShell

The hook parses `powershell` tool commands with a PowerShell lexer (`hooks/pwsh.ts`) and `bash` tool commands with a POSIX lexer (`hooks/shell.ts`). The PowerShell lexer reads these message forms:

- A single-quoted here-string as the `-m` value: `git commit -m @'` on one line, the message, then `'@` at the start of a line.
- A single-quoted here-string piped into `git commit -F -`.
- A variable that an earlier statement in the same command set to a quoted string: `$msg = @'...'@`, then `-m $msg` or `$msg | git commit -F -`.
- Single-quoted strings (`''` is an apostrophe) and double-quoted strings with backtick escapes. A `$` expansion in a double-quoted string or a `@"..."@` here-string is denied.

The lexer also tracks `Set-Location`, `Push-Location` and `cd`, the `&` call operator, and `$env:GIT_EDITOR`.

## Difference from the Claude mod

Copilot hooks cannot rewrite the command. When the message needs normalizing, the hook denies the commit and prints the normalized message. The agent runs the commit again with that message.

## Install

1. Install Node 24 or later.
2. Copy `hooks.example.json` to `~/.copilot/hooks/commitmsg-formatter.json`. Change the path to the clone.
   Keep the camelCase event name `preToolUse`. The PascalCase name `PreToolUse` reports both the `bash` and `powershell` tools as `Bash`. The hook then parses PowerShell commands as bash. The camelCase matcher is an anchored regex, so `*` is not valid there.
3. Optional. Copy `commitmsg-formatter.example.json` to `~/.copilot/commitmsg-formatter.json`.

## Limits

- Commits that run through `bash -c '...'`, `pwsh -c '...'`, `xargs` or scripts are not seen.
- A PowerShell variable is known only when the same command sets it to a quoted string.
- `cd` is tracked in command order, not by subshell scope.

## Test

```
node --test tests/commit.test.ts tests/message.test.ts
```
