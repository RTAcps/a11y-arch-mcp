/**
 * Audits the before/after fixtures and prints scores and timings as Markdown.
 * Scores are deterministic. Timings depend on the machine.
 */
import { cpus } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { calculatePenalty, calculateComplianceScore } from '../src/scoring.js';
import { auditA11y } from '../src/tools/auditA11y.js';
import { auditArchitecture } from '../src/tools/auditArchitecture.js';
import type { Finding } from '../src/types/findings.js';
import { Workspace } from '../src/workspace.js';

const WARMUP = 50;
const ITERATIONS = 500;

const workspace = new Workspace(
  path.join(fileURLToPath(new URL('..', import.meta.url)), 'tests', 'fixtures'),
);

const audits: [name: string, run: (target: string) => Finding[]][] = [
  ['WCAG 2.2 AA', (target) => auditA11y({ path: target }, workspace).findings],
  ['Architecture', (target) => auditArchitecture({ path: target }, workspace).findings],
];
audits.push(['Combined', (target) => audits.slice(0, 2).flatMap(([, run]) => run(target))]);

function measure(run: () => unknown): { median: number; p95: number } {
  for (let i = 0; i < WARMUP; i++) run();
  const samples = Array.from({ length: ITERATIONS }, () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  }).sort((a, b) => a - b);
  return {
    median: samples[Math.floor(ITERATIONS / 2)]!,
    p95: samples[Math.floor(ITERATIONS * 0.95)]!,
  };
}

console.log(`Node ${process.version}, ${process.platform}, ${cpus()[0]?.model.trim()}`);
console.log(`${ITERATIONS} iterations after ${WARMUP} warm-up runs, including file reads\n`);
console.log('| Audit | Findings before | Findings after | Penalty before | Score before | Score after | Median (before) | p95 (before) |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');

let regressed = false;
for (const [name, run] of audits) {
  const before = run('before');
  const after = run('after');
  const { median, p95 } = measure(() => run('before'));
  const scores = [calculateComplianceScore(before), calculateComplianceScore(after)] as const;
  regressed ||= scores[1] !== 100 || scores[0] >= scores[1];
  console.log(
    `| ${name} | ${before.length} | ${after.length} | ${calculatePenalty(before)} | ${scores[0]} | ${scores[1]} | ${median.toFixed(2)} ms | ${p95.toFixed(2)} ms |`,
  );
}
if (regressed) {
  console.error('\nUnexpected scores: the "after" fixtures must score 100 and beat "before".');
  process.exitCode = 1;
}
