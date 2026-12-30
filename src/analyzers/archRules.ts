import ts from 'typescript';
import type { ArchDimension, Finding, RuleDefinition } from '../types/findings.js';
import {
  type AngularClass,
  createFinding,
  findAngularClasses,
  findCalls,
  findInterpolations,
  getProperty,
  isTestFile,
  type ParsedTemplate,
  type SourceMapper,
  walk,
} from './astParser.js';

export const MAX_COMPONENT_LINES = 300;

function archRule(
  rule: Omit<RuleDefinition, 'category' | 'wcagCriteria' | 'wcagPrinciple'> & {
    archDimension: ArchDimension;
  },
): RuleDefinition {
  return { ...rule, category: 'ARCH-RELIABILITY' };
}

export const ARCH_RULES = {
  rxjsUnsub: archRule({
    id: 'ARCH-RXJS-UNSUB',
    title: 'Subscription without cleanup',
    severity: 'critical',
    confidence: 'medium',
    archDimension: 'Memory Safety',
    effort: 'low',
    description:
      '`.subscribe()` in a component or directive needs `takeUntilDestroyed`, `takeUntil`, `take(1)`, `first`, or a tracked `Subscription` that is unsubscribed.',
    remediation:
      'Add `takeUntilDestroyed()` as the last operator in `pipe()`, or use the `async` pipe or `toSignal()`.',
  }),
  changeDetection: archRule({
    id: 'ARCH-CHANGE-DETECT',
    title: 'Component does not use OnPush change detection',
    severity: 'major',
    confidence: 'high',
    archDimension: 'Change Detection & Performance',
    effort: 'medium',
    description: '`@Component` should set `ChangeDetectionStrategy.OnPush`.',
    remediation:
      'Set `changeDetection: ChangeDetectionStrategy.OnPush` and make sure state changes through inputs, signals or the `async` pipe.',
  }),
  noAny: archRule({
    id: 'ARCH-NO-ANY',
    title: 'Explicit any',
    severity: 'major',
    confidence: 'high',
    archDimension: 'Type Safety',
    effort: 'medium',
    description: 'Explicit `any` disables type checking for every value it reaches.',
    remediation: 'Declare an interface, or use `unknown` and narrow it.',
  }),
  emptyCatch: archRule({
    id: 'ARCH-EMPTY-CATCH',
    title: 'Empty catch block',
    severity: 'major',
    confidence: 'high',
    archDimension: 'Error Handling',
    effort: 'low',
    description: 'An empty `catch` hides failures from users and from monitoring.',
    remediation:
      'Handle, report or rethrow the error. If ignoring it is intended, explain why in a comment inside the block.',
  }),
  templateFunction: archRule({
    id: 'ARCH-TEMPLATE-FN',
    title: 'Function call in template interpolation',
    severity: 'minor',
    confidence: 'medium',
    archDimension: 'Change Detection & Performance',
    effort: 'low',
    description:
      'A function in `{{ }}` runs on every change detection pass. Zero-argument calls are treated as signal reads unless the component declares a method with that name.',
    remediation: 'Use a `computed()` signal, a pure pipe, or a precomputed property.',
  }),
  longComponent: archRule({
    id: 'ARCH-LONG-COMPONENT',
    title: 'Component class too long',
    severity: 'minor',
    confidence: 'high',
    archDimension: 'Maintainability & Coupling',
    effort: 'high',
    description: `Component classes should not exceed ${MAX_COMPONENT_LINES} lines, excluding the decorator.`,
    remediation: 'Move state and data access to services, and split the view into child components.',
  }),
} satisfies Record<string, RuleDefinition>;

export interface ArchRuleOptions {
  /** Angular 22 made OnPush the default, so a missing `changeDetection` is correct from there on. */
  onPushByDefault?: boolean;
}

/**
 * Runs all TypeScript rules on one file. In test files only ARCH-EMPTY-CATCH applies: `any`,
 * host components and short-lived subscriptions are normal there, swallowed errors are not.
 */
export function runArchRules(
  source: ts.SourceFile,
  mapper: SourceMapper,
  options: ArchRuleOptions = {},
): Finding[] {
  const findings: Finding[] = [];
  const isTest = isTestFile(source.fileName);
  const report = (rule: RuleDefinition, node: ts.Node, message: string): void => {
    findings.push(createFinding(rule, message, mapper.locate(node.getStart(source))));
  };

  walk(source, (node) => {
    if (ts.isCatchClause(node) && node.block.statements.length === 0) {
      // Same convention as ESLint `no-empty`: a comment documents intent.
      const body = node.block.getText(source).slice(1, -1);
      if (body.trim() === '') report(ARCH_RULES.emptyCatch, node, 'The caught error is discarded.');
    }
    if (!isTest && node.kind === ts.SyntaxKind.AnyKeyword) {
      report(ARCH_RULES.noAny, node, 'Explicit `any` disables type checking here.');
    }
  });
  if (isTest) return findings;

  for (const angularClass of findAngularClasses(source)) {
    checkSubscriptions(angularClass.node, report);
    if (angularClass.kind === 'Component') {
      checkChangeDetection(angularClass, options, report);
      checkLength(angularClass, source, report);
    }
  }
  return findings;
}

type Report = (rule: RuleDefinition, node: ts.Node, message: string) => void;

export function runTemplateFunctionRule(
  template: ParsedTemplate,
  methodNames: ReadonlySet<string> = new Set(),
): Finding[] {
  const findings: Finding[] = [];
  for (const { offset, expression } of findInterpolations(template.text)) {
    const names = findCalls(expression)
      // `$any()` is a compile-time cast with no runtime cost.
      .filter(({ name }) => name !== '$any')
      .filter(({ name, argumentCount }) => argumentCount > 0 || methodNames.has(name))
      .map(({ name }) => `\`${name}()\``);
    if (names.length === 0) continue;
    findings.push(
      createFinding(
        ARCH_RULES.templateFunction,
        `Interpolation calls ${[...new Set(names)].join(', ')} on every change detection pass.`,
        template.locate(offset),
      ),
    );
  }
  return findings;
}

export function getMethodNames(node: ts.ClassDeclaration): Set<string> {
  return new Set(node.members.filter(ts.isMethodDeclaration).map((m) => m.name.getText()));
}

function checkChangeDetection(
  { node, metadata }: AngularClass,
  options: ArchRuleOptions,
  report: Report,
): void {
  // Metadata built elsewhere (variable, spread) cannot be judged from this file.
  if (!metadata || metadata.properties.some(ts.isSpreadAssignment)) return;
  const target = node.name ?? node;
  const value = getProperty(metadata, 'changeDetection');
  if (!value) {
    if (!options.onPushByDefault) {
      report(ARCH_RULES.changeDetection, target, '`changeDetection` is not set to `OnPush`.');
    }
  } else if (/\.(Default|Eager)$/.test(value.getText())) {
    report(
      ARCH_RULES.changeDetection,
      target,
      `\`changeDetection\` is explicitly \`${value.getText()}\`.`,
    );
  }
}

function checkLength({ node }: AngularClass, source: ts.SourceFile, report: Report): void {
  // Start after the decorators, so an inline template or styles do not count.
  const start = node.modifiers?.find((m) => !ts.isDecorator(m)) ?? node.name ?? node;
  const lineOf = (position: number): number => source.getLineAndCharacterOfPosition(position).line;
  const lines = lineOf(node.end) - lineOf(start.getStart(source)) + 1;
  if (lines > MAX_COMPONENT_LINES) {
    report(
      ARCH_RULES.longComponent,
      node.name ?? node,
      `Component class has ${lines} lines (limit: ${MAX_COMPONENT_LINES}).`,
    );
  }
}

// ---------------------------------------------------------------------------
// ARCH-RXJS-UNSUB
// ---------------------------------------------------------------------------

function checkSubscriptions(classNode: ts.ClassDeclaration, report: Report): void {
  const cleaned = collectCleanedHolders(classNode);
  walk(classNode, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'subscribe' &&
      !hasTerminatingOperator(node.expression.expression, classNode) &&
      !isTracked(node, cleaned)
    ) {
      report(
        ARCH_RULES.rxjsUnsub,
        node.expression.name,
        '`.subscribe()` has no completion operator and its subscription is never cleaned up.',
      );
    }
  });
}

/** Checks each `.pipe()` in the receiver chain, following a variable or property one step. */
function hasTerminatingOperator(
  receiver: ts.Expression,
  classNode: ts.ClassDeclaration,
  followReference = true,
): boolean {
  let current = unwrap(receiver);
  while (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
    // Only direct pipe arguments: operators nested in e.g. switchMap end the inner stream only.
    if (current.expression.name.text === 'pipe' && current.arguments.some(isTerminatingOperator)) {
      return true;
    }
    current = unwrap(current.expression.expression);
  }
  if (!followReference) return false;
  const initializer = findInitializer(current, classNode);
  return !!initializer && hasTerminatingOperator(initializer, classNode, false);
}

function isTerminatingOperator(node: ts.Expression): boolean {
  if (!ts.isCallExpression(node)) return false;
  const name = node.expression.getText();
  if (name === 'take') return node.arguments[0]?.getText() === '1';
  return name === 'takeUntilDestroyed' || name === 'takeUntil' || name === 'first';
}

function findInitializer(
  reference: ts.Expression,
  classNode: ts.ClassDeclaration,
): ts.Expression | undefined {
  if (
    ts.isPropertyAccessExpression(reference) &&
    reference.expression.kind === ts.SyntaxKind.ThisKeyword
  ) {
    return classNode.members
      .filter(ts.isPropertyDeclaration)
      .find((member) => member.name.getText() === reference.name.text)?.initializer;
  }
  if (!ts.isIdentifier(reference)) return undefined;
  for (let scope: ts.Node = reference.parent; scope !== classNode.parent; scope = scope.parent) {
    if (!ts.isBlock(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const match = statement.declarationList.declarations.find(
        (declaration) => declaration.name.getText() === reference.text,
      );
      if (match) return match.initializer;
    }
  }
  return undefined;
}

/** Text of an expression without `?.`, `!`, casts or parentheses, so spellings compare equal. */
function holderKey(node: ts.Expression): string {
  const inner = unwrap(node);
  return ts.isPropertyAccessExpression(inner)
    ? `${holderKey(inner.expression)}.${inner.name.text}`
    : inner.getText();
}

function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAsExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

/** Holders the class unsubscribes: `x.unsubscribe()`, `x.forEach(...)` or `for (... of x)`. */
function collectCleanedHolders(classNode: ts.ClassDeclaration): Set<string> {
  const holders = new Set<string>();
  walk(classNode, (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { name, expression } = node.expression;
      const cleansItems =
        name.text === 'forEach' && node.arguments[0]?.getText().includes('unsubscribe');
      if (name.text === 'unsubscribe' || cleansItems) holders.add(holderKey(expression));
    } else if (ts.isForOfStatement(node) && node.statement.getText().includes('.unsubscribe')) {
      holders.add(holderKey(node.expression));
    }
  });
  // `this.subs.add(sub)` transfers a local subscription to a holder that is cleaned.
  walk(classNode, (node) => {
    const holder = getCollectionHolder(node);
    if (!holder || !holders.has(holder)) return;
    for (const argument of (node as ts.CallExpression).arguments) {
      if (ts.isIdentifier(argument)) holders.add(argument.text);
    }
  });
  return holders;
}

/** For `x.add(...)` and `x.push(...)`, returns the key of `x`. */
function getCollectionHolder(node: ts.Node): string | undefined {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
  const { name, expression } = node.expression;
  return name.text === 'add' || name.text === 'push' ? holderKey(expression) : undefined;
}

function isTracked(call: ts.CallExpression, cleaned: ReadonlySet<string>): boolean {
  let node: ts.Node = call;
  while (
    ts.isParenthesizedExpression(node.parent) ||
    ts.isNonNullExpression(node.parent) ||
    ts.isAsExpression(node.parent) ||
    ts.isArrayLiteralExpression(node.parent)
  ) {
    node = node.parent;
  }
  const { parent } = node;
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    // SubSink: `this.subs.sink = x.subscribe()`.
    return cleaned.has(holderKey(parent.left).replace(/\.sink$/, ''));
  }
  if (ts.isVariableDeclaration(parent)) return cleaned.has(parent.name.getText());
  if (ts.isPropertyDeclaration(parent)) return cleaned.has(`this.${parent.name.getText()}`);
  const holder = getCollectionHolder(parent);
  return holder !== undefined && cleaned.has(holder);
}
