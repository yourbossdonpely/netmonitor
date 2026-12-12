import { parseHelperStarts } from '../lib/provenance.mjs';

// Cursor's hook log is a file this tool did not write: blocks of JSON between INPUT: and OUTPUT: lines, often cut off at the end.
// A bad block is skipped. It does not stop the others, and what is returned always has the shape the checks read.
export function fuzz(data) {
  for (const start of parseHelperStarts(data.toString('utf8'))) {
    if (typeof start.task !== 'string') throw new Error('a helper start has a task that is not text');
    if (start.at !== null && typeof start.at !== 'string') throw new Error('a helper start has a time that is not text');
    if (!Object.hasOwn(start, 'toolCallId') || !Object.hasOwn(start, 'model') || !Object.hasOwn(start, 'type')) throw new Error('a helper start lacks a field');
  }
}
