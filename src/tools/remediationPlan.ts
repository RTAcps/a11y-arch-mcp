import { ARCH_RULES } from '../analyzers/archRules.js';
import { WCAG_RULES } from '../analyzers/wcagRules.js';
import { calculatePenalty, scoreFromPenalty, SEVERITY_WEIGHTS } from '../scoring.js';
import type {
  AuditReport,
  Finding,
  RemediationItem,
  RemediationPlan,
  RuleDefinition,
} from '../types/findings.js';
import type { Workspace } from '../workspace.js';
import { auditA11y } from './auditA11y.js';
import { auditArchitecture } from './auditArchitecture.js';

const RULES = new Map<string, RuleDefinition>(
  [...Object.values(WCAG_RULES), ...Object.values(ARCH_RULES)].map((rule) => [rule.id, rule]),
);
const EFFORT_ORDER = { low: 0, medium: 1, high: 2 } as const;

export interface RemediationPlanInput {
  path?: string | undefined;
  templateContent?: string | undefined;
  componentContent?: string | undefined;
}

/** Runs the audits that apply to the input and turns their findings into one ordered plan. */
export function generateRemediationPlan(
  input: RemediationPlanInput,
  workspace: Workspace,
): RemediationPlan {
  return buildRemediationPlan(runAudits(input, workspace));
}

function runAudits(input: RemediationPlanInput, workspace: Workspace): AuditReport[] {
  const { path, templateContent, componentContent } = input;
  if (path !== undefined) {
    if (templateContent !== undefined || componentContent !== undefined) {
      throw new Error('Provide either `path` or source content, not both.');
    }
    const a11y = auditA11y({ path }, workspace);
    if (path.endsWith('.html')) return [a11y];
    // A single component without an inline template is fully covered by the architecture audit.
    if (path.endsWith('.ts')) a11y.skipped = [];
    return [a11y, auditArchitecture({ path }, workspace)];
  }
  const reports: AuditReport[] = [];
  if (templateContent !== undefined) reports.push(auditA11y({ content: templateContent }, workspace));
  if (componentContent !== undefined) {
    const fileName = 'inline.component.ts';
    const a11y = auditA11y({ content: componentContent, fileName }, workspace);
    if (a11y.summary.filesAnalyzed > 0) reports.push(a11y);
    reports.push(auditArchitecture({ content: componentContent, templateContent }, workspace));
  }
  if (reports.length === 0) {
    throw new Error('Provide `path`, `templateContent` or `componentContent`.');
  }
  return reports;
}

/** Groups findings by rule. Order: severity, then lowest effort, then most occurrences. */
export function buildRemediationPlan(reports: readonly AuditReport[]): RemediationPlan {
  const findings = reports.flatMap((report) => report.findings);
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    const group = groups.get(finding.ruleId);
    if (group) group.push(finding);
    else groups.set(finding.ruleId, [finding]);
  }

  const ordered = [...groups].map(([id, group]) => ({ rule: RULES.get(id)!, group }));
  ordered.sort(
    (a, b) =>
      SEVERITY_WEIGHTS[b.rule.severity] - SEVERITY_WEIGHTS[a.rule.severity] ||
      EFFORT_ORDER[a.rule.effort] - EFFORT_ORDER[b.rule.effort] ||
      b.group.length - a.group.length ||
      (a.rule.id < b.rule.id ? -1 : 1),
  );

  const currentPenalty = calculatePenalty(findings);
  let remaining = currentPenalty;
  const items = ordered.map(({ rule, group }, index): RemediationItem => {
    const penaltyRemoved = calculatePenalty(group);
    remaining -= penaltyRemoved;
    return {
      priority: index + 1,
      ruleId: rule.id,
      title: rule.title,
      category: rule.category,
      severity: rule.severity,
      effort: rule.effort,
      occurrences: group.length,
      action: rule.remediation,
      locations: group.map((finding) => finding.location),
      penaltyRemoved,
      projectedScore: scoreFromPenalty(remaining),
    };
  });

  return {
    target: [...new Set(reports.map((report) => report.target))].join(', '),
    currentScore: scoreFromPenalty(currentPenalty),
    currentPenalty,
    projectedScore: scoreFromPenalty(remaining),
    items,
    skipped: reports.flatMap((report) => report.skipped),
  };
}
