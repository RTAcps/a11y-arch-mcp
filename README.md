![CI](https://github.com/RTAcps/a11y-arch-mcp/actions/workflows/ci.yml/badge.svg)

# a11y-arch-mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server that audits Angular/TypeScript code for WCAG 2.2 AA accessibility issues and frontend reliability problems.

- **Deterministic.** Rules run on the HTML and TypeScript syntax trees. There are no LLM or network calls, and the same input always gives the same report.
- **Explainable.** Every finding has a rule ID, file and line, WCAG criterion or architecture dimension, confidence level and suggested fix.
- **Read-only.** The server never modifies files and only reads inside one root directory.

Status: v0.1, an early MVP with 14 rules. It finds a subset of accessibility problems and **does not establish WCAG or ADA conformance**. That still requires manual testing, including with assistive technology.

## Quickstart

Requires Node.js 20.19 or later. The package is not on npm yet, so build it from a clone of this repository:

```sh
npm install
npm run build
npm test
```

Then add the server to your MCP client configuration, with absolute paths:

```json
{
  "mcpServers": {
    "a11y-arch": {
      "command": "node",
      "args": ["/absolute/path/to/a11y-arch-mcp/dist/server.js"],
      "env": { "A11Y_ARCH_ROOT": "/absolute/path/to/your-angular-app" }
    }
  }
}
```

`A11Y_ARCH_ROOT` is the only directory the server can read. It defaults to the working directory of the process.

Example prompt: _"Generate a remediation plan for `src/app/checkout` and fix the critical items."_

## Tools

| Tool                           | Input                                                  | Result                                                          |
| ------------------------------ | ------------------------------------------------------ | --------------------------------------------------------------- |
| `audit_a11y_template`          | `path` or `content`                                    | WCAG findings for `.html` files and inline templates            |
| `audit_component_architecture` | `path` or `content`, optional `templateContent`        | Reliability findings for `.ts` files and their templates        |
| `generate_remediation_plan`    | `path`, or `templateContent` and/or `componentContent` | Both audits, grouped by rule and ordered by severity and effort |

`path` is a file or directory relative to the root. All tools accept `format`: `markdown` (default) or `json`. Files that could not be read are listed in the report.

## Rules

### WCAG 2.2 AA

| Rule                | Criterion    | Severity | Flags                                                                        |
| ------------------- | ------------ | -------- | ---------------------------------------------------------------------------- |
| `WCAG-IMG-ALT`      | 1.1.1        | critical | `<img>` without `alt`, unless marked decorative                              |
| `WCAG-BTN-NAME`     | 4.1.2        | critical | `<button>` without an accessible name                                        |
| `WCAG-CLICK-KEY`    | 2.1.1        | critical | `div`, `span` or `li` with `(click)` but no role, tabindex or key handler    |
| `WCAG-FORM-LABEL`   | 1.3.1, 3.3.2 | critical | Form control without a label                                                 |
| `WCAG-LINK-NAME`    | 2.4.4        | major    | Link with empty or generic text                                              |
| `WCAG-TABINDEX-POS` | 2.4.3        | major    | `tabindex` above 0                                                           |
| `WCAG-HEADING-SKIP` | 1.3.1        | minor    | Skipped heading level within a template                                      |
| `WCAG-TARGET-SIZE`  | 2.5.8        | minor    | Explicit size under 24px without padding, margin or minimum size (heuristic) |

### Architecture reliability

| Rule                  | Dimension                      | Severity | Flags                                                      |
| --------------------- | ------------------------------ | -------- | ---------------------------------------------------------- |
| `ARCH-RXJS-UNSUB`     | Memory Safety                  | critical | `.subscribe()` in a component or directive without cleanup |
| `ARCH-CHANGE-DETECT`  | Change Detection & Performance | major    | Component without `OnPush`                                 |
| `ARCH-NO-ANY`         | Type Safety                    | major    | Explicit `any`                                             |
| `ARCH-EMPTY-CATCH`    | Error Handling                 | major    | Empty `catch` without an explanatory comment               |
| `ARCH-TEMPLATE-FN`    | Change Detection & Performance | minor    | Function call inside `{{ }}`                               |
| `ARCH-LONG-COMPONENT` | Maintainability & Coupling     | minor    | Component class over 300 lines, excluding the decorator    |

Conventions:

- **Signals.** `{{ count() }}` is treated as a signal read unless the component declares a method called `count`. Calls with arguments are always flagged, except `$any()`.
- **Angular 22 and later.** `OnPush` is the default, so a missing `changeDetection` is accepted when the project's Angular version is 22 or higher. Code passed as `content` has no version information and is always flagged.
- **Test files.** Only `ARCH-EMPTY-CATCH` applies to `*.spec.ts` and `*.test.ts`.

### Score

`score = 100 - (15 × critical + 7 × major + 2 × minor)`, clamped to 0–100.

The score is not normalized by code size, so a large directory quickly reaches 0. Compare scores for the same target over time, and use the unclamped `penalty` value to track progress at 0.

## Benchmark

`npm run benchmark` audits a small sample component [before](tests/fixtures/before) and [after](tests/fixtures/after) remediation:

| Audit        | Findings before → after | Penalty before → after | Score before → after | Median (before) | p95 (before) |
| ------------ | ----------------------: | ---------------------: | -------------------: | --------------: | -----------: |
| WCAG 2.2 AA  |                   8 → 0 |                 78 → 0 |             22 → 100 |         2.07 ms |      2.97 ms |
| Architecture |                   5 → 0 |                 38 → 0 |             62 → 100 |         3.04 ms |      4.08 ms |
| Combined     |                  13 → 0 |                116 → 0 |              0 → 100 |         4.89 ms |      6.60 ms |

The fixtures were written to trigger the rules, so this demonstrates reproducible behavior and not real-world accuracy. Times are for the "before" version, over 500 iterations including file reads, on Node Node 24.24.0, Windows and an Intel i5-7400.

## Known limitations

Analysis covers one component and its template at a time, without type information or rendering.

- **Subscriptions that complete on their own**, such as `HttpClient` requests and `MatDialogRef.afterClosed()`, are flagged by `ARCH-RXJS-UNSUB`, as is cleanup in a base class. The rule reports medium confidence for this reason.
- **Roles and handlers added by directives** are not visible. `WCAG-CLICK-KEY` lowers its confidence when an `ng*`, `cdk*` or `mat*` directive is present.
- **Labels and names provided by a parent or child component** are not visible. Buttons and links that contain only a custom component are reported with medium confidence.
- **`aria-label` on `<img>`** does not satisfy `WCAG-IMG-ALT`, although browsers do expose it as a name.
- **Styles in CSS files** are not read, so `WCAG-TARGET-SIZE` only sees inline styles and Tailwind-style classes. Color contrast is not checked.
- **Heading order across components** is not checked.

## Development

| Path               | Contents                             |
| ------------------ | ------------------------------------ |
| `src/analyzers`    | Parsing helpers and rule definitions |
| `src/tools`        | One module per MCP tool              |
| `src/workspace.ts` | File access restricted to the root   |
| `tests`            | Vitest suite and fixtures            |

`npm run typecheck` checks sources, tests and the benchmark. See [docs/background-and-scope.md](docs/background-and-scope.md) for the regulatory context.

## License

[MIT](LICENSE)
