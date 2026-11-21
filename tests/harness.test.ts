import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import './browser/fixtures';

// Capture the real shared fixture registration, then execute its init scripts in a storage-only window.
// No Playwright runner, browser or server is started by these fixture tests.
const shared = vi.hoisted(() => ({ definitions: {} as Record<string, unknown> }));
vi.mock('@playwright/test', () => ({ test: { extend: (definitions: Record<string, unknown>) => { shared.definitions = definitions; return {}; } }, expect: {} }));

// Task 23.6. (1) The production gate fails on any Content-Security-Policy violation: every browser spec takes `test` from
// tests/browser/fixtures.ts, whose automatic fixture listens for violations, so a new spec cannot bypass the listener.
// (2) Gate output is pristine (C23): the suites the gate runs print nothing of their own. A measurement a suite records is
// printed only behind the explicit CLOUDIATOR_MEASUREMENTS=1 switch (tests/fixtures/measurements.ts).

const files = (directory: string, pattern: RegExp): string[] => readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? files(join(directory, entry.name), pattern) : pattern.test(entry.name) ? [join(directory, entry.name).replace(/\\/g, '/')] : []);

describe('the CSP listener', () => {
  it('is the test of every browser spec', () => {
    const specs = files('tests/browser', /\.spec\.ts$/);
    expect(specs.length).toBeGreaterThan(20);
    const bypassing = specs.filter(spec => /from '@playwright\/test'/.test(readFileSync(spec, 'utf8')));
    expect(bypassing).toEqual([]);
    const listening = specs.filter(spec => /import \{[^}]*\btest\b[^}]*\} from '\.\/fixtures'/.test(readFileSync(spec, 'utf8')));
    expect(listening).toEqual(specs);
  });
});

describe('gate output', () => {
  it('has no console output of the suites themselves', () => {
    const suites = [...files('tests/db', /\.ts$/), ...files('tests/browser', /\.ts$/), ...files('tests/fixtures', /\.ts$/), 'tests/performance/harness.ts']
      .filter(file => file !== 'tests/fixtures/measurements.ts');
    const printing = suites.flatMap(file => readFileSync(file, 'utf8').split('\n').map((line, at) => [file, at + 1, line] as const)
      .filter(([, , line]) => /\bconsole\.(log|info|debug|warn|error|table|dir|trace)\s*\(/.test(line)).map(([file, line]) => `${file}:${line}`));
    expect(printing).toEqual([]);
  });
});

describe('host network faults (C21 triage)', () => {
  it('names only the errors of the host\'s network stack, never a request a test aborts or a server refuses', async () => {
    const { isHostFault } = await import('./browser/host-faults.ts');
    for (const text of ['net::ERR_NO_BUFFER_SPACE', 'net::ERR_INSUFFICIENT_RESOURCES', 'net::ERR_ADDRESS_IN_USE']) expect(isHostFault(text), text).toBe(true);
    // route.abort() and refused or reset connections are product-visible failures a test may cause or expect.
    for (const text of ['net::ERR_FAILED', 'net::ERR_ABORTED', 'net::ERR_CONNECTION_REFUSED', 'net::ERR_CONNECTION_RESET', 'net::ERR_NAME_NOT_RESOLVED',
      'net::ERR_BLOCKED_BY_CLIENT', '', undefined, null]) expect(isHostFault(text), String(text)).toBe(false);
  });

  it('are named on a failed test by the browser fixture', () => {
    const fixture = readFileSync('tests/browser/fixtures.ts', 'utf8');
    expect(fixture).toMatch(/import \{[^}]*\bisHostFault\b[^}]*\} from '\.\/host-faults'/);
    expect(fixture).toContain("on('requestfailed'");
    expect(fixture).toContain('HOST_FAULT_MARKER');
  });
});

describe('the menu layout fixture (menus 2.0)', () => {
  const key = 'cloudiator.menu.v1';
  function storageWindow() {
    class Storage {
      data = new Map<string, string>();
      getItem(name: string) { return this.data.get(name) ?? null; }
      setItem(name: string, value: string) { this.data.set(name, String(value)); }
    }
    const storage = new Storage();
    return { storage, vm: createContext({ Storage, localStorage: storage, sessionStorage: new Storage() }) };
  }
  async function seed(menuPrefs: unknown, vm: ReturnType<typeof createContext>) {
    const registered = shared.definitions.menuPreferenceStorage as [((args: unknown, use: () => Promise<void>) => Promise<void>), { auto: boolean }] | undefined;
    expect(registered, 'the automatic menu preference fixture').toBeDefined();
    expect(registered![1].auto).toBe(true);
    let scripts = 0;
    await registered![0]({ menuPrefs, context: { addInitScript: async (run: (arg: unknown) => void, arg: unknown) => {
      scripts++; vm.argument = arg; runInContext(`(${run.toString()})(argument)`, vm);
    } } }, async () => {});
    return scripts;
  }

  it('keeps existing browser cases on Pages and Large, merging case preferences in either init-script order (menus 2.0)', async () => {
    const option = shared.definitions.menuPrefs as [unknown, { option: boolean }] | undefined;
    expect(option).toEqual([{ lists: 'pages', size: 'large' }, { option: true }]);
    for (const caseFirst of [true, false]) {
      const { storage, vm } = storageWindow();
      const casePrefs = () => storage.setItem(key, '{"pinned":true,"place":"right"}');
      if (caseFirst) casePrefs();
      await seed(option![0], vm);
      if (!caseFirst) casePrefs();
      expect(JSON.parse(storage.getItem(key)!)).toEqual({ pinned: true, place: 'right', lists: 'pages', size: 'large' });
    }
  });

  it('writes nothing for a case testing the defaults with menuPrefs null (menus 2.0)', async () => {
    const { storage, vm } = storageWindow();
    expect(await seed(null, vm)).toBe(0);
    expect(storage.getItem(key)).toBeNull();
  });

  it('uses a case\'s list and size choices and leaves other storage alone (menus 2.0)', async () => {
    const { storage, vm } = storageWindow();
    storage.setItem('other', 'untouched');
    await seed({ lists: 'scroll', size: 'small' }, vm);
    expect(JSON.parse(storage.getItem(key)!)).toEqual({ lists: 'scroll', size: 'small' });
    storage.setItem(key, '{"pinned":false,"lists":"pages","size":"medium"}');
    expect(JSON.parse(storage.getItem(key)!)).toEqual({ pinned: false, lists: 'pages', size: 'medium' });
    storage.setItem('other', 'later');
    expect(storage.getItem('other')).toBe('later');
    runInContext(`sessionStorage.setItem('${key}', 'session-only')`, vm);
    expect(runInContext(`sessionStorage.getItem('${key}')`, vm)).toBe('session-only');
  });
});
