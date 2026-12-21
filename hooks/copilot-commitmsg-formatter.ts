import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { applyEdits, classify, findCommits, MERGE_HEAD_ARGS, resolve, rewrite, type Edit } from './commit.ts'
import { checkMessage, DEFAULT_RULES, type Rules } from './message.ts'

const CONFIG = join(homedir(), '.copilot', 'commitmsg-formatter.json')
const SHELL = new Set(['bash', 'powershell', 'Bash', 'PowerShell'])
const LITERAL = {
  bash: "Pass the message as literal text: -m '<message>', or -F - with a quoted heredoc (<<'EOF').",
  pwsh: "Pass the message as literal text: -m with a single-quoted here-string (@'<newline>...<newline>'@), or pipe one into git commit -F -.",
}

export function rulesFrom(options: Record<string, unknown>): { rules: Rules; error?: string } {
  const int = (v: unknown, min: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min ? Math.floor(v) : fallback)
  const disallowed: RegExp[] = []
  let error: string | undefined
  for (const line of String(options.disallowedPatterns ?? '').split(/\r?\n/)) {
    const source = line.trim()
    if (source === '') continue
    try {
      disallowed.push(new RegExp(source))
    } catch {
      error ??= `the disallowedPatterns option holds an invalid regular expression (${source}), so no commit message can be checked. Fix the option.`
    }
  }
  const rules: Rules = {
    subjectMax: int(options.subjectMax, 10, DEFAULT_RULES.subjectMax),
    bodyWrap: int(options.bodyWrap, 20, DEFAULT_RULES.bodyWrap),
    requireGitmoji: options.requireGitmoji !== false,
    disallowed,
  }
  return error === undefined ? { rules } : { rules, error }
}

function emit(reason: string): never {
  const text = `commitmsg-formatter: ${reason}`
  process.stdout.write(JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: text, hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: text } }))
  process.exit(0)
}

function merging(dir: string): boolean {
  try {
    execFileSync(MERGE_HEAD_ARGS(dir)[0]!, MERGE_HEAD_ARGS(dir).slice(1), { stdio: 'ignore', timeout: 15_000, windowsHide: true })
    return true
  } catch {
    return false
  }
}

function main() {
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}') as Record<string, any>
  const tool = String(input.tool_name ?? input.toolName ?? '')
  const args = (input.tool_input ?? input.toolArgs ?? {}) as Record<string, unknown>
  const command = typeof args.command === 'string' ? args.command : ''
  if (!SHELL.has(tool) || !/\bcommit\b/.test(command)) return

  let options: Record<string, unknown> = {}
  try {
    options = JSON.parse(readFileSync(CONFIG, 'utf8'))
  } catch {}
  const { rules, error } = rulesFrom(options)
  const shell = tool.toLowerCase() === 'powershell' ? 'pwsh' : 'bash'
  const literal = LITERAL[shell]
  const commits = findCommits(command, String(input.cwd ?? process.cwd()), shell)
  if (commits.length === 0) return
  if (error !== undefined) emit(error)

  for (const commit of commits) {
    const plan = classify(commit)
    if (plan.action === 'skip') continue
    if (plan.action === 'deny') emit(plan.reason)
    if (plan.action === 'merge') {
      if (commit.dir !== undefined && merging(commit.dir)) continue
      emit('--no-edit requires --amend, --fixup or a merge in progress. On its own it reuses a message nobody authored. Pass a message instead.')
    }

    const texts: string[] = []
    for (const source of plan.sources) {
      if (source.kind === 'unknown') emit(`the commit message cannot be checked: ${source.reason}. ${literal}`)
      if (source.kind === 'text') {
        texts.push(source.text)
        continue
      }
      const path = resolve(source.path, commit.dir)
      if (path === undefined || !existsSync(path)) emit(`the -F file ${source.path} could not be read, so its message cannot be checked. ${literal}`)
      texts.push(readFileSync(path, 'utf8'))
    }

    const verdict = checkMessage(texts.join('\n\n'), rules)
    const corrected = verdict.changed ? `\n\nNormalized message (${verdict.fixes.join('; ')}):\n${verdict.message}` : ''
    if (verdict.errors.length > 0) {
      const list = verdict.errors.map(err => `  - ${err}`).join('\n')
      emit(`commit message rejected (subject ${verdict.subjectLength}/${rules.subjectMax} characters):\n${list}\nFix every item and run the commit again.${corrected}`)
    }
    if (verdict.changed) emit(`the commit message needs normalizing. Run the commit again with this message:\n${verdict.message}\n(${verdict.fixes.join('; ')})`)
  }
}

try {
  main()
} catch (err) {
  emit(`its commit-message check failed (${err instanceof Error ? err.message : String(err)}).`)
}
