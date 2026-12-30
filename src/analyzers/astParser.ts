import { type AnyNode, type Document, type Element, isTag } from 'domhandler';
import { parseDocument } from 'htmlparser2';
import ts from 'typescript';
import type { CodeLocation, ConfidenceLevel, Finding, RuleDefinition } from '../types/findings.js';

// ---------------------------------------------------------------------------
// Source positions and findings
// ---------------------------------------------------------------------------

/** Maps absolute offsets in a file to 1-based line/column locations. */
export class SourceMapper {
  private readonly lineStarts: number[] = [0];

  constructor(
    readonly file: string,
    readonly text: string,
  ) {
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') this.lineStarts.push(i + 1);
  }

  /** The snippet covers the full line, and continues up to `end` for multi-line constructs. */
  locate(offset: number, end = offset): CodeLocation {
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (this.lineStarts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    const start = this.lineStarts[low]!;
    const lineEnd = this.lineStarts[low + 1] ?? this.text.length;
    const code = this.text.slice(start, Math.max(lineEnd, end)).replace(/\s+/g, ' ').trim();
    return {
      file: this.file,
      line: low + 1,
      column: offset - start + 1,
      snippet: code.length > 160 ? `${code.slice(0, 157)}...` : code,
    };
  }
}

export function createFinding(
  rule: RuleDefinition,
  message: string,
  location: CodeLocation,
  confidence: ConfidenceLevel = rule.confidence,
): Finding {
  return {
    ruleId: rule.id,
    title: rule.title,
    category: rule.category,
    severity: rule.severity,
    confidence,
    message,
    remediation: rule.remediation,
    location,
    ...(rule.wcagCriteria && { wcagCriteria: rule.wcagCriteria }),
    ...(rule.wcagPrinciple && { wcagPrinciple: rule.wcagPrinciple }),
    ...(rule.archDimension && { archDimension: rule.archDimension }),
  };
}

// ---------------------------------------------------------------------------
// HTML / Angular templates
// ---------------------------------------------------------------------------

export interface ParsedTemplate {
  document: Document;
  /** All elements in document order. */
  elements: Element[];
  /** Raw template text. */
  text: string;
  /** Location of an offset relative to the template start. */
  locate(offset: number): CodeLocation;
  /** Location of the opening tag of an element. */
  locateElement(el: Element): CodeLocation;
}

/** `baseOffset` is where the template starts in the file (non-zero for inline templates). */
export function parseTemplate(text: string, mapper: SourceMapper, baseOffset = 0): ParsedTemplate {
  const document = parseDocument(maskControlFlow(text), {
    lowerCaseAttributeNames: false,
    recognizeSelfClosing: true,
    withStartIndices: true,
  });
  const elements: Element[] = [];
  // Explicit stack: deeply nested input must not overflow the call stack.
  const stack: AnyNode[] = [...document.children].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (isTag(node)) elements.push(node);
    if ('children' in node) {
      for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
    }
  }
  return {
    document,
    elements,
    text,
    locate: (offset) => mapper.locate(baseOffset + offset),
    locateElement: (el) => {
      const start = el.startIndex ?? 0;
      return mapper.locate(baseOffset + start, baseOffset + skipTag(text, start));
    },
  };
}

const BLOCK =
  /@(?:else\s+if|if|else|for|switch|case|default|empty|defer|placeholder|loading|error)\b\s*/y;
const LET = /@let\s+[\w$]+\s*=/y;

/**
 * Blanks Angular control-flow syntax (`@if (...) {`, `}`, `@let ...;`) with spaces, preserving
 * offsets. Without this, block syntax would be parsed as text and count as an accessible name,
 * and `<` inside a condition or interpolation could be mistaken for a tag.
 */
export function maskControlFlow(source: string): string {
  const out = source.split('');
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
  };
  const braces: ('block' | 'other')[] = [];
  let i = 0;
  while (i < source.length) {
    const char = source[i]!;
    if (char === '<') {
      if (source.startsWith('<!--', i)) {
        i = endOf(source, '-->', i + 4);
        continue;
      }
      if (/[a-zA-Z/]/.test(source[i + 1] ?? '')) {
        const raw = /^<(script|style)\b/i.exec(source.slice(i, i + 8));
        i = skipTag(source, i);
        if (raw) {
          const close = raw[1]!.toLowerCase() === 'script' ? /<\/script/gi : /<\/style/gi;
          close.lastIndex = i;
          i = close.exec(source)?.index ?? source.length;
        }
        continue;
      }
    } else if (source.startsWith('{{', i)) {
      const end = endOf(source, '}}', i + 2);
      for (let k = i; k < end; k++) if (out[k] === '<') out[k] = ' ';
      i = end;
      continue;
    } else if (char === '@') {
      LET.lastIndex = i;
      if (LET.test(source)) {
        const end = endOf(source, ';', i);
        blank(i, end);
        i = end;
        continue;
      }
      BLOCK.lastIndex = i;
      const match = BLOCK.exec(source);
      if (match) {
        let end = i + match[0].length;
        const hasParams = source[end] === '(';
        if (hasParams) {
          end = skipBalanced(source, end);
          while (/\s/.test(source[end] ?? '')) end++;
        }
        const opens = source[end] === '{';
        if (opens) {
          braces.push('block');
          end++;
        }
        if (opens || hasParams) {
          blank(i, end);
          i = end;
          continue;
        }
      }
    } else if (char === '{') {
      braces.push('other');
    } else if (char === '}' && braces.pop() === 'block') {
      blank(i, i + 1);
    }
    i++;
  }
  return out.join('');
}

function endOf(source: string, token: string, from: number): number {
  const index = source.indexOf(token, from);
  return index < 0 ? source.length : index + token.length;
}

function skipTag(source: string, from: number): number {
  let quote = '';
  for (let i = from; i < source.length; i++) {
    const c = source[i]!;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i + 1;
  }
  return source.length;
}

function skipBalanced(source: string, from: number): number {
  let depth = 0;
  let quote = '';
  for (let i = from; i < source.length; i++) {
    const c = source[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i + 1;
  }
  return source.length;
}

export interface AttributeValue {
  value: string;
  /** True for `[x]`, `[attr.x]`, `bind-x`, and static attributes containing `{{ }}`. */
  bound: boolean;
}

/** Reads an attribute in any Angular binding form. Names are matched case-insensitively. */
export function getAttribute(el: Element, name: string): AttributeValue | undefined {
  const wanted = name.toLowerCase();
  for (const [rawKey, value] of Object.entries(el.attribs)) {
    const key = rawKey.toLowerCase();
    if (key === wanted || key === `attr.${wanted}`) return { value, bound: value.includes('{{') };
    if (key === `[${wanted}]` || key === `[attr.${wanted}]` || key === `bind-${wanted}`) {
      return { value, bound: true };
    }
  }
  return undefined;
}

/** True when the attribute is bound to an expression or has a non-blank static value. */
export function hasValue(el: Element, name: string): boolean {
  const attr = getAttribute(el, name);
  return attr !== undefined && attr.value.trim() !== '';
}

/** Matches `(event)`, `(event.modifier)` and `on-event`. */
export function getEvent(el: Element, event: string): string | undefined {
  for (const [rawKey, value] of Object.entries(el.attribs)) {
    const key = rawKey.toLowerCase();
    if (key === `(${event})` || key.startsWith(`(${event}.`) || key === `on-${event}`) return value;
  }
  return undefined;
}

export function* ancestors(el: Element): Generator<Element> {
  for (let node = el.parent; node; node = node.parent) if (isTag(node)) yield node;
}

export interface Interpolation {
  /** Offset of `{{` relative to the template start. */
  offset: number;
  expression: string;
}

export function findInterpolations(text: string): Interpolation[] {
  const result: Interpolation[] = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('{{', i);
    if (start < 0) break;
    const comment = text.slice(i, start).indexOf('<!--');
    if (comment >= 0) {
      i = endOf(text, '-->', i + comment + 4);
      continue;
    }
    const end = text.indexOf('}}', start + 2);
    if (end < 0) break;
    result.push({ offset: start, expression: text.slice(start + 2, end) });
    i = end + 2;
  }
  return result;
}

/** All calls in an Angular expression. Pipe syntax is tolerated through parser recovery. */
export function findCalls(expression: string): { name: string; argumentCount: number }[] {
  const source = parseTypeScript('expression.ts', `(${expression})`);
  const calls: { name: string; argumentCount: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      calls.push({ name: node.expression.getText(source), argumentCount: node.arguments.length });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

// ---------------------------------------------------------------------------
// TypeScript
// ---------------------------------------------------------------------------

export function parseTypeScript(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
}

export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

export interface AngularClass {
  node: ts.ClassDeclaration;
  kind: 'Component' | 'Directive';
  /** Undefined when the decorator argument is not an object literal. */
  metadata: ts.ObjectLiteralExpression | undefined;
  /** Inline `template`, with the offset of its first character in the file. */
  inlineTemplate: { text: string; offset: number } | undefined;
  templateUrl: string | undefined;
}

export function findAngularClasses(source: ts.SourceFile): AngularClass[] {
  const result: AngularClass[] = [];
  walk(source, (node) => {
    if (!ts.isClassDeclaration(node)) return;
    for (const { expression } of ts.getDecorators(node) ?? []) {
      if (!ts.isCallExpression(expression) || !ts.isIdentifier(expression.expression)) continue;
      const kind = expression.expression.text;
      if (kind !== 'Component' && kind !== 'Directive') continue;
      const argument = expression.arguments[0];
      const metadata = argument && ts.isObjectLiteralExpression(argument) ? argument : undefined;
      const template = metadata && getProperty(metadata, 'template');
      const url = metadata && getProperty(metadata, 'templateUrl');
      result.push({
        node,
        kind,
        metadata,
        inlineTemplate:
          template && (ts.isStringLiteralLike(template) || ts.isTemplateExpression(template))
            ? { text: template.getText(source).slice(1, -1), offset: template.getStart(source) + 1 }
            : undefined,
        templateUrl: url && ts.isStringLiteralLike(url) ? url.text : undefined,
      });
    }
  });
  return result;
}

export function getProperty(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.Expression | undefined {
  for (const property of object.properties) {
    if (ts.isPropertyAssignment(property) && property.name.getText() === name) {
      return property.initializer;
    }
  }
  return undefined;
}

export function isTestFile(file: string): boolean {
  return /\.(spec|test)\.tsx?$/i.test(file);
}
