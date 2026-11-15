import { readFileSync } from 'node:fs';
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

describe('gate screenshots leave task evidence untouched', () => {
  for (const name of ['history', 'stamina-notices', 'tournament', 'inventory', 'seasons', 'profile-card']) {
    it(`${name} has no direct screenshot writes to historical evidence`, () => {
      const source = ts.createSourceFile(`${name}.ts`, readFileSync(`tests/browser/${name}.spec.ts`, 'utf8'), ts.ScriptTarget.Latest, true);
      const unsafe: string[] = [];
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'screenshot') {
          const options = node.arguments[0];
          if (options && ts.isObjectLiteralExpression(options)) for (const prop of options.properties) {
            if (ts.isPropertyAssignment(prop) && prop.name.getText(source) === 'path') {
              const path = prop.initializer.getText(source);
              if (/\.superpowers|\b(?:SHOTS|TASK_28_SHOTS)\b/.test(path)) unsafe.push(path);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      expect(unsafe).toEqual([]);
    });
  }
});
