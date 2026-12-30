import {
  findAngularClasses,
  isTestFile,
  parseTemplate,
  parseTypeScript,
  SourceMapper,
} from '../analyzers/astParser.js';
import { runWcagRules } from '../analyzers/wcagRules.js';
import { summarize } from '../scoring.js';
import type { AuditReport, Finding } from '../types/findings.js';
import { errorMessage, type Workspace } from '../workspace.js';

export interface AuditA11yInput {
  /** File or directory relative to the workspace root. */
  path?: string | undefined;
  /** Template source, or component source when `fileName` ends in `.ts`. */
  content?: string | undefined;
  fileName?: string | undefined;
}

/** Audits `.html` templates and inline templates in `.ts` components. */
export function auditA11y(input: AuditA11yInput, workspace: Workspace): AuditReport {
  const findings: Finding[] = [];
  const skipped: AuditReport['skipped'] = [];
  let filesAnalyzed = 0;
  let target: string;

  if (input.content !== undefined && input.path === undefined) {
    target = input.fileName ?? 'inline.html';
    const result = analyze(target, input.content);
    if (result) {
      filesAnalyzed = 1;
      findings.push(...result);
    } else skipped.push({ file: target, reason: 'No inline template found' });
  } else if (input.path !== undefined && input.content === undefined) {
    const files = workspace.list(input.path, ['.html', '.ts']);
    target = workspace.display(workspace.resolve(input.path));
    for (const file of files) {
      const name = workspace.display(file);
      try {
        const result = analyze(name, workspace.read(file));
        if (result) {
          filesAnalyzed++;
          findings.push(...result);
        } else if (files.length === 1) {
          skipped.push({ file: name, reason: 'No inline template found' });
        }
      } catch (error) {
        skipped.push({ file: name, reason: errorMessage(error) });
      }
    }
  } else {
    throw new Error('Provide exactly one of `path` or `content`.');
  }

  return {
    categories: ['WCAG-2.2-AA'],
    target,
    summary: summarize(findings, filesAnalyzed),
    findings,
    skipped,
  };
}

/** Returns undefined when a TypeScript file has no template to audit. */
function analyze(file: string, content: string): Finding[] | undefined {
  const mapper = new SourceMapper(file, content);
  if (!file.endsWith('.ts')) return runWcagRules(parseTemplate(content, mapper));
  if (isTestFile(file)) return undefined;
  const templates = findAngularClasses(parseTypeScript(file, content)).flatMap(
    (angularClass) => angularClass.inlineTemplate ?? [],
  );
  if (templates.length === 0) return undefined;
  return templates.flatMap(({ text, offset }) => runWcagRules(parseTemplate(text, mapper, offset)));
}
