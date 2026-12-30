#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { formatPlan, formatReport } from './reporters/formatReport.js';
import { auditA11y } from './tools/auditA11y.js';
import { auditArchitecture } from './tools/auditArchitecture.js';
import { generateRemediationPlan } from './tools/remediationPlan.js';
import { errorMessage, Workspace } from './workspace.js';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

const format = z
  .enum(['markdown', 'json'])
  .default('markdown')
  .describe('Output format. Use json for further processing.');
const annotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };

/** Reports input errors to the client as tool errors, so the model can correct its call. */
function respond(run: () => string): CallToolResult {
  try {
    return { content: [{ type: 'text', text: run() }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: errorMessage(error) }] };
  }
}

export function createServer(root: string): McpServer {
  const workspace = new Workspace(root);
  const server = new McpServer({ name: 'a11y-arch-mcp', version });

  server.registerTool(
    'audit_a11y_template',
    {
      title: 'Audit template accessibility',
      description:
        'Statically checks Angular/HTML templates, including inline component templates, against 8 WCAG 2.2 AA rules. Provide exactly one of `path` or `content`.',
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe('.html file, .ts component or directory, relative to the workspace root.'),
        content: z.string().optional().describe('Template source to audit instead of a path.'),
        fileName: z
          .string()
          .optional()
          .describe('Name shown for `content`. Use a .ts name if it is component source.'),
        format,
      },
      annotations,
    },
    (input) => respond(() => formatReport(auditA11y(input, workspace), input.format)),
  );

  server.registerTool(
    'audit_component_architecture',
    {
      title: 'Audit component architecture',
      description:
        'Statically checks Angular/TypeScript code against 6 reliability rules: subscriptions, change detection, `any`, empty catch, template functions and component size. Provide exactly one of `path` or `content`.',
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe('.ts file or directory, relative to the workspace root.'),
        content: z.string().optional().describe('TypeScript source to audit instead of a path.'),
        templateContent: z
          .string()
          .optional()
          .describe('External template that belongs to `content`.'),
        fileName: z.string().optional().describe('Name shown for `content`.'),
        format,
      },
      annotations,
    },
    (input) => respond(() => formatReport(auditArchitecture(input, workspace), input.format)),
  );

  server.registerTool(
    'generate_remediation_plan',
    {
      title: 'Generate remediation plan',
      description:
        'Runs both audits and returns fixes grouped by rule and ordered by severity and effort, with the projected score after each step. Does not modify files.',
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe('File or directory, relative to the workspace root.'),
        templateContent: z.string().optional().describe('Template source, instead of a path.'),
        componentContent: z.string().optional().describe('Component source, instead of a path.'),
        format,
      },
      annotations,
    },
    (input) => respond(() => formatPlan(generateRemediationPlan(input, workspace), input.format)),
  );

  return server;
}

// npm starts the binary through a symlink, so compare real paths.
const entry = process.argv[1];
if (entry && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const server = createServer(process.env['A11Y_ARCH_ROOT'] ?? process.cwd());
    await server.connect(new StdioServerTransport());
  } catch (error) {
    // stdout is reserved for the MCP protocol.
    console.error(`a11y-arch-mcp failed to start: ${errorMessage(error)}`);
    process.exit(1);
  }
}
