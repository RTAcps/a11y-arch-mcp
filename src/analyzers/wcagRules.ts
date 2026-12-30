import { type AnyNode, type Element, isTag, isText } from 'domhandler';
import type { Finding, RuleDefinition, WcagPrinciple } from '../types/findings.js';
import {
  ancestors,
  createFinding,
  getAttribute,
  getEvent,
  hasValue,
  type ParsedTemplate,
} from './astParser.js';

function wcagRule(
  rule: Omit<RuleDefinition, 'category' | 'archDimension'> & {
    wcagCriteria: string[];
    wcagPrinciple: WcagPrinciple;
  },
): RuleDefinition {
  return { ...rule, category: 'WCAG-2.2-AA' };
}

export const WCAG_RULES = {
  imgAlt: wcagRule({
    id: 'WCAG-IMG-ALT',
    title: 'Image without text alternative',
    severity: 'critical',
    confidence: 'high',
    wcagCriteria: ['1.1.1'],
    wcagPrinciple: 'Perceivable',
    effort: 'low',
    description:
      '`<img>` must have `alt`, `[alt]` or `[attr.alt]` unless it is marked decorative with `aria-hidden="true"` or `role="presentation"`.',
    remediation:
      'Add an `alt` that conveys the purpose of the image, or `alt=""` if it is purely decorative.',
  }),
  buttonName: wcagRule({
    id: 'WCAG-BTN-NAME',
    title: 'Button without accessible name',
    severity: 'critical',
    confidence: 'high',
    wcagCriteria: ['4.1.2'],
    wcagPrinciple: 'Robust',
    effort: 'low',
    description: '`<button>` must expose a name through text, `aria-label` or `aria-labelledby`.',
    remediation: 'Add visible text, or an `aria-label` that describes the action on icon-only buttons.',
  }),
  clickKey: wcagRule({
    id: 'WCAG-CLICK-KEY',
    title: 'Click handler not operable by keyboard',
    severity: 'critical',
    confidence: 'high',
    wcagCriteria: ['2.1.1'],
    wcagPrinciple: 'Operable',
    effort: 'medium',
    description:
      '`div`, `span` or `li` with `(click)` must also have a `role`, a `tabindex` and a keyboard handler.',
    remediation:
      'Use a native `<button>` or `<a href>`. If that is not possible, add `role`, `tabindex="0"` and Enter/Space key handlers.',
  }),
  formLabel: wcagRule({
    id: 'WCAG-FORM-LABEL',
    title: 'Form control without label',
    severity: 'critical',
    confidence: 'high',
    wcagCriteria: ['1.3.1', '3.3.2'],
    wcagPrinciple: 'Perceivable',
    effort: 'low',
    description:
      '`input`, `select` and `textarea` must have an associated `<label>`, `aria-label` or `aria-labelledby`.',
    remediation:
      'Associate a `<label for="...">` with the control `id`, or wrap the control in a `<label>`. A placeholder is not a label.',
  }),
  linkName: wcagRule({
    id: 'WCAG-LINK-NAME',
    title: 'Link with empty or generic text',
    severity: 'major',
    confidence: 'high',
    wcagCriteria: ['2.4.4'],
    wcagPrinciple: 'Operable',
    effort: 'low',
    description: '`<a>` text must describe the link purpose.',
    remediation: 'Replace the text with the destination or action, e.g. "Read the 2025 annual report".',
  }),
  tabindexPositive: wcagRule({
    id: 'WCAG-TABINDEX-POS',
    title: 'Positive tabindex',
    severity: 'major',
    confidence: 'high',
    wcagCriteria: ['2.4.3'],
    wcagPrinciple: 'Operable',
    effort: 'low',
    description: 'A `tabindex` above 0 overrides the natural focus order.',
    remediation: 'Use `tabindex="0"` or remove it, and order the DOM to match the visual order.',
  }),
  headingSkip: wcagRule({
    id: 'WCAG-HEADING-SKIP',
    title: 'Skipped heading level',
    severity: 'minor',
    confidence: 'medium',
    wcagCriteria: ['1.3.1'],
    wcagPrinciple: 'Perceivable',
    effort: 'low',
    description: 'Heading levels in a template should increase by one at a time.',
    remediation: 'Use the next heading level and adjust its appearance with CSS.',
  }),
  targetSize: wcagRule({
    id: 'WCAG-TARGET-SIZE',
    title: 'Pointer target may be smaller than 24 by 24 CSS pixels',
    severity: 'minor',
    confidence: 'medium',
    wcagCriteria: ['2.5.8'],
    wcagPrinciple: 'Operable',
    effort: 'low',
    description:
      'Heuristic: an interactive element has an explicit inline or utility-class size under 24px and no padding, margin or minimum size.',
    remediation: 'Make the target at least 24x24 CSS pixels, or add enough spacing around it.',
  }),
} satisfies Record<string, RuleDefinition>;

export function runWcagRules(template: ParsedTemplate): Finding[] {
  const findings: Finding[] = [];
  const labels = collectLabels(template.elements);
  let previousHeading = 0;
  // Elements arrive parent first, so hidden state is inherited without walking all ancestors.
  const hidden = new Set<unknown>();

  const report = (
    rule: RuleDefinition,
    el: Element,
    message: string,
    confidence = rule.confidence,
  ): void => {
    findings.push(createFinding(rule, message, template.locateElement(el), confidence));
  };

  for (const el of template.elements) {
    checkPositiveTabindex(el, report);
    checkTargetSize(el, report);
    checkClickKeyboard(el, report);

    // The remaining rules concern what assistive technology perceives.
    if (isAriaHidden(el) || hidden.has(el.parent)) {
      hidden.add(el);
      continue;
    }

    if (el.name === 'img' && !getAttribute(el, 'alt') && !isPresentational(el)) {
      report(WCAG_RULES.imgAlt, el, '`<img>` has no `alt`, `[alt]` or `[attr.alt]`.');
    }
    if (el.name === 'button') {
      const name = getNameState(el);
      if (name !== 'named') {
        report(
          WCAG_RULES.buttonName,
          el,
          name === 'unknown'
            ? '`<button>` has no text or ARIA name of its own; verify that its child component renders one.'
            : '`<button>` has no text, `aria-label` or `aria-labelledby`.',
          name === 'unknown' ? 'medium' : 'high',
        );
      }
    }
    if (isLabelableControl(el) && !isLabelled(el, labels)) {
      report(
        WCAG_RULES.formLabel,
        el,
        `\`<${el.name}>\` has no associated \`<label>\`, \`aria-label\` or \`aria-labelledby\`.`,
      );
    }
    if (el.name === 'a') checkLink(el, report);

    const level = /^h([1-6])$/.exec(el.name)?.[1];
    if (level) {
      const current = Number(level);
      if (previousHeading > 0 && current > previousHeading + 1) {
        report(
          WCAG_RULES.headingSkip,
          el,
          `Heading level jumps from h${previousHeading} to h${current}.`,
        );
      }
      previousHeading = current;
    }
  }
  return findings;
}

type Report = (
  rule: RuleDefinition,
  el: Element,
  message: string,
  confidence?: RuleDefinition['confidence'],
) => void;

// ---------------------------------------------------------------------------
// Accessible names
// ---------------------------------------------------------------------------

/** `unknown`: the only content is a custom component or outlet that may or may not render text. */
type NameState = 'named' | 'unknown' | 'empty';

/** Directives and bindings that fill the text content of their host element. */
const TEXT_BINDINGS = ['innertext', 'textcontent', 'innerhtml', 'transloco'];
const FORM_CONTROLS = new Set(['input', 'select', 'textarea']);

function getNameState(el: Element): NameState {
  const hasOwnName =
    hasValue(el, 'aria-label') || hasValue(el, 'aria-labelledby') || hasValue(el, 'title');
  return hasOwnName ? 'named' : getContentState(el);
}

function getContentState(el: Element): NameState {
  if (rendersBoundText(el)) return 'named';
  let state: NameState = 'empty';
  const stack: AnyNode[] = [...el.children];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (isText(node)) {
      if (node.data.trim() !== '') return 'named';
      continue;
    }
    if (!isTag(node) || isIgnoredForName(node)) continue;
    if (
      node.name === 'ng-content' ||
      hasValue(node, 'aria-label') ||
      (node.name === 'img' && hasValue(node, 'alt')) ||
      rendersBoundText(node)
    ) {
      return 'named';
    }
    // Custom elements and outlets render content that is not visible in this template.
    const isOpaque =
      (node.name.includes('-') && !['ng-container', 'ng-template'].includes(node.name)) ||
      Object.keys(node.attribs).some((k) => /ngtemplateoutlet|ngcomponentoutlet/i.test(k));
    if (isOpaque && node.name !== 'mat-icon') state = 'unknown';
    stack.push(...node.children);
  }
  return state;
}

function isIgnoredForName(node: Element): boolean {
  if (isAriaHidden(node) || FORM_CONTROLS.has(node.name)) return true;
  // Angular Material sets aria-hidden="true" on mat-icon, so its ligature text is not exposed.
  return node.name === 'mat-icon' && getAttribute(node, 'aria-hidden')?.value !== 'false';
}

function rendersBoundText(el: Element): boolean {
  if (TEXT_BINDINGS.some((name) => hasValue(el, name))) return true;
  // ngx-translate: `translate="KEY"` or `[translate]`. The HTML attribute only takes yes/no.
  const translate = getAttribute(el, 'translate');
  return !!translate?.value && !['yes', 'no'].includes(translate.value);
}

function getText(el: Element): string {
  let text = '';
  const stack: AnyNode[] = [...el.children].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (isText(node)) text += node.data;
    else if (isTag(node) && !isIgnoredForName(node)) stack.push(...[...node.children].reverse());
  }
  return text;
}

function isAriaHidden(el: Element): boolean {
  const attr = getAttribute(el, 'aria-hidden');
  return attr?.value === 'true' || attr?.value === "'true'";
}

function isPresentational(el: Element): boolean {
  return ['presentation', 'none'].includes(el.attribs['role'] ?? '');
}

// ---------------------------------------------------------------------------
// WCAG-CLICK-KEY
// ---------------------------------------------------------------------------

const NON_INTERACTIVE = new Set(['div', 'span', 'li']);

function checkClickKeyboard(el: Element, report: Report): void {
  if (!NON_INTERACTIVE.has(el.name)) return;
  const handler = getEvent(el, 'click');
  if (handler === undefined) return;
  // Not a control: only stops bubbling, or is explicitly removed from the accessibility tree.
  if (/^\s*\$event\.(stopPropagation|preventDefault)\(\)\s*;?\s*$/.test(handler)) return;
  if (isAriaHidden(el) || isPresentational(el)) return;

  const missing: string[] = [];
  if (!hasValue(el, 'role')) missing.push('role');
  if (!hasValue(el, 'tabindex')) missing.push('tabindex');
  if (!['keydown', 'keyup', 'keypress'].some((event) => getEvent(el, event) !== undefined)) {
    missing.push('keyboard handler');
  }
  if (missing.length === 0) return;
  // Angular Aria, CDK and Material directives often add these through host bindings.
  const directive = Object.keys(el.attribs).find((name) => /^(ng|cdk|mat)[A-Z]/.test(name));
  const problem = `\`<${el.name}>\` has \`(click)\` but is missing: ${missing.join(', ')}.`;
  report(
    WCAG_RULES.clickKey,
    el,
    directive ? `${problem} Verify whether the \`${directive}\` directive adds it.` : problem,
    directive ? 'medium' : 'high',
  );
}

// ---------------------------------------------------------------------------
// WCAG-FORM-LABEL
// ---------------------------------------------------------------------------

/** Input types that are not labelled by `<label>`; buttons take their name from `value`/`alt`. */
const UNLABELLED_INPUT_TYPES = new Set(['hidden', 'submit', 'reset', 'button', 'image']);

function isLabelableControl(el: Element): boolean {
  if (!FORM_CONTROLS.has(el.name)) return false;
  const type = (el.attribs['type'] ?? '').toLowerCase();
  return !(el.name === 'input' && UNLABELLED_INPUT_TYPES.has(type));
}

/** Makes `for="x-{{ i }}"`, `[for]="id"` and `for="{{ id }}"` comparable with the `id` side. */
function referenceKey(el: Element, names: string[]): string | undefined {
  for (const name of names) {
    const attr = getAttribute(el, name);
    if (!attr?.value.trim()) continue;
    const value = attr.value.replace(/\s+/g, '');
    if (value.includes('{{')) {
      const whole = /^\{\{([^{}]*)\}\}$/.exec(value);
      return whole ? `expr:${whole[1]}` : `text:${value}`;
    }
    if (!attr.bound) return `text:${value}`;
    const literal = /^'([^']*)'$/.exec(value);
    return literal ? `text:${literal[1]}` : `expr:${value}`;
  }
  return undefined;
}

function collectLabels(elements: Element[]): Set<string> {
  const keys = new Set<string>();
  for (const el of elements) {
    if (el.name !== 'label' || getNameState(el) === 'empty') continue;
    const key = referenceKey(el, ['for', 'htmlFor']);
    if (key) keys.add(key);
  }
  return keys;
}

function isLabelled(el: Element, labels: Set<string>): boolean {
  if (hasValue(el, 'aria-label') || hasValue(el, 'aria-labelledby')) return true;
  const id = referenceKey(el, ['id']);
  if (id && labels.has(id)) return true;
  for (const parent of ancestors(el)) {
    if (parent.name === 'label' && getNameState(parent) !== 'empty') return true;
    // Angular Material links <mat-label> to the control inside the same form field.
    if (parent.name === 'mat-form-field') return containsElement(parent, 'mat-label');
  }
  return false;
}

function containsElement(el: Element, name: string): boolean {
  const stack: AnyNode[] = [...el.children];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (!isTag(node)) continue;
    if (node.name === name) return true;
    stack.push(...node.children);
  }
  return false;
}

// ---------------------------------------------------------------------------
// WCAG-LINK-NAME
// ---------------------------------------------------------------------------

const GENERIC_LINK_TEXT = new Set(['click here', 'read more', 'here', 'saiba mais', 'learn more']);

function isLink(el: Element): boolean {
  return (
    el.name === 'a' &&
    (getAttribute(el, 'href') !== undefined || getAttribute(el, 'routerLink') !== undefined)
  );
}

function checkLink(el: Element, report: Report): void {
  // `<a id="section">` without a destination is a fragment target, not a link.
  if (!isLink(el) && getEvent(el, 'click') === undefined) return;
  if (hasValue(el, 'aria-labelledby')) return;

  const ariaLabel = getAttribute(el, 'aria-label');
  if (ariaLabel?.bound && ariaLabel.value.trim()) return;

  const text = (ariaLabel?.value.trim() || getText(el))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}{}]+/gu, ' ')
    .trim();
  if (GENERIC_LINK_TEXT.has(text)) {
    report(WCAG_RULES.linkName, el, `Link text "${text}" does not describe its purpose.`);
    return;
  }
  const state = getNameState(el);
  if (state === 'empty') report(WCAG_RULES.linkName, el, '`<a>` has no accessible text.');
  if (state === 'unknown') {
    report(
      WCAG_RULES.linkName,
      el,
      '`<a>` has no text of its own; verify that its child component renders one.',
      'medium',
    );
  }
}

// ---------------------------------------------------------------------------
// WCAG-TABINDEX-POS
// ---------------------------------------------------------------------------

function checkPositiveTabindex(el: Element, report: Report): void {
  const value = getAttribute(el, 'tabindex')?.value.trim().replace(/^'(.*)'$/, '$1');
  if (value && /^\+?\d+$/.test(value) && Number(value) > 0) {
    report(WCAG_RULES.tabindexPositive, el, `\`tabindex\` is ${Number(value)}.`);
  }
}

// ---------------------------------------------------------------------------
// WCAG-TARGET-SIZE
// ---------------------------------------------------------------------------

const MIN_TARGET_PX = 24;
const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'option',
]);

function isPointerTarget(el: Element): boolean {
  if (['button', 'select', 'textarea', 'summary'].includes(el.name) || isLink(el)) return true;
  if (el.name === 'input') return el.attribs['type']?.toLowerCase() !== 'hidden';
  return INTERACTIVE_ROLES.has(el.attribs['role'] ?? '');
}

function checkTargetSize(el: Element, report: Report): void {
  if (!isPointerTarget(el)) return;
  const { sizes, compensated } = readSizing(el);
  if (compensated || sizes.length === 0) return;
  // A wrapping <label> is part of the clickable area.
  if (el.name === 'input' && [...ancestors(el)].some((parent) => parent.name === 'label')) return;
  const smallest = Math.min(...sizes);
  // 0 and 1px are visually-hidden patterns, not pointer targets.
  if (smallest > 1 && smallest < MIN_TARGET_PX) {
    report(
      WCAG_RULES.targetSize,
      el,
      `\`<${el.name}>\` has an explicit size of ${smallest}px, below ${MIN_TARGET_PX}px.`,
    );
  }
}

function readSizing(el: Element): { sizes: number[]; compensated: boolean } {
  const sizes: number[] = [];
  let compensated = false;
  const apply = (property: string, px: number): void => {
    if (property === 'width' || property === 'height') sizes.push(px);
    else if (/^min-(width|height)$/.test(property)) compensated ||= px >= MIN_TARGET_PX;
    else if (/^(padding|margin)/.test(property)) compensated ||= px > 0;
  };

  for (const declaration of (el.attribs['style'] ?? '').split(';')) {
    const [property, value] = declaration.split(':');
    if (!property || !value) continue;
    // Shorthands such as `0 8px`: the largest part decides whether there is any spacing.
    const parts = value.trim().split(/\s+/).map(toPx).filter((px) => px !== undefined);
    if (parts.length > 0) apply(property.trim().toLowerCase(), Math.max(...parts));
  }
  for (const [key, value] of Object.entries(el.attribs)) {
    const binding = /^\[style\.([a-z-]+)(?:\.(px|rem))?\]$/i.exec(key);
    if (!binding) continue;
    const px = toPx(value.trim().replace(/^'(.*)'$/, '$1') + (binding[2] ?? ''));
    if (px !== undefined) apply(binding[1]!.toLowerCase(), px);
  }
  // Tailwind-style utilities: `w-4` is 4 * 0.25rem, `w-[20px]` is explicit.
  for (const token of (el.attribs['class'] ?? '').split(/\s+/)) {
    const utility = /^(w|h|size|min-w|min-h|p[xytrbl]?|m[xytrbl]?)-(?:\[(.+)\]|(\d+(?:\.\d+)?))$/.exec(token);
    if (!utility) continue;
    const px = utility[2] !== undefined ? toPx(utility[2]) : Number(utility[3]) * 4;
    if (px === undefined) continue;
    const prefix = utility[1]!;
    if (prefix === 'w' || prefix === 'h' || prefix === 'size') apply('width', px);
    else if (prefix.startsWith('min')) apply('min-width', px);
    else apply('padding', px);
  }
  return { sizes, compensated };
}

function toPx(value: string): number | undefined {
  const match = /^(\d*\.?\d+)(px|rem)$/.exec(value);
  if (!match) return undefined;
  return Number(match[1]) * (match[2] === 'rem' ? 16 : 1);
}
