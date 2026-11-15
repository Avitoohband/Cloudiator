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

function ungatedScreenshots(text: string): string[] {
  const source = ts.createSourceFile('shots.ts', text, ts.ScriptTarget.Latest, true);
  // Bind local names without resolving imports or loading libraries. This also distinguishes shadowed `path` variables.
  const options = { noResolve: true, noLib: true };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => name === source.fileName ? source : undefined;
  const checker = ts.createProgram([source.fileName], options, host).getTypeChecker();
  const resolve = (node: ts.Expression, seen = new Set<ts.Node>()): ts.Expression | undefined => {
    if (seen.has(node)) return undefined;
    seen.add(node);
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return resolve(node.expression, seen);
    if (!ts.isIdentifier(node)) return node;
    const symbol = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
    const declaration = symbol?.declarations?.find(ts.isVariableDeclaration);
    return declaration?.initializer ? resolve(declaration.initializer, seen) : node;
  };
  const member = (node: ts.Expression, name: string): ts.Expression | undefined => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === name) return node.expression;
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === name) return node.expression;
    return undefined;
  };
  // undefined means no path (an in-memory capture), null means options that cannot be proven safe.
  const pathOption = (input: ts.Expression, seen = new Set<ts.Node>()): ts.Expression | null | undefined => {
    const node = resolve(input);
    if (!node || seen.has(node) || !ts.isObjectLiteralExpression(node)) return null;
    seen.add(node);
    let path: ts.Expression | null | undefined;
    for (const prop of node.properties) {
      if (ts.isSpreadAssignment(prop)) {
        const spread = pathOption(prop.expression, new Set(seen));
        if (spread !== undefined) path = spread;
      } else if (ts.isComputedPropertyName(prop.name) && !ts.isStringLiteralLike(prop.name.expression)) path = null;
      else {
        const name = ts.isComputedPropertyName(prop.name) ? prop.name.expression : prop.name;
        if ((ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text === 'path') {
          path = ts.isPropertyAssignment(prop) ? prop.initializer : ts.isShorthandPropertyAssignment(prop) ? prop.name : null;
        }
      }
    }
    return path;
  };
  const outputPath = (input: ts.Expression, seen = new Set<ts.Node>()): boolean => {
    const node = resolve(input);
    if (!node || seen.has(node)) return false;
    seen.add(node);
    if (ts.isConditionalExpression(node)) return outputPath(node.whenTrue, new Set(seen)) && outputPath(node.whenFalse, new Set(seen));
    return ts.isCallExpression(node) && member(node.expression, 'outputPath') !== undefined;
  };
  /** Whether taking this branch requires a truthy TASK_SHOTS, including aliases and short-circuit conditions. */
  const taskCondition = (input: ts.Expression, truthy: boolean, seen = new Set<ts.Node>()): boolean => {
    const node = resolve(input);
    if (!node || seen.has(node)) return false;
    seen.add(node);
    const environment = member(node, 'TASK_SHOTS');
    if (environment?.getText(source) === 'process.env') return truthy;
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) return taskCondition(node.operand, !truthy, seen);
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken || operator === ts.SyntaxKind.BarBarToken) {
        const left = taskCondition(node.left, truthy, new Set(seen)), right = taskCondition(node.right, truthy, new Set(seen));
        return (operator === ts.SyntaxKind.AmpersandAmpersandToken) === truthy ? left || right : left && right;
      }
    }
    return false;
  };
  const exits = (statement: ts.Statement): boolean => ts.isReturnStatement(statement) || ts.isThrowStatement(statement)
    || (ts.isBlock(statement) && statement.statements.length > 0 && exits(statement.statements[statement.statements.length - 1]));
  const taskGated = (node: ts.Node): boolean => {
    for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
      if (ts.isIfStatement(parent) && ((child === parent.thenStatement && taskCondition(parent.expression, true))
        || (child === parent.elseStatement && taskCondition(parent.expression, false)))) return true;
      if (ts.isConditionalExpression(parent) && ((child === parent.whenTrue && taskCondition(parent.condition, true))
        || (child === parent.whenFalse && taskCondition(parent.condition, false)))) return true;
      if (ts.isBinaryExpression(parent) && child === parent.right
        && ((parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && taskCondition(parent.left, true))
          || (parent.operatorToken.kind === ts.SyntaxKind.BarBarToken && taskCondition(parent.left, false)))) return true;
      if (ts.isBlock(parent)) {
        for (const statement of parent.statements) {
          if (statement === child) break;
          if (ts.isIfStatement(statement) && !statement.elseStatement && exits(statement.thenStatement) && taskCondition(statement.expression, false)) return true;
        }
      }
      if (ts.isFunctionLike(parent)) break;
    }
    return false;
  };
  const unsafe: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && member(node.expression, 'screenshot') !== undefined && !taskGated(node)) {
      const options = node.arguments[0];
      const path = options ? pathOption(options) : undefined;
      if (path === null || (path !== undefined && !outputPath(path))) unsafe.push((path ?? options).getText(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return unsafe;
}

it('finds a historical screenshot passed with the shorthand { path } option', () => {
  expect(ungatedScreenshots("const path = '.superpowers/review/old.png'; page.screenshot({ path });")).toHaveLength(1);
});

it('follows local path aliases in ordinary screenshot options', () => {
  expect(ungatedScreenshots("const folder = '.superpowers/review'; const destination = folder + '/old.png'; page.screenshot({ path: destination });")).toHaveLength(1);
});

it('keeps run artifacts and explicitly chosen task folders available, including shorthand paths', () => {
  expect(ungatedScreenshots("const path = info.outputPath('current.png'); page.screenshot({ path });")).toEqual([]);
  expect(ungatedScreenshots("const path = process.env.TASK_SHOTS + '/current.png'; if (process.env.TASK_SHOTS) page.screenshot({ path });")).toEqual([]);
});

it('resolves a shadowed path in its own scope and terminates cyclic aliases', () => {
  expect(ungatedScreenshots("const path = '.superpowers/review/old.png'; function capture() { const path = info.outputPath('current.png'); page.screenshot({ path }); }")).toEqual([]);
  expect(ungatedScreenshots('const path = alias; const alias = path; page.screenshot({ path });')).toHaveLength(1);
});

it.each([
  ['a literal outside any task folder', "page.screenshot({ path: 'review/old.png' });"],
  ['a constant destination', "const destination = 'review/old.png'; page.screenshot({ path: destination });"],
  ['an aliased folder', "const folder = 'review'; const destination = folder + '/old.png'; locator.screenshot({ path: destination });"],
  ['a shorthand destination', "const path = 'review/old.png'; locator.screenshot({ path });"],
  ['an options variable', "const options = { path: '.superpowers/old.png' }; page.screenshot(options);"],
  ['an options alias', "const options = { path: 'review/old.png' }; const alias = options; page.screenshot(alias);"],
  ['spread options', "const options = { path: 'review/old.png' }; page.screenshot({ ...options });"],
  ['a spread overriding a safe destination', "const options = { path: 'review/old.png' }; page.screenshot({ path: info.outputPath('current.png'), ...options });"],
  ['an imported destination', "import { path } from './old-shots'; page.screenshot({ path });"],
  ['imported options', "import { options } from './old-shots'; page.screenshot(options);"],
  ['an ungated task path', "page.screenshot({ path: process.env.TASK_SHOTS + '/old.png' });"],
  ['an unrelated environment gate', "if (process.env.OTHER_SHOTS) page.screenshot({ path: process.env.OTHER_SHOTS + '/old.png' });"],
  ['a task gate with an unconditional alternative', "if (process.env.TASK_SHOTS || true) page.screenshot({ path: 'review/old.png' });"],
  ['a capture on the false branch', "if (process.env.TASK_SHOTS) {} else page.screenshot({ path: 'review/old.png' });"],
  ['a later capture outside a task gate', "if (process.env.TASK_SHOTS) console.log('shots'); page.screenshot({ path: 'review/old.png' });"],
])('flags %s', (_name, source) => {
  expect(ungatedScreenshots(source)).toHaveLength(1);
});

it.each([
  ['an in-memory capture', 'page.screenshot(); locator.screenshot({ animations: "disabled" });'],
  ['an output path alias', "const path = info.outputPath('current.png'); const destination = path; page.screenshot({ path: destination });"],
  ['an options alias with a test output path', "const options = { path: info.outputPath('current.png') }; const alias = options; locator.screenshot(alias);"],
  ['an output path overriding spread options', "import { options } from './options'; page.screenshot({ ...options, path: info.outputPath('current.png') });"],
  ['a direct task gate', "if (process.env.TASK_SHOTS) page.screenshot({ path: 'review/current.png' });"],
  ['a task gate alias', "const folder = process.env.TASK_SHOTS; const enabled = folder; if (enabled) locator.screenshot({ path: folder + '/current.png' });"],
  ['a task gate in a conjunction', "if (process.env.TASK_SHOTS && ready) page.screenshot({ path: 'review/current.png' });"],
  ['a task gate in an expression', "process.env.TASK_SHOTS && page.screenshot({ path: 'review/current.png' });"],
  ['an early return without a task folder', "function shot() { if (!process.env.TASK_SHOTS) return; page.screenshot({ path: 'review/current.png' }); }"],
])('allows %s', (_name, source) => {
  expect(ungatedScreenshots(source)).toEqual([]);
});

describe('gate screenshots leave task evidence untouched', () => {
  const specs = readdirSync('tests/browser', { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.ts')).sort();
  for (const name of specs) {
    it(`${name} writes screenshots only to test output or behind TASK_SHOTS`, () => {
      expect(ungatedScreenshots(readFileSync(join('tests/browser', name), 'utf8'))).toEqual([]);
    });
  }
});
