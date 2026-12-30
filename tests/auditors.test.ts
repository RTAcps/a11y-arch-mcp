import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ARCH_RULES } from '../src/analyzers/archRules.js';
import { maskControlFlow } from '../src/analyzers/astParser.js';
import { WCAG_RULES } from '../src/analyzers/wcagRules.js';
import { formatPlan, formatReport } from '../src/reporters/formatReport.js';
import { calculateComplianceScore } from '../src/scoring.js';
import { auditA11y } from '../src/tools/auditA11y.js';
import { auditArchitecture } from '../src/tools/auditArchitecture.js';
import { generateRemediationPlan } from '../src/tools/remediationPlan.js';
import type { AuditReport, RemediationPlan } from '../src/types/findings.js';
import { Workspace } from '../src/workspace.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const fixtures = new Workspace(path.join(projectRoot, 'tests', 'fixtures'));

const html = (content: string): string[] =>
  auditA11y({ content }, fixtures).findings.map((f) => f.ruleId);
const arch = (content: string, templateContent?: string, fileName?: string): string[] =>
  auditArchitecture({ content, templateContent, fileName }, fixtures).findings.map((f) => f.ruleId);
/** A component that is clean except for the given class body. */
const component = (body: string): string => `
@Component({ selector: 'x', changeDetection: ChangeDetectionStrategy.OnPush })
export class X {
${body}
}`;

interface Case {
  rule: string;
  fails: [name: string, source: string][];
  passes: [name: string, source: string][];
}

const wcagCases: Case[] = [
  {
    rule: 'WCAG-IMG-ALT',
    fails: [
      ['no alt', '<img src="a.png">'],
      ['only a title', '<img src="a.png" title="A">'],
    ],
    passes: [
      ['static alt', '<img src="a.png" alt="A">'],
      ['empty alt', '<img src="a.png" alt="">'],
      ['[alt]', '<img src="a.png" [alt]="name">'],
      ['[attr.alt]', '<img src="a.png" [attr.alt]="name">'],
      ['aria-hidden', '<img src="a.png" aria-hidden="true">'],
      ['role=presentation', '<img src="a.png" role="presentation">'],
      ['commented out', '<!-- <img src="a.png"> -->'],
    ],
  },
  {
    rule: 'WCAG-BTN-NAME',
    fails: [
      ['empty', '<button></button>'],
      ['mat-icon ligature only', '<button><mat-icon>close</mat-icon></button>'],
      ['aria-hidden text only', '<button><span aria-hidden="true">x</span></button>'],
      ['empty aria-label', '<button aria-label=""></button>'],
      ['control flow is not text', '<button>@if (busy) { <mat-icon>sync</mat-icon> }</button>'],
      ['unknown child component', '<button><app-icon /></button>'],
    ],
    passes: [
      ['text', '<button>Save</button>'],
      ['interpolation', '<button>{{ label }}</button>'],
      ['aria-label', '<button aria-label="Close"></button>'],
      ['[attr.aria-label]', '<button [attr.aria-label]="label"></button>'],
      ['aria-labelledby', '<button aria-labelledby="t"></button>'],
      ['image with alt', '<button><img src="a.png" alt="Search"></button>'],
      ['projected content', '<button><ng-content /></button>'],
      ['translate directive', '<button translate="SAVE"></button>'],
      ['text inside a block', '<button>@if (busy) { Saving } @else { Save }</button>'],
    ],
  },
  {
    rule: 'WCAG-CLICK-KEY',
    fails: [
      ['div', '<div (click)="go()">Go</div>'],
      ['span with role only', '<span role="button" (click)="go()">Go</span>'],
      ['li without key handler', '<li role="option" tabindex="0" (click)="go()">Go</li>'],
    ],
    passes: [
      ['native button', '<button (click)="go()">Go</button>'],
      [
        'full support',
        '<div role="button" tabindex="0" (click)="go()" (keydown.enter)="go()">Go</div>',
      ],
      ['stopPropagation only', '<div (click)="$event.stopPropagation()">Go</div>'],
      ['no handler', '<div>Go</div>'],
    ],
  },
  {
    rule: 'WCAG-FORM-LABEL',
    fails: [
      ['input', '<input type="text">'],
      ['placeholder only', '<input placeholder="Name">'],
      ['select', '<select><option>A</option></select>'],
      ['textarea', '<textarea></textarea>'],
      ['label for another id', '<label for="b">B</label><input id="a">'],
      ['empty label', '<label for="a"></label><input id="a">'],
      ['wrapping label without text', '<label><select><option>A</option></select></label>'],
    ],
    passes: [
      ['label for', '<label for="a">A</label><input id="a">'],
      ['label after the control', '<input id="a"><label for="a">A</label>'],
      ['wrapping label', '<label>A <input></label>'],
      ['bound ids', '<label [for]="id">A</label><input [id]="id">'],
      ['interpolated ids', '<label for="a-{{i}}">A</label><input id="a-{{ i }}">'],
      ['aria-label', '<input aria-label="A">'],
      ['hidden input', '<input type="hidden">'],
      ['submit input', '<input type="submit" value="Send">'],
      ['mat-label', '<mat-form-field><mat-label>A</mat-label><input matInput></mat-form-field>'],
    ],
  },
  {
    rule: 'WCAG-LINK-NAME',
    fails: [
      ['empty', '<a href="/x"></a>'],
      ['generic', '<a href="/x">Click here</a>'],
      ['generic with decoration', '<a routerLink="/x"> Read  more &rarr; </a>'],
      ['generic Portuguese', '<a href="/x">Saiba mais</a>'],
      ['generic aria-label', '<a href="/x" aria-label="Learn more">Pricing</a>'],
    ],
    passes: [
      ['descriptive', '<a href="/x">Read more about pricing</a>'],
      ['aria-label overrides', '<a href="/x" aria-label="Read more about pricing">Read more</a>'],
      ['interpolation', '<a href="/x">{{ title }}</a>'],
      ['fragment target', '<a id="top"></a>'],
    ],
  },
  {
    rule: 'WCAG-TABINDEX-POS',
    fails: [
      ['static', '<div tabindex="1"></div>'],
      ['bound literal', '<div [tabindex]="2"></div>'],
      ['[attr.tabindex]', '<div [attr.tabindex]="3"></div>'],
    ],
    passes: [
      ['zero', '<div tabindex="0"></div>'],
      ['negative', '<div tabindex="-1"></div>'],
      ['expression', '<div [tabindex]="active ? 0 : -1"></div>'],
    ],
  },
  {
    rule: 'WCAG-HEADING-SKIP',
    fails: [['h1 to h3', '<h1>A</h1><h3>B</h3>']],
    passes: [
      ['sequential', '<h1>A</h1><h2>B</h2><h3>C</h3>'],
      ['going back up', '<h1>A</h1><h2>B</h2><h3>C</h3><h2>D</h2>'],
      ['template starting at h3', '<h3>A</h3>'],
    ],
  },
  {
    rule: 'WCAG-TARGET-SIZE',
    fails: [
      ['inline style', '<button style="width: 16px; height: 16px">x</button>'],
      ['style binding', '<button [style.width.px]="20">x</button>'],
      ['utility class', '<a href="/x" class="w-4 h-4">x</a>'],
      ['arbitrary utility', '<button class="h-[1rem]">x</button>'],
      ['zero padding', '<button class="w-4 p-0">x</button>'],
    ],
    passes: [
      ['24px', '<button style="width: 24px; height: 24px">x</button>'],
      ['no explicit size', '<button>x</button>'],
      ['padding', '<button class="w-4 h-4 p-2">x</button>'],
      ['minimum size', '<button style="height: 16px; min-height: 24px">x</button>'],
      ['line-height is not height', '<button style="line-height: 16px">x</button>'],
      ['not interactive', '<div class="w-4 h-4"></div>'],
      ['visually hidden', '<input aria-label="A" style="width: 1px; height: 1px">'],
    ],
  },
];

const archCases: Case[] = [
  {
    rule: 'ARCH-RXJS-UNSUB',
    fails: [
      ['plain', component('a() { this.s.x().subscribe(); }')],
      ['directive', '@Directive({}) class D { a() { this.x$.subscribe(); } }'],
      [
        'operator only on the inner stream',
        component('a() { this.x$.pipe(switchMap(() => this.y$.pipe(take(1)))).subscribe(); }'),
      ],
      ['take(2)', component('a() { this.x$.pipe(take(2)).subscribe(); }')],
      ['stored but never cleaned', component('sub = this.x$.subscribe();')],
    ],
    passes: [
      ['takeUntilDestroyed', component('a = this.x$.pipe(takeUntilDestroyed()).subscribe();')],
      ['takeUntil', component('a() { this.x$.pipe(map(f), takeUntil(this.d$)).subscribe(); }')],
      ['take(1)', component('a() { this.x$.pipe(take(1)).subscribe(); }')],
      ['first', component('a() { this.x$.pipe(first()).subscribe(); }')],
      [
        'piped variable',
        component('a() { const s$ = this.x$.pipe(takeUntil(this.d$)); s$.subscribe(); }'),
      ],
      [
        'tracked field',
        component(
          'sub?: Subscription; a() { this.sub = this.x$.subscribe(); } ngOnDestroy() { this.sub?.unsubscribe(); }',
        ),
      ],
      [
        'composite subscription',
        component(
          'subs = new Subscription(); a() { this.subs.add(this.x$.subscribe()); } ngOnDestroy() { this.subs.unsubscribe(); }',
        ),
      ],
      [
        'array of subscriptions',
        component(
          'subs = []; a() { this.subs.push(this.x$.subscribe()); } ngOnDestroy() { this.subs.forEach((s) => s.unsubscribe()); }',
        ),
      ],
      [
        'DestroyRef callback',
        component('a() { const s = this.x$.subscribe(); this.ref.onDestroy(() => s.unsubscribe()); }'),
      ],
      ['service', '@Injectable() class S { a() { this.x$.subscribe(); } }'],
    ],
  },
  {
    rule: 'ARCH-CHANGE-DETECT',
    fails: [
      ['missing', "@Component({ selector: 'x' }) class X {}"],
      ['Default', '@Component({ changeDetection: ChangeDetectionStrategy.Default }) class X {}'],
    ],
    passes: [
      ['OnPush', component('')],
      ['directive', '@Directive({}) class D {}'],
      ['spread metadata', '@Component({ ...base }) class X {}'],
    ],
  },
  {
    rule: 'ARCH-NO-ANY',
    fails: [
      ['annotation', 'let x: any;'],
      ['assertion', 'const x = y as any;'],
      ['angle-bracket', 'const x = <any>y;'],
      ['type argument', 'let x: Promise<any>;'],
    ],
    passes: [
      ['unknown', 'let x: unknown;'],
      ['string and comment', "const x = ': any'; // as any"],
      ['identifier', 'const any = 1;'],
    ],
  },
  {
    rule: 'ARCH-EMPTY-CATCH',
    fails: [
      ['empty', 'try { a(); } catch (e) {}'],
      ['without binding', 'try { a(); } catch {\n}'],
    ],
    passes: [
      ['handled', 'try { a(); } catch (e) { log(e); }'],
      ['documented', 'try { a(); } catch { /* storage is optional */ }'],
    ],
  },
];

describe.each([
  ['WCAG', wcagCases, html],
  ['architecture', archCases, (source: string) => arch(source)],
] as const)('%s rules', (_name, cases, run) => {
  for (const { rule, fails, passes } of cases) {
    describe(rule, () => {
      it.each(fails)('flags: %s', (_case, source) => {
        expect(run(source).filter((id) => id === rule)).toHaveLength(1);
      });
      it.each(passes)('accepts: %s', (_case, source) => {
        expect(run(source)).not.toContain(rule);
      });
    });
  }
});

describe('ARCH-TEMPLATE-FN', () => {
  const run = (template: string, body = ''): number =>
    arch(component(body), template).filter((id) => id === 'ARCH-TEMPLATE-FN').length;

  it.each([
    ['call with arguments', '{{ format(x) }}'],
    ['call before a pipe', '{{ format(x) | uppercase }}'],
    ['call in a pipe argument', "{{ x | date: getFormat('a') }}"],
    ['call in an attribute', '<p title="{{ format(x) }}"></p>'],
    ['call after a comparison', '{{ a < format(x) }}'],
    ['call inside $any', '{{ $any(format(x)) }}'],
  ])('flags: %s', (_name, template) => expect(run(template)).toBe(1));

  it.each([
    ['property', '{{ user.name }}'],
    ['signal read', '{{ count() }} {{ user().name }}'],
    ['pipe', "{{ x | date: 'short' }}"],
    ['$any cast', '{{ $any(x).y }}'],
    ['event handler', '<button (click)="save(x)">Save</button>'],
    ['comment', '<!-- {{ format(x) }} -->'],
  ])('accepts: %s', (_name, template) => expect(run(template)).toBe(0));

  it('flags zero-argument calls only when the component declares the method', () => {
    expect(run('{{ total() }}', 'total() { return 1; }')).toBe(1);
    expect(run('{{ total() }}', 'total = signal(1);')).toBe(0);
  });
});

describe('ARCH-LONG-COMPONENT', () => {
  // `component()` adds 2 class lines around the body.
  const withLines = (count: number): string => component(Array(count - 2).fill('  // x').join('\n'));

  it('uses a limit of 300 class lines', () => {
    expect(arch(withLines(300))).toEqual([]);
    expect(arch(withLines(301))).toEqual(['ARCH-LONG-COMPONENT']);
  });

  it('does not count the decorator', () => {
    const template = '<p>x</p>\n'.repeat(400);
    const source = `@Component({ changeDetection: ChangeDetectionStrategy.OnPush, template: \`${template}\` })\nexport class X {}`;
    expect(arch(source)).toEqual([]);
  });
});

describe('parsing', () => {
  it('masks control flow without moving offsets', () => {
    const source = '@if (a < b) {\n  <p>{{ x }}</p>\n} @else { {n, plural, =1 {one}} }';
    const masked = maskControlFlow(source);
    expect(masked).toHaveLength(source.length);
    expect(masked.indexOf('<p>')).toBe(source.indexOf('<p>'));
    expect(masked).not.toMatch(/@if|@else|a < b/);
    expect(masked).toContain('{n, plural, =1 {one}}');
  });

  it('leaves e-mail addresses and plain braces alone', () => {
    expect(maskControlFlow('me@example.com {x}')).toBe('me@example.com {x}');
  });

  it('reports positions of inline templates relative to the .ts file', () => {
    const content = "@Component({\n  template: `\n    <img src='a.png'>\n  `,\n})\nclass X {}";
    const { findings } = auditA11y({ content, fileName: 'x.component.ts' }, fixtures);
    expect(findings.map((f) => f.location)).toEqual([
      { file: 'x.component.ts', line: 3, column: 5, snippet: "<img src='a.png'>" },
    ]);
  });

  it('shows the whole opening tag for multi-line elements', () => {
    const { findings } = auditA11y({ content: '<p>\n  <img\n    src="a"\n  >\n</p>' }, fixtures);
    expect(findings[0]?.location).toMatchObject({ line: 2, column: 3, snippet: '<img src="a" >' });
  });

  it('lowers confidence when a framework directive may add the role', () => {
    const [plain, directive] = ['', ' ngListbox'].map(
      (attr) => auditA11y({ content: `<div${attr} (click)="a()">A</div>` }, fixtures).findings[0],
    );
    expect(plain?.confidence).toBe('high');
    expect(directive).toMatchObject({ confidence: 'medium' });
    expect(directive?.message).toContain('ngListbox');
  });

  it('survives malformed input', () => {
    expect(() => html('<div <button @if (')).not.toThrow();
  });

  // Quadratic behavior on these inputs takes far longer than the 5 s test timeout.
  it.each([
    ['nested elements', '<div>'.repeat(20_000)],
    ['script elements', '<script></script>'.repeat(20_000)],
    ['unclosed interpolations', '{{ '.repeat(100_000)],
    ['unclosed comments', '<!-- '.repeat(100_000)],
  ])('handles many %s in linear time', (_name, source) => {
    expect(html(source)).toEqual([]);
    expect(arch(component(''), source)).toEqual([]);
  });

  it('ignores the content of aria-hidden subtrees', () => {
    expect(html('<div aria-hidden="true"><p><img src="a"></p></div><img src="b">')).toEqual([
      'WCAG-IMG-ALT',
    ]);
  });

  it('applies only ARCH-EMPTY-CATCH to test files', () => {
    const source = '@Component({}) class H { x: any; a() { this.x$.subscribe(); try {} catch {} } }';
    expect(arch(source, undefined, 'x.spec.ts')).toEqual(['ARCH-EMPTY-CATCH']);
  });
});

describe('scoring', () => {
  it('applies the weights and clamps to 0..100', () => {
    expect(calculateComplianceScore([])).toBe(100);
    expect(
      calculateComplianceScore([
        { severity: 'critical' },
        { severity: 'major' },
        { severity: 'minor' },
      ]),
    ).toBe(76);
    expect(calculateComplianceScore(Array(10).fill({ severity: 'critical' }))).toBe(0);
  });
});

describe('before/after fixtures', () => {
  const ids = (report: AuditReport): string[] => report.findings.map((f) => f.ruleId).sort();

  it('detects every WCAG rule once before and nothing after', () => {
    const before = auditA11y({ path: 'before' }, fixtures);
    const after = auditA11y({ path: 'after' }, fixtures);
    expect(ids(before)).toEqual(
      Object.values(WCAG_RULES)
        .map((rule) => rule.id)
        .sort(),
    );
    expect(before.summary.score).toBe(22);
    expect(after.findings).toEqual([]);
    expect(after.summary).toMatchObject({ score: 100, filesAnalyzed: 1 });
  });

  it('detects every architecture rule except component length before and nothing after', () => {
    const before = auditArchitecture({ path: 'before' }, fixtures);
    const after = auditArchitecture({ path: 'after' }, fixtures);
    expect(ids(before)).toEqual(
      Object.values(ARCH_RULES)
        .map((rule) => rule.id)
        .filter((id) => id !== 'ARCH-LONG-COMPONENT')
        .sort(),
    );
    expect(before.summary.score).toBe(62);
    expect(after.findings).toEqual([]);
    expect(after.summary.score).toBe(100);
  });

  it('is deterministic', () => {
    const run = (): string => formatReport(auditA11y({ path: 'before' }, fixtures), 'json');
    expect(run()).toBe(run());
  });
});

describe('remediation plan', () => {
  it('orders by severity and tracks the projected score', () => {
    const plan = generateRemediationPlan({ path: 'before' }, fixtures);
    expect(plan.currentPenalty).toBe(116);
    expect(plan.currentScore).toBe(0);
    expect(plan.projectedScore).toBe(100);
    const order = { critical: 0, major: 1, minor: 2 };
    const severities = plan.items.map((item) => order[item.severity]);
    expect(severities).toEqual([...severities].sort());
    expect(plan.items.at(-1)?.projectedScore).toBe(100);
  });

  it('accepts source content and rejects empty input', () => {
    const plan = generateRemediationPlan(
      { templateContent: '<img src="a">{{ f(x) }}', componentContent: component('y: any;') },
      fixtures,
    );
    expect(plan.items.map((item) => item.ruleId)).toEqual([
      'WCAG-IMG-ALT',
      'ARCH-NO-ANY',
      'ARCH-TEMPLATE-FN',
    ]);
    expect(() => generateRemediationPlan({}, fixtures)).toThrow(/Provide/);
  });
});

describe('Markdown reporter', () => {
  it('keeps audited code inside its code fence', () => {
    const report = auditA11y({ content: '<img src="a"> ``` # injected' }, fixtures);
    expect(formatReport(report, 'markdown')).toContain('\n````\n<img src="a"> ``` # injected\n````');
  });

  it('formats plans', () => {
    const plan = generateRemediationPlan({ templateContent: '<img src="a">' }, fixtures);
    expect(formatPlan(plan, 'markdown')).toContain('## 1. Image without text alternative');
  });
});

describe('workspace', () => {
  let directory: string;
  let workspace: Workspace;
  const write = (file: string, content: string): void => {
    const full = path.join(directory, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  };

  beforeAll(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'a11y-arch-'));
    const source = "@Component({ selector: 'x' }) export class X {}";
    write('outside/secret.html', '<img src="a">');
    write('root/node_modules/lib/a.html', '<img src="a">');
    write('root/v21/package.json', '{"dependencies":{"@angular/core":"^21.0.0"}}');
    write('root/v21/src/x.component.ts', source);
    write('root/v22/package.json', '{"dependencies":{"@angular/core":"~22.1.0"}}');
    write('root/v22/src/x.component.ts', source);
    write(
      'root/v22/src/missing.component.ts',
      "@Component({ templateUrl: './none.html' }) export class X {}",
    );
    write('root/catalog/package.json', '{"dependencies":{"@angular/core":"catalog:"}}');
    write('root/catalog/pnpm-workspace.yaml', "catalog:\n  '@angular/core': 22.4.0\n");
    write('root/catalog/src/package.json', '{"peerDependencies":{"@angular/core":"0.0.0-NG"}}');
    write('root/catalog/src/x.component.ts', source);
    write('root/installed/package.json', '{"dependencies":{"@angular/core":">=20"}}');
    write('root/installed/node_modules/@angular/core/package.json', '{"version":"22.0.1"}');
    write('root/installed/src/x.component.ts', source);
    write('root/style.css', '');
    // Junctions do not need elevated rights on Windows.
    symlinkSync(path.join(directory, 'outside'), path.join(directory, 'root', 'link'), 'junction');
    workspace = new Workspace(path.join(directory, 'root'));
  });
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it.each(['../outside/secret.html', 'link/secret.html'])('rejects %s', (target) => {
    expect(() => auditA11y({ path: target }, workspace)).toThrow(/outside the allowed root/);
  });

  it('rejects missing files and unsupported types', () => {
    expect(() => auditA11y({ path: 'nope.html' }, workspace)).toThrow(/not found/);
    expect(() => auditA11y({ path: 'style.css' }, workspace)).toThrow(/Unsupported/);
  });

  it('ignores node_modules and symlinked directories', () => {
    expect(auditA11y({ path: '.' }, workspace).findings).toEqual([]);
  });

  it('accepts a missing changeDetection from Angular 22 on', () => {
    const rules = (target: string): string[] =>
      auditArchitecture({ path: target }, workspace).findings.map((f) => f.ruleId);
    expect(rules('v21')).toEqual(['ARCH-CHANGE-DETECT']);
    expect(rules('v22')).toEqual([]);
    expect(rules('catalog')).toEqual([]);
    expect(rules('installed')).toEqual([]);
  });

  it('lists templates it could not read', () => {
    const { skipped } = auditArchitecture({ path: 'v22' }, workspace);
    expect(skipped).toEqual([
      { file: 'v22/src/missing.component.ts -> ./none.html', reason: expect.stringMatching(/not found/) },
    ]);
  });
});

describe('MCP server over stdio', () => {
  const client = new Client({ name: 'test', version: '0.0.0' });

  beforeAll(async () => {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['--import', 'tsx', 'src/server.ts'],
        cwd: projectRoot,
        env: { A11Y_ARCH_ROOT: fixtures.root },
      }),
    );
  }, 30_000);
  afterAll(() => client.close());

  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const [content] = result.content as { type: string; text: string }[];
    return { isError: result.isError === true, text: content!.text };
  };

  it('lists the three tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([
      'audit_a11y_template',
      'audit_component_architecture',
      'generate_remediation_plan',
    ]);
  });

  it('runs each tool', async () => {
    const args = { path: 'before', format: 'json' };
    const a11y: AuditReport = JSON.parse((await call('audit_a11y_template', args)).text);
    const architecture: AuditReport = JSON.parse(
      (await call('audit_component_architecture', args)).text,
    );
    const plan: RemediationPlan = JSON.parse((await call('generate_remediation_plan', args)).text);
    expect([a11y.summary.score, architecture.summary.score]).toEqual([22, 62]);
    expect(plan.items).toHaveLength(13);
  });

  it('returns input problems as tool errors', async () => {
    expect(await call('audit_a11y_template', { path: '../..' })).toMatchObject({ isError: true });
    expect(await call('audit_a11y_template', {})).toMatchObject({ isError: true });
  });
});
