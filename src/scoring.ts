import type { AuditSummary, Finding, Severity } from './types/findings.js';

export const SEVERITY_WEIGHTS: Readonly<Record<Severity, number>> = {
  critical: 15,
  major: 7,
  minor: 2,
};

type Scored = Pick<Finding, 'severity'>;

export function calculatePenalty(findings: readonly Scored[]): number {
  return findings.reduce((sum, f) => sum + SEVERITY_WEIGHTS[f.severity], 0);
}

export function scoreFromPenalty(penalty: number): number {
  return Math.min(100, Math.max(0, 100 - penalty));
}

/**
 * 100 minus the weighted findings, clamped to 0..100.
 * The score is not normalized by code size, so only compare scores for the same target.
 */
export function calculateComplianceScore(findings: readonly Scored[]): number {
  return scoreFromPenalty(calculatePenalty(findings));
}

export function summarize(findings: readonly Finding[], filesAnalyzed: number): AuditSummary {
  const bySeverity: Record<Severity, number> = { critical: 0, major: 0, minor: 0 };
  for (const f of findings) bySeverity[f.severity]++;
  return {
    score: calculateComplianceScore(findings),
    penalty: calculatePenalty(findings),
    totalFindings: findings.length,
    bySeverity,
    filesAnalyzed,
  };
}
