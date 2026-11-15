import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ts from 'typescript';
import { join } from 'node:path';
import { captureTaskShot } from '../browser/task-shots';

afterEach(() => vi.unstubAllEnvs());

it('captures nothing unless TASK_SHOTS names a folder', async () => {
  const screenshot = vi.fn();
  vi.stubEnv('TASK_SHOTS', '');
  await captureTaskShot({ screenshot }, 'review.png');
  expect(screenshot).not.toHaveBeenCalled();
});

it('writes opted-in task captures only in the chosen folder', async () => {
  const screenshot = vi.fn().mockResolvedValue(undefined);
  vi.stubEnv('TASK_SHOTS', 'review shots');
  await captureTaskShot({ screenshot }, 'review.png');
  expect(screenshot).toHaveBeenCalledExactlyOnceWith({ path: join('review shots', 'review.png') });
});

it('reports a capture failure when task evidence was requested', async () => {
  vi.stubEnv('TASK_SHOTS', 'review shots');
  await expect(captureTaskShot({ screenshot: async () => { throw new Error('capture failed'); } }, 'review.png')).rejects.toThrow('capture failed');
});

function historicalScreenshots(text: string): string[] {
  const source = ts.createSourceFile('shots.ts', text, ts.ScriptTarget.Latest, true);
  // Bind local names without resolving imports or loading libraries. This also distinguishes shadowed `path` variables.
  const options = { noResolve: true, noLib: true };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => name === source.fileName ? source : undefined;
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker();
  const referencesHistory = (node: ts.Node, seen = new Set<ts.Node>()): boolean => {
    if (seen.has(node)) return false;
    seen.add(node);
    if ((ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) && node.getText(source).includes('.superpowers')) return true;
    if (ts.isIdentifier(node)) {
      const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
      for (const declaration of declarations) {
        if (ts.isVariableDeclaration(declaration) && declaration.initializer && referencesHistory(declaration.initializer, seen)) return true;
      }
    }
    return ts.forEachChild(node, child => referencesHistory(child, seen) || undefined) ?? false;
  };
  const unsafe: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'screenshot') {
      const options = node.arguments[0];
      if (options && ts.isObjectLiteralExpression(options)) for (const prop of options.properties) {
        if (!ts.isPropertyAssignment(prop) && !ts.isShorthandPropertyAssignment(prop)) continue;
        if (ts.isComputedPropertyName(prop.name) || prop.name.text !== 'path') continue;
        let path: ts.Node | undefined;
        if (ts.isPropertyAssignment(prop)) path = prop.initializer;
        else {
          const declarations = checker.getShorthandAssignmentValueSymbol(prop)?.declarations ?? [];
          path = declarations.find(ts.isVariableDeclaration)?.initializer;
        }
        if (path && referencesHistory(path)) unsafe.push(path.getText(source));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return unsafe;
}

it('finds a historical screenshot passed with the shorthand { path } option', () => {
  expect(historicalScreenshots("const path = '.superpowers/review/old.png'; page.screenshot({ path });")).toHaveLength(1);
});

it('follows local path aliases in ordinary screenshot options', () => {
  expect(historicalScreenshots("const folder = '.superpowers/review'; const destination = folder + '/old.png'; page.screenshot({ path: destination });")).toHaveLength(1);
});

it('keeps run artifacts and explicitly chosen task folders available, including shorthand paths', () => {
  expect(historicalScreenshots("const path = info.outputPath('current.png'); page.screenshot({ path });")).toEqual([]);
  expect(historicalScreenshots("const path = process.env.TASK_SHOTS + '/current.png'; if (process.env.TASK_SHOTS) page.screenshot({ path });")).toEqual([]);
});

it('resolves a shadowed path in its own scope and terminates cyclic aliases', () => {
  expect(historicalScreenshots("const path = '.superpowers/review/old.png'; function capture() { const path = info.outputPath('current.png'); page.screenshot({ path }); }")).toEqual([]);
  expect(historicalScreenshots('const path = alias; const alias = path; page.screenshot({ path });')).toEqual([]);
});

describe('gate screenshots leave task evidence untouched', () => {
  const specs = readdirSync('tests/browser', { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.spec.ts')).sort();
  for (const name of specs) {
    it(`${name} has no direct screenshot writes to historical evidence`, () => {
      expect(historicalScreenshots(readFileSync(join('tests/browser', name), 'utf8'))).toEqual([]);
    });
  }
});
