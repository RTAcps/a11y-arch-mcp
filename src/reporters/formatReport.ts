import type { AuditReport, CodeLocation, RemediationPlan } from '../types/findings.js';

export type ReportFormat = 'markdown' | 'json';

export function formatReport(report: AuditReport, format: ReportFormat): string {
  return format === 'json' ? JSON.stringify(report, null, 2) : reportToMarkdown(report);
}

export function formatPlan(plan: RemediationPlan, format: ReportFormat): string {
  return format === 'json' ? JSON.stringify(plan, null, 2) : planToMarkdown(plan);
}

function reportToMarkdown({ categories, target, summary, findings, skipped }: AuditReport): string {
  const { critical, major, minor } = summary.bySeverity;
  const lines = [
    `# ${categories.join(' + ')} audit: ${target}`,
    '',
    `**Score: ${summary.score}/100** (penalty ${summary.penalty})`,
    '',
    `Files analyzed: ${summary.filesAnalyzed}. Findings: ${summary.totalFindings} (${critical} critical, ${major} major, ${minor} minor).`,
    '',
  ];
  if (summary.filesAnalyzed === 0) {
    lines.push('Nothing was analyzed, so the score is not meaningful.', '');
  } else if (findings.length === 0) {
    lines.push('No findings. Automated checks do not replace manual accessibility testing.', '');
  }
  for (const finding of findings) {
    const reference = finding.wcagCriteria
      ? `WCAG ${finding.wcagCriteria.join(', ')}, ${finding.wcagPrinciple}`
      : finding.archDimension;
    lines.push(
      `## [${finding.severity}] ${finding.ruleId}: ${finding.title}`,
      '',
      `- Location: ${formatLocation(finding.location)}`,
      `- Reference: ${reference}. Confidence: ${finding.confidence}`,
      `- Problem: ${finding.message}`,
      `- Fix: ${finding.remediation}`,
      '',
      codeBlock(finding.location.snippet),
      '',
    );
  }
  return finish(lines, skipped);
}

function planToMarkdown(plan: RemediationPlan): string {
  const lines = [
    `# Remediation plan: ${plan.target}`,
    '',
    `**Score: ${plan.currentScore}/100 now, ${plan.projectedScore}/100 after all items** (current penalty ${plan.currentPenalty})`,
    '',
  ];
  if (plan.items.length === 0) lines.push('No findings, nothing to remediate.', '');
  for (const item of plan.items) {
    lines.push(
      `## ${item.priority}. ${item.title} (${item.ruleId})`,
      '',
      `- Severity: ${item.severity}. Effort: ${item.effort}. Occurrences: ${item.occurrences}`,
      `- Action: ${item.action}`,
      `- Score after this step: ${item.projectedScore}/100`,
      `- Locations: ${item.locations.map(formatLocation).join(', ')}`,
      '',
    );
  }
  return finish(lines, plan.skipped);
}

function finish(lines: string[], skipped: AuditReport['skipped']): string {
  if (skipped.length > 0) {
    lines.push('## Not analyzed', '');
    lines.push(...skipped.map(({ file, reason }) => `- \`${file}\`: ${reason}`), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function formatLocation({ file, line, column }: CodeLocation): string {
  return `\`${file}:${line}:${column}\``;
}

/** Uses a fence longer than any backtick run in the audited code, so it cannot break out. */
function codeBlock(code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((match) => match[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}\n${code}\n${fence}`;
}
