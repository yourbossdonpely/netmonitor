import { parseFrontmatter, parseSkillFrontmatter } from '../lib/skill-spec.mjs';

// A SKILL.md can hold any bytes: a stranger's skill, a half-written one, a file cut off. Reading its front matter must never throw, must
// give the same answer through both parsers, and must keep the body as the end of the file.
export function fuzz(data) {
  const text = data.toString('utf8');
  const parsed = parseSkillFrontmatter(text);
  const flat = parseFrontmatter(text);
  if ((parsed === null) !== (flat === null)) throw new Error('the two parsers disagree on whether the file has front matter');
  if (parsed === null) return;
  if (!text.endsWith(parsed.body)) throw new Error('the body is not the end of the file');
  if (!Array.isArray(parsed.problems) || parsed.problems.some((problem) => typeof problem !== 'string')) throw new Error('problems is not a list of sentences');
  for (const [key, value] of Object.entries(parsed.fields)) if (typeof value !== 'string') throw new Error(`the value of ${key} is not text`);
  if (parsed.metadata !== null) for (const [key, value] of Object.entries(parsed.metadata)) if (typeof value !== 'string') throw new Error(`the metadata value of ${key} is not text`);
  // "given twice" is a claim about the file, so the file has to hold the key twice.
  for (const problem of parsed.problems) {
    const twice = /^(?:the key|metadata) (\S+) is given twice$/.exec(problem);
    if (twice && parsed.raw.split(/\r?\n/).filter((line) => line.trimStart().startsWith(`${twice[1]}:`)).length < 2) throw new Error(`"${problem}" but the front matter does not hold ${twice[1]} twice`);
  }
}
