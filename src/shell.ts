// Commands the person can paste into their own terminal, with every value intact.

export type Command = readonly [program: string, ...args: string[]]

/** Joins commands so that one that fails stops the rest. */
export function script(platform: NodeJS.Platform, commands: readonly Command[]): string {
  return platform === 'win32' ? powershell(commands) : posix(commands)
}

function posix(commands: readonly Command[]): string {
  return commands.map((words) => words.map(posixWord).join(' ')).join(' &&\n')
}

function posixWord(word: string): string {
  return /^[\w./:@-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`
}

/** Windows PowerShell 5.1 has no `&&`, so each command runs inside an `if` on the one before it. */
function powershell(commands: readonly Command[]): string {
  const lines = commands.map((words) => `& ${words.map(powershellWord).join(' ')}`)
  return [
    // PowerShell 7.3 changed how it passes double quotes; this makes it match 5.1, which ignores it.
    `$PSNativeCommandArgumentPassing = 'Legacy'`,
    ...lines.flatMap((line, index) => (index === 0 ? [line] : ['if ($?) {', line])),
    ...(lines.length > 1 ? ['}'.repeat(lines.length - 1)] : [])
  ].join('\n')
}

function powershellWord(word: string): string {
  const argument = word
    // Programs read \" as a quote, and backslashes as themselves unless they precede one.
    .replace(/(\\*)"/g, '$1$1\\"')
    // PowerShell 5.1 wraps a value with spaces in quotes, which a last backslash would escape.
    .replace(/\\$/, (last) => (/\s/.test(word) ? `${last} ` : last))
  // PowerShell also ends a string at a curly single quote.
  return /^[\w./:-]+$/.test(argument) ? argument : `'${argument.replace(/['‘’‚‛]/g, '$&$&')}'`
}
