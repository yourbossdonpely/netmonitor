import { parseReady } from '../lib/rounds.mjs';

// The judge's findings.md says whether the product is ready to ship, in a line a model wrote. Anything else it wrote around that line
// must leave the answer as yes, no, or not said.
export function fuzz(data) {
  const answer = parseReady(data.toString('utf8'));
  if (answer !== true && answer !== false && answer !== null) throw new Error(`the answer is ${String(answer)}`);
}
