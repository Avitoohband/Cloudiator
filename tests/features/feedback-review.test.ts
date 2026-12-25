import { describe, expect, it } from 'vitest';
import { feedbackItemOf } from '../../src/features/game-info/feedback-review';

// Patch 1.9 (Task 25, carried from the Task 23b review): the owner's feedback list reads each item defensively. A malformed item is left
// out, but a newer server's `answeredVia` value this client does not know is read as none (null): the item, its text and its answer
// still show, with the plain "Answered" status, rather than vanishing from the list.
const item = (over: Record<string, unknown> = {}) => ({ id: 7, category: 'bug', text: 'The Arena timer shows a wrong number.', details: null, status: 'answered',
  createdAtMs: 1_000, gladiatorName: 'Cassia', answer: 'Thanks, fixed.', answeredAtMs: 2_000, answeredVia: 'owner', suggestion: null, suggestedAtMs: null,
  followUps: [], latestAtMs: 2_000, ...over });
/** 2.0.9 (SQL76): a follow-up as review_feedback returns it. */
const followUp = (over: Record<string, unknown> = {}) => ({ n: 1, text: 'It still shows the wrong number.', createdAtMs: 3_000, answer: null, answeredAtMs: null,
  answeredVia: null, ...over });

describe('feedbackItemOf', () => {
  it('reads an unknown answeredVia as null instead of dropping the item', () => {
    for (const answeredVia of ['claude-direct', 'mcp', '', 7, true, { by: 'owner' }]) {
      expect(feedbackItemOf(item({ answeredVia })), JSON.stringify(answeredVia)).toEqual({ ...item(), answeredVia: null });
    }
  });

  it('keeps the known values, and an absent field (a server before M36) as none', () => {
    expect(feedbackItemOf(item())).toEqual(item());
    expect(feedbackItemOf(item({ answeredVia: 'claude-approved' }))).toEqual(item({ answeredVia: 'claude-approved' }));
    const { answeredVia: _gone, suggestion: _s, suggestedAtMs: _t, followUps: _f, latestAtMs: _l, ...older } = item();
    expect(feedbackItemOf(older)).toEqual(item({ answeredVia: null }));
  });

  it('still leaves out an item whose own fields are malformed', () => {
    for (const bad of [item({ id: 0 }), item({ category: 'rant' }), item({ status: 'archived' }), item({ text: 5 }),
      item({ status: 'new', answer: null, answeredAtMs: null, answeredVia: null, suggestion: 'Hi.', suggestedAtMs: null }),
      item({ status: 'new', answer: null, answeredAtMs: null, answeredVia: null, suggestion: null, suggestedAtMs: 5 })]) {
      expect(feedbackItemOf(bad), JSON.stringify(bad).slice(0, 60)).toBeNull();
    }
  });

  it('feedbackItemOf keeps an escalated item with its thread', () => {
    const answered = followUp({ answer: 'Fixed now.', answeredAtMs: 4_000, answeredVia: 'claude-approved' });
    const escalated = item({ status: 'escalated', followUps: [answered, followUp({ n: 2, createdAtMs: 5_000 })], latestAtMs: 5_000,
      suggestion: 'Looking again.', suggestedAtMs: 6_000 });
    expect(feedbackItemOf(escalated)).toEqual(escalated);
    // An unknown answeredVia on a follow-up reads as none, as on the report.
    expect(feedbackItemOf(item({ followUps: [followUp({ answeredVia: 'claude-direct' })] }))!.followUps).toEqual([followUp()]);
  });

  it('drops a malformed follow-up alone and keeps the report', () => {
    const good = followUp({ n: 2 });
    const { text: _text, ...textless } = followUp();
    for (const bad of [null, textless, followUp({ n: 0 }), followUp({ n: 4 }), followUp({ text: 5 }), followUp({ createdAtMs: '3000' }),
      followUp({ answer: 5 }), followUp({ answeredAtMs: -1 })]) {
      expect(feedbackItemOf(item({ status: 'escalated', followUps: [bad, good] })), JSON.stringify(bad))
        .toEqual(item({ status: 'escalated', followUps: [good] }));
    }
  });

  it('leaves out an item whose thread is not a list, or whose latest time is malformed', () => {
    for (const bad of [item({ followUps: {} }), item({ followUps: 'none' }), item({ followUps: null }),
      item({ latestAtMs: '2000' }), item({ latestAtMs: null })]) {
      expect(feedbackItemOf(bad), JSON.stringify(bad).slice(-80)).toBeNull();
    }
  });
});
