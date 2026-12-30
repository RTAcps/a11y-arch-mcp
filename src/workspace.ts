import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

const IGNORED_DIRECTORIES = new Set(['node_modules', 'dist', 'coverage', 'out-tsc', 'build']);
const MAX_FILE_BYTES = 1_000_000;

/** Read-only file access restricted to one root directory. */
export class Workspace {
  readonly root: string;

  constructor(root: string) {
    this.root = realpathSync(root);
  }

  /** Resolves symlinks before the containment check, so links cannot escape the root. */
  resolve(target: string): string {
    const requested = path.resolve(this.root, target);
    this.assertInside(requested, target);
    let real: string;
    try {
      real = realpathSync(requested);
    } catch {
      throw new Error(`File or directory not found: ${target}`);
    }
    this.assertInside(real, target);
    return real;
  }

  /** Path relative to the root, with forward slashes on every platform. */
  display(absolute: string): string {
    return path.relative(this.root, absolute).split(path.sep).join('/') || '.';
  }

  read(absolute: string): string {
    if (statSync(absolute).size > MAX_FILE_BYTES) {
      throw new Error(`File is larger than ${MAX_FILE_BYTES} bytes`);
    }
    return readFileSync(absolute, 'utf8').replace(/^\uFEFF/, '');
  }

  /** Files with one of the extensions, sorted so that reports are reproducible. */
  list(target: string, extensions: readonly string[]): string[] {
    const start = this.resolve(target);
    const matches = (file: string): boolean =>
      extensions.some((ext) => file.endsWith(ext)) && !file.endsWith('.d.ts');
    if (statSync(start).isFile()) {
      if (!matches(start)) {
        throw new Error(`Unsupported file type: ${target} (expected ${extensions.join(' or ')})`);
      }
      return [start];
    }
    const files: string[] = [];
    const visit = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          if (!entry.name.startsWith('.') && !IGNORED_DIRECTORIES.has(entry.name)) visit(full);
        } else if (entry.isFile() && matches(full)) files.push(full);
      }
    };
    visit(start);
    return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  /** Major version of @angular/core, from the closest directory that installs or declares it. */
  angularMajor(file: string): number | undefined {
    let directory = path.dirname(file);
    while (this.isInside(directory)) {
      const major = readAngularMajor(directory);
      if (major !== undefined) return major;
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    return undefined;
  }

  private isInside(absolute: string): boolean {
    const relative = path.relative(this.root, absolute);
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  }

  private assertInside(absolute: string, target: string): void {
    if (!this.isInside(absolute)) {
      throw new Error(`Path is outside the allowed root (${this.root}): ${target}`);
    }
  }
}

function readAngularMajor(directory: string): number | undefined {
  const read = (...segments: string[]): string => {
    try {
      return readFileSync(path.join(directory, ...segments), 'utf8');
    } catch {
      return ''; // Missing files are the normal case.
    }
  };
  const parse = (text: string): Record<string, unknown> => {
    try {
      return JSON.parse(text) ?? {};
    } catch {
      return {};
    }
  };
  const installed = parse(read('node_modules', '@angular', 'core', 'package.json'))['version'];
  const manifest = parse(read('package.json'));
  const declared = ['dependencies', 'peerDependencies', 'devDependencies'].map(
    (section) => (manifest[section] as Record<string, unknown> | undefined)?.['@angular/core'],
  );
  // `catalog:` references in package.json are resolved by the pnpm workspace file.
  const catalog = /^\s*['"]?@angular\/core['"]?\s*:\s*['"]?([^'"\s]+)/m.exec(
    read('pnpm-workspace.yaml'),
  )?.[1];
  for (const range of [installed, ...declared, catalog]) {
    // The first number is the lowest major the range allows. Protocols like `catalog:` do not match.
    const major = typeof range === 'string' ? /^[^a-z\d]*(\d+)/i.exec(range)?.[1] : undefined;
    // Monorepos use placeholders such as `0.0.0-NG`; there is no Angular 0.
    if (Number(major) > 0) return Number(major);
  }
  return undefined;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
