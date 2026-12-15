/** Command-line helpers, in their own module so they can be tested without running the command. */

/**
 * A flag, not an option.
 *
 * `--repair` takes no value, so it must be recognised wherever it appears: reading the argument after
 * it would silently swallow a following option, and reading only `--flag value` pairs would miss a
 * flag placed last, which is exactly how a repair gets run as a normal backfill by mistake.
 */
export function hasFlag(argv: string[], name: string): boolean {
  return argv.includes(`--${name}`);
}

export function optionValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
}
