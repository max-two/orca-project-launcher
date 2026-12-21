/** The value at `path` in data from outside, or undefined. */
export function at(value: unknown, ...path: readonly string[]): unknown {
  return path.reduce<unknown>(
    (current, key) =>
      typeof current === 'object' && current !== null
        ? Object.getOwnPropertyDescriptor(current, key)?.value
        : undefined,
    value
  )
}

export function textAt(value: unknown, ...path: readonly string[]): string {
  const found = at(value, ...path)
  return typeof found === 'string' ? found : ''
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The end of what a program printed, which is where it says what went wrong. Orca refuses to draw a
 *  text of more than 16,384 characters. */
export function excerpt(text: string): string {
  return sentence(text.length > 2000 ? `…${text.slice(-2000)}` : text)
}

/** Programs often leave out the full stop, and the panel may go on after it. */
function sentence(text: string): string {
  const said = text.trimEnd()
  return said === '' || /[.!?]$/.test(said) ? said : `${said}.`
}

export function errorText(error: unknown): string {
  return sentence(error instanceof Error ? error.message : String(error))
}
