import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import type { OutcomeKind, PaymentOutcome } from '../../supabase/functions/_shared/contracts/payments.ts';

type ClaimRequest = { kind: string; operationId: string; seasonId: string; gladiatorId: string; milestoneId?: string };
type SeasonPaymentOrder = { orderId: string; providerOrderId: string; captureId: string };

export async function command(q: TransactionSql, actorId: string, command: ClaimRequest) {
  const [row] = await q`select public.season_pass_command(${actorId}::uuid,${command.operationId}::uuid,
    ${q.json({ command })}) as result`;
  return row.result;
}

export async function settle(q: TransactionSql, order: SeasonPaymentOrder, kind: OutcomeKind) {
  const fact: PaymentOutcome = { orderId: order.orderId, providerOrderId: order.providerOrderId, captureId: order.captureId,
    environment: 'fake', kind, eventId: null, eventType: null, amountMinor: 499, currency: 'USD' };
  const [row] = await q`select public.apply_payment_outcome(${q.json(fact)}) as result`;
  return row.result;
}

export async function equip(q: TransactionSql, owner: { id: string }, banner: string, pet: string) {
  const operationId = randomUUID();
  const command = { kind: 'set-looks', operationId, banner, pet };
  const [row] = await q`select public.set_looks(${owner.id}::uuid,${operationId}::uuid,${q.json({ command })}) as result`;
  return row.result;
}
