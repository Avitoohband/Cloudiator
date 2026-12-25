// What the stat tooltip says (2.0.9 part 1; the approved mockup's stat tooltips): the name and the figure, what it does, how it adds up,
// what it changes now, the Arena's version where it differs, and the notes. Spans only: the tooltip sits inside a label's row, which may be
// a `dt` or a paragraph, and the whole of it is read as the button's description.
import type { ClassId } from '@contracts/commands';
import type { Rules } from '@domain/types';
import type { PublicBuild } from '../../lib/api/reads';
import { statTips, type StatTip as Tip, type TipGroup, type TipKey, type TipRow } from './stat-breakdown';
import { ATTRIBUTE_KEYS } from './creation-points';
import styles from './stat-tip.module.css';

/** Every tooltip for a build, or null when the rules refuse it (the label then keeps its sentence). */
export function tipsFor(classId: ClassId, build: PublicBuild, rules: Rules, own: boolean): Record<TipKey, Tip> | null {
  try { return statTips({ classId, build, rules, own }).tips; } catch { return null; }
}

/** A total without its exact value in brackets ("46 (45.71)" is "46"): the figure as the card writes it. */
const rounded = (value: string) => value.replace(/ \([^)]*\)/g, '');
const totalOf = (tip: Tip, title: TipGroup['title']) => tip.groups.find(group => group.title === title)?.total?.value;

/**
 * The figure beside the name: the card's own, and the Arena's where the Arena differs. An attribute's is what the class makes of the points,
 * and says so; Aim's says it is before the target (its Arena figure is a larger total, named in its own group).
 */
export function tipFigure(tip: Tip): string {
  const own = rounded(totalOf(tip, 'How it adds up') ?? '');
  if ((ATTRIBUTE_KEYS as readonly string[]).includes(tip.key)) return `${own} effective`;
  const arena = tip.key === 'aim' ? undefined : totalOf(tip, 'Arena and tournaments');
  return arena === undefined ? own : `${own} · Arena ${rounded(arena)}`;
}

function Row({ row, total = false }: { row: TipRow; total?: boolean }) {
  return <span className={total ? `${styles.row} ${styles.total}` : styles.row} data-tip-total={total ? '' : undefined}>
    <span>{row.label}</span>{' '}<span className={styles.value} data-tip-value="">{row.value}</span>{' '}
  </span>;
}

export function StatTip({ tip }: { tip: Tip }) {
  return <>
    <span className={styles.head}><b data-tip-heading="">{tip.heading}</b>{' '}<span>{tipFigure(tip)}</span></span>{' '}
    <span className={styles.line}>{tip.line}</span>{' '}
    {tip.groups.map(group => <span key={group.title} className={styles.group} data-tip-group={group.title}>
      <span className={styles.title}>{group.title}</span>{' '}
      {group.rows.map(row => <Row key={row.label} row={row} />)}
      {group.total && <Row row={group.total} total />}
    </span>)}
    {tip.notes.map(note => <span key={note} className={styles.note}>{note}{' '}</span>)}
  </>;
}
