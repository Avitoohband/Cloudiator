import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CraterDialog } from '@/features/camp/CraterDialog';
import { SupporterDialog } from '@/features/supporter/SupporterDialog';
import { uiSoundFor } from '@/features/audio/ui-sound';
import { hooks } from '../fixtures/hook-runtime';

// 2.0.9: the camp prop's dialog. Server rendering reads what it shows with React's own hooks; the closing case calls the shared
// dialog through the small hook host, since a server render runs no handlers.
const mode = vi.hoisted(() => ({ runtime: false }));
vi.mock('react', async original => {
  const real = await original<typeof import('react')>();
  const { api } = (await import('../fixtures/hook-runtime')).hooks;
  const pick = <K extends keyof typeof api>(name: K) => ((...args: unknown[]) =>
    ((mode.runtime ? api[name] : real[name]) as unknown as (...a: unknown[]) => unknown)(...args));
  return { ...real, useId: pick('useId'), useRef: pick('useRef'), useLayoutEffect: pick('useLayoutEffect') };
});
afterEach(() => { hooks.reset(); mode.runtime = false; });

type Props = { children?: ReactNode; 'data-sound'?: string; href?: string; ref?: { current: unknown }; onClick?(event?: unknown): void; onCancel?(): void; onClose?(): void };
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}

describe('the crater dialog', () => {
  it('it says what fell and offers the reel', () => {
    const html = renderToStaticMarkup(createElement(CraterDialog, { onClose: () => {} }));
    expect(html).toMatch(/<h2[^>]*>Something fell here at night\.<\/h2>/);
    const link = html.match(/<a [^>]*>Watch on YouTube<\/a>/)?.[0] ?? '';
    expect(link).toContain('href="https://youtube.com/shorts/qA04OEKK_hY"');
    expect(link).toContain('target="_blank"');
    expect(link).toContain('rel="noopener noreferrer"');
    // The link names no sound of its own, so it makes the normal click.
    expect(link).not.toContain('data-sound');
    expect(html).toMatch(/<button [^>]*data-sound="cancel"[^>]*>Not now<\/button>/);
  });

  it('Not now and Escape close it', () => {
    const onClose = vi.fn();
    mode.runtime = true;
    hooks.start();
    const rendered = SupporterDialog({ open: true, title: 'Title', children: null, onClose });
    const all = elements(rendered);
    const notNow = all.find(e => e.type === 'button')!;
    expect(notNow.props.children).toBe('Not now');
    notNow.props.onClick!();
    expect(onClose).toHaveBeenCalledTimes(1);
    // Escape reaches the native dialog as its cancel event.
    all.find(e => e.type === 'dialog')!.props.onCancel!();
    expect(onClose).toHaveBeenCalledTimes(2);
    // And the crater dialog hands its own close to the shared one.
    const own = vi.fn();
    expect((CraterDialog({ onClose: own }) as ReactElement<Props>).props.onClose).toBe(own);
  });

  it('the link opens the reel and closes the dialog', () => {
    const onClose = vi.fn(), preventDefault = vi.fn();
    mode.runtime = true;
    hooks.start();
    const all = elements(SupporterDialog({ open: true, title: 'Title', children: null, onClose, link: { href: 'https://example.invalid/', label: 'Watch' } }));
    const native = all.find(e => e.type === 'dialog')!;
    const element = { open: true, close() { this.open = false; } };
    native.props.ref!.current = element;
    all.find(e => e.type === 'a')!.props.onClick!({ preventDefault });
    expect(element.open).toBe(false);
    // The browser still follows the link: its default action is left alone, and the link is still on the page when the click ends
    // (the owner hears of the close from the dialog's own later event, and only then takes the dialog away).
    expect(preventDefault).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    native.props.onClose!();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a link in a shared dialog sounds as a press', () => {
    const link = { closest: () => null, getAttribute: () => null, matches: () => false } as unknown as Element;
    expect(uiSoundFor(link)).toBe('ui-click');
  });
});
