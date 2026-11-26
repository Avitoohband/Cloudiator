import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';

type Dependency = { name: string; line: number; canLoadJson: boolean };
const stringValue = (node: ts.Node | undefined) => node && ts.isStringLiteralLike(node) ? node.text : undefined;
const typeOnlyNames = (names: ts.NamedImports | ts.NamedExports) =>
  names.elements.length > 0 && names.elements.every(element => element.isTypeOnly);

function staticJsonAttribute(attributes: ts.ImportAttributes | undefined): boolean {
  return attributes?.token === ts.SyntaxKind.WithKeyword && attributes.elements.some(attribute =>
    attribute.name.text === 'type' && stringValue(attribute.value) === 'json');
}

function objectProperty(node: ts.Expression | undefined, key: string): ts.Expression | undefined {
  if (!node || !ts.isObjectLiteralExpression(node)) return undefined;
  for (const property of node.properties) if (ts.isPropertyAssignment(property)) {
    const name = ts.isIdentifier(property.name) ? property.name.text : stringValue(property.name);
    if (name === key) return property.initializer;
  }
}

function runtimeDependencies(file: string, text: string): Dependency[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const dependencies: Dependency[] = [];
  function add(node: ts.Node | undefined, canLoadJson: boolean) {
    const name = stringValue(node);
    if (name !== undefined && node) {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      dependencies.push({ name, line, canLoadJson });
    }
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause, bindings = clause?.namedBindings;
      if (!clause?.isTypeOnly && (clause?.name || !bindings || !ts.isNamedImports(bindings) || !typeOnlyNames(bindings))) {
        add(node.moduleSpecifier, staticJsonAttribute(node.attributes));
      }
    } else if (ts.isExportDeclaration(node)) {
      const names = node.exportClause;
      if (!node.isTypeOnly && (!names || !ts.isNamedExports(names) || !typeOnlyNames(names))) {
        add(node.moduleSpecifier, staticJsonAttribute(node.attributes));
      }
    } else if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression, true);
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const withAttribute = objectProperty(node.arguments[1], 'with');
        add(node.arguments[0], stringValue(objectProperty(withAttribute, 'type')) === 'json');
      } else if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        add(node.arguments[0], true);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return dependencies;
}

const sourceExtensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const isSource = (file: string) => !/\.d\.[cm]?ts$/.test(file) && sourceExtensions.some(extension => file.endsWith(extension));
const isJson = (file: string) => /\.json(?:[?#].*)?$/i.test(file);

test('browser test runtime imports use Node-compatible JSON attributes', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const configPath = resolve(root, 'tsconfig.json');
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  expect(config.error).toBeUndefined();
  const { options, errors } = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, root, configPath);
  expect(errors).toEqual([]);
  const cache = ts.createModuleResolutionCache(root, ts.sys.useCaseSensitiveFileNames ? name => name : name => name.toLowerCase(), options);
  const browserFiles = ts.sys.readDirectory(resolve(root, 'tests/browser'), sourceExtensions).filter(isSource).map(file => resolve(file));
  const isSpec = (file: string) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(file);
  expect(browserFiles.some(isSpec), 'browser specs must be present for the import check').toBe(true);
  const visited = new Set<string>();
  const problems: string[] = [];

  function walk(file: string, parents: readonly string[]) {
    if (visited.has(file)) return;
    visited.add(file);
    const chain = [...parents, relative(root, file).replaceAll(sep, '/')];
    for (const dependency of runtimeDependencies(file, readFileSync(file, 'utf8'))) {
      const result = ts.resolveModuleName(dependency.name, file, options, ts.sys, cache).resolvedModule;
      if (!dependency.canLoadJson && (isJson(dependency.name) || (result && isJson(result.resolvedFileName)))) {
        problems.push(`${chain.join(' -> ')}:${dependency.line} -> ${dependency.name}`);
      }
      if (!result || result.isExternalLibraryImport || !isSource(result.resolvedFileName)) continue;
      const target = resolve(result.resolvedFileName);
      const fromRoot = relative(root, target);
      if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) continue;
      walk(target, chain);
    }
  }

  // Visit specs first so a violation in a shared helper names the spec that reaches it.
  for (const file of [...browserFiles.filter(isSpec), ...browserFiles.filter(file => !isSpec(file))]) walk(file, []);
  expect(problems, `JSON imports missing with { type: 'json' }:\n${problems.join('\n')}`).toEqual([]);
});
