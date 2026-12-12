import { CliError } from '../lib/errors.mjs';
import { parseDeadline } from '../lib/clock.mjs';

const NOW = new Date('2026-01-15T12:00:00Z');

// The owner types a deadline in words. The answer is a real time or a CliError that says what to type, never a date that is not a date
// and never another error, which would reach the owner as a crash.
export function fuzz(data) {
  const text = data.toString('utf8');
  let deadline;
  try {
    deadline = parseDeadline(text, NOW);
  } catch (error) {
    if (error instanceof CliError) return;
    throw error;
  }
  if (!(deadline instanceof Date) || Number.isNaN(deadline.getTime())) throw new Error(`"${text}" gave a deadline that is not a time`);
}
