export type StandardCategory = 'WCAG-2.2-AA' | 'ARCH-RELIABILITY';
export type Severity = 'critical' | 'major' | 'minor';
export type ConfidenceLevel = 'high' | 'medium';
export type WcagPrinciple = 'Perceivable' | 'Operable' | 'Understandable' | 'Robust';
export type ArchDimension =
  | 'Memory Safety'
  | 'Change Detection & Performance'
  | 'Type Safety'
  | 'Maintainability & Coupling'
  | 'Error Handling';

/** Static metadata for one rule. Every finding is derived from exactly one definition. */
export interface RuleDefinition {
  id: string;
  title: string;
  category: StandardCategory;
  severity: Severity;
  /** Default confidence; a finding may lower it when part of the input is not statically known. */
  confidence: ConfidenceLevel;
  description: string;
  remediation: string;
  effort: 'low' | 'medium' | 'high';
  /** WCAG success criteria, e.g. `['1.1.1']`. Only set for WCAG rules. */
  wcagCriteria?: string[];
  wcagPrinciple?: WcagPrinciple;
  /** Only set for architecture rules. */
  archDimension?: ArchDimension;
}

export interface CodeLocation {
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  snippet: string;
}

export interface Finding {
  ruleId: string;
  title: string;
  category: StandardCategory;
  severity: Severity;
  confidence: ConfidenceLevel;
  message: string;
  remediation: string;
  location: CodeLocation;
  wcagCriteria?: string[];
  wcagPrinciple?: WcagPrinciple;
  archDimension?: ArchDimension;
}

export interface AuditSummary {
  /** 0..100, see `calculateComplianceScore`. */
  score: number;
  /** Sum of severity weights before clamping; stays informative once the score reaches 0. */
  penalty: number;
  totalFindings: number;
  bySeverity: Record<Severity, number>;
  filesAnalyzed: number;
}

export interface AuditReport {
  /** Analyzer(s) that produced the report. */
  categories: StandardCategory[];
  target: string;
  summary: AuditSummary;
  findings: Finding[];
  /** Inputs that could not be analyzed. Never silently dropped. */
  skipped: { file: string; reason: string }[];
}

export interface RemediationItem {
  /** 1-based; 1 is the first thing to fix. */
  priority: number;
  ruleId: string;
  title: string;
  category: StandardCategory;
  severity: Severity;
  effort: RuleDefinition['effort'];
  occurrences: number;
  action: string;
  locations: CodeLocation[];
  /** Severity weight multiplied by occurrences. */
  penaltyRemoved: number;
  /** Score once this item and every item before it are resolved. */
  projectedScore: number;
}

export interface RemediationPlan {
  target: string;
  currentScore: number;
  currentPenalty: number;
  projectedScore: number;
  items: RemediationItem[];
  skipped: AuditReport['skipped'];
}
