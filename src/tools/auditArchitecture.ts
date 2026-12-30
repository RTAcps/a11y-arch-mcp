import path from 'node:path';
import {
  type ArchRuleOptions,
  getMethodNames,
  runArchRules,
  runTemplateFunctionRule,
} from '../analyzers/archRules.js';
import {
  type AngularClass,
  findAngularClasses,
  isTestFile,
  parseTemplate,
  parseTypeScript,
  SourceMapper,
} from '../analyzers/astParser.js';
import { summarize } from '../scoring.js';
import type { AuditReport, Finding } from '../types/findings.js';
import { errorMessage, type Workspace } from '../workspace.js';

export interface AuditArchitectureInput {
  /** `.ts` file or directory relative to the workspace root. */
  path?: string | undefined;
  /** TypeScript source. */
  content?: string | undefined;
  /** External template that belongs to `content`. */
  templateContent?: string | undefined;
  fileName?: string | undefined;
}

type TemplateLoader = (angularClass: AngularClass) => { file: string; text: string } | undefined;

/** Audits TypeScript files, plus the template of every component found in them. */
export function auditArchitecture(input: AuditArchitectureInput, workspace: Workspace): AuditReport {
  const findings: Finding[] = [];
  const skipped: AuditReport['skipped'] = [];
  let filesAnalyzed = 0;
  let target: string;

  if (input.content !== undefined && input.path === undefined) {
    target = input.fileName ?? 'inline.component.ts';
    const { templateContent } = input;
    findings.push(
      ...analyze(target, input.content, {}, (angularClass) =>
        templateContent === undefined
          ? undefined
          : { file: angularClass.templateUrl ?? 'inline.html', text: templateContent },
      ),
    );
    filesAnalyzed = 1;
  } else if (input.path !== undefined && input.content === undefined) {
    const files = workspace.list(input.path, ['.ts']);
    target = workspace.display(workspace.resolve(input.path));
    for (const file of files) {
      const name = workspace.display(file);
      try {
        const options = { onPushByDefault: (workspace.angularMajor(file) ?? 0) >= 22 };
        const result = analyze(name, workspace.read(file), options, ({ templateUrl }) => {
          if (!templateUrl) return undefined;
          try {
            const resolved = workspace.resolve(path.resolve(path.dirname(file), templateUrl));
            return { file: workspace.display(resolved), text: workspace.read(resolved) };
          } catch (error) {
            skipped.push({ file: `${name} -> ${templateUrl}`, reason: errorMessage(error) });
            return undefined;
          }
        });
        findings.push(...result);
        filesAnalyzed++;
      } catch (error) {
        skipped.push({ file: name, reason: errorMessage(error) });
      }
    }
  } else {
    throw new Error('Provide exactly one of `path` or `content`.');
  }

  return {
    categories: ['ARCH-RELIABILITY'],
    target,
    summary: summarize(findings, filesAnalyzed),
    findings,
    skipped,
  };
}

function analyze(
  file: string,
  content: string,
  options: ArchRuleOptions,
  loadTemplate: TemplateLoader,
): Finding[] {
  const source = parseTypeScript(file, content);
  const mapper = new SourceMapper(file, content);
  const findings = runArchRules(source, mapper, options);
  if (isTestFile(file)) return findings;

  for (const angularClass of findAngularClasses(source)) {
    if (angularClass.kind !== 'Component') continue;
    const methods = getMethodNames(angularClass.node);
    if (angularClass.inlineTemplate) {
      const { text, offset } = angularClass.inlineTemplate;
      findings.push(...runTemplateFunctionRule(parseTemplate(text, mapper, offset), methods));
      continue;
    }
    const external = loadTemplate(angularClass);
    if (!external) continue;
    const template = parseTemplate(external.text, new SourceMapper(external.file, external.text));
    findings.push(...runTemplateFunctionRule(template, methods));
  }
  return findings;
}
