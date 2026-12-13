import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { db } from '@/database/db';
import { addCashMovement, cashSummary, closeSession, correctCount, setCloseNote, type CashSummary, type CloseResult } from '@/database/repositories/cash';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { CASH_TOLERANCE_CENTS, diffText, withinTolerance } from '@/services/cashDiff';
import { centsToInput, formatMoney, parseMoney } from '@/services/money';
import { PAYMENT_LABELS } from '@/services/payment';
import type { CashSession, Payment } from '@/types/domain';
import styles from './Cash.module.css';

const time = (iso: string) => new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export function useUserNames(): Map<string, string> {
  return useLiveQuery(async () => new Map((await db.users.toArray()).map((u) => [u.id, u.name])), [], new Map());
}

/** Diferencia en verde si cuadra (hasta la tolerancia), en rojo si falta, en amarillo si sobra. */
export function DifferenceBadge({ value }: { value: number | null }) {
  if (value === null) return <Badge tone="neutral">Abierta</Badge>;
  if (value === 0) return <Badge tone="success">Sin diferencia</Badge>;
  if (withinTolerance(value)) return <Badge tone="success">{diffText(value)} · tolerado</Badge>;
  return <Badge tone={value < 0 ? 'danger' : 'warning'}>{diffText(value)}</Badge>;
}

/** Detalle completo de una caja. Sólo lo ve quien tiene `cash.manage`: el cajero cierra a ciegas. */
export function CashDetail({ summary }: { summary: CashSummary }) {
  const names = useUserNames();
  const { session } = summary;
  const name = (id: string | null) => (id ? (names.get(id) ?? 'Usuario borrado') : 'Sin usuario');
  const uncounted = session.closed_at !== null && session.counted_cents === null;
  const diff = session.closed_at && !uncounted ? (session.counted_cents ?? 0) - (session.expected_cents ?? 0) : null;

  return (
    <div className={styles.detail}>
      <dl className={styles.facts}>
        <dt>Abrió</dt>
        <dd>
          {name(session.opened_by)} · {time(session.opened_at)}
        </dd>
        {session.closed_at && (
          <>
            <dt>Cerró</dt>
            <dd>
              {name(session.closed_by)} · {time(session.closed_at)}
            </dd>
          </>
        )}
        <dt>Ventas</dt>
        <dd className="num">
          {formatMoney(summary.total)} · {summary.tickets} {summary.tickets === 1 ? "ticket" : "tickets"}{summary.voided > 0 && ` · ${summary.voided} anuladas`}
        </dd>
        {(Object.entries(summary.byMethod) as [Payment['method'], number][]).map(([method, amount]) => (
          <FactRow key={method} label={PAYMENT_LABELS[method]} value={formatMoney(amount)} />
        ))}
        {summary.returns.count > 0 && <FactRow label={`Devoluciones (${summary.returns.count})`} value={`-${formatMoney(summary.returns.cash)}`} />}
        {summary.withdrawals > 0 && <FactRow label="Retiros" value={`-${formatMoney(summary.withdrawals)}`} />}
        {summary.deposits > 0 && <FactRow label="Ingresos" value={formatMoney(summary.deposits)} />}
        <dt>
          <strong>Efectivo esperado</strong>
        </dt>
        <dd className="num">
          <strong>{formatMoney(session.closed_at ? (session.expected_cents ?? 0) : summary.expected)}</strong>
        </dd>
        {session.closed_at && (
          <>
            <dt>Contado</dt>
            <dd className="num">{uncounted ? 'Sin contar' : formatMoney(session.counted_cents ?? 0)}</dd>
            <dt>Diferencia</dt>
            <dd>{uncounted ? <Badge tone="warning">Sin contar</Badge> : <DifferenceBadge value={diff} />}</dd>
          </>
        )}
      </dl>

      {summary.byUser.length > 1 && (
        <section>
          <h3 className={styles.subtitle}>Ventas por usuario</h3>
          <ul className={styles.list}>
            {summary.byUser.map((u) => (
              <li key={u.userId ?? 'none'}>
                <span>{name(u.userId)}</span>
                <span className="num">
                  {u.tickets} · {formatMoney(u.total)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {summary.movements.length > 0 && (
        <section>
          <h3 className={styles.subtitle}>Retiros e ingresos</h3>
          <MovementList movements={summary.movements} names={names} />
        </section>
      )}
      {session.notes && <p className={`muted ${styles.notes}`}>Nota: {session.notes}</p>}
    </div>
  );
}

function FactRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className={styles.indent}>{label}</dt>
      <dd className="num">{value}</dd>
    </>
  );
}

export function MovementList({ movements, names }: { movements: CashSummary['movements']; names: Map<string, string> }) {
  return (
    <ul className={styles.list}>
      {movements.map((m) => (
        <li key={m.id}>
          <span>
            {m.reason}
            <span className="muted">
              {' '}
              · {m.user_id ? names.get(m.user_id) : ''} {time(m.occurred_at)}
            </span>
          </span>
          <span className="num">
            {m.type === 'withdrawal' ? '-' : '+'}
            {formatMoney(m.amount_cents)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function CashDetailModal({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const summary = useLiveQuery(() => cashSummary(sessionId), [sessionId]);
  if (!summary) return null;
  return (
    <Modal open title={summary.session.closed_at ? 'Caja cerrada' : 'Caja abierta'} onClose={onClose}>
      <CashDetail summary={summary} />
      {summary.session.closed_at && <CorrectCount session={summary.session} />}
    </Modal>
  );
}

/** Si aparece el faltante (o se contó mal), el dueño o un encargado corrige lo contado. Queda anotado. */
function CorrectCount({ session }: { session: CashSession }) {
  const { user, can } = useAuth();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!can('cash.manage')) return null;

  const counted = parseMoney(text);
  const newDiff = counted === null ? null : counted - (session.expected_cents ?? 0);

  const start = () => {
    setText(centsToInput(session.counted_cents ?? 0));
    setReason('');
    setEditing(true);
  };

  const save = async () => {
    if (counted === null) return toast('Ingresá el efectivo contado', 'error');
    setBusy(true);
    try {
      await correctCount(session.id, counted, user?.id ?? null, reason);
      toast('Corte corregido', 'success');
      setEditing(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo corregir', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    return (
      <div className={styles.correct}>
        <Button icon="cash" onClick={start}>
          Corregir contado
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.correct}>
      <Field label="Efectivo contado (corregido)">
        {(id) => <Input id={id} value={text} onChange={(e) => setText(e.target.value)} inputMode="decimal" autoComplete="off" autoFocus />}
      </Field>
      <Field label="Motivo">
        {(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: apareció un billete de $2.000 en el cajón" autoComplete="off" />}
      </Field>
      {newDiff !== null && (
        <p>
          Queda: <DifferenceBadge value={newDiff} />
        </p>
      )}
      <div className={styles.correctActions}>
        <Button onClick={() => setEditing(false)}>Cancelar</Button>
        <Button variant="primary" icon="check" disabled={busy || counted === null || !reason.trim()} onClick={() => void save()}>
          Guardar corrección
        </Button>
      </div>
    </div>
  );
}

/**
 * Cierre con conteo a ciegas: se pide el efectivo contado sin mostrar cuánto debería haber.
 * El cajero sólo ve si hay diferencia; quien tiene `cash.manage` ve los montos.
 */
export function CloseCashModal({
  session,
  onClosed,
  onCancel,
  exitAfter,
  onHandOver,
}: {
  session: CashSession;
  onClosed: () => void;
  onCancel: () => void;
  exitAfter?: boolean;
  /** Sale sin cerrar la caja (como "Dejar turno abierto" de Eleventa): después sólo entran el dueño, los encargados o el mismo cajero. */
  onHandOver?: () => void;
}) {
  const { user, can } = useAuth();
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CloseResult | null>(null);
  const [note, setNote] = useState('');

  // Con diferencia, el cajero puede dejar una nota antes de salir.
  const finish = async () => {
    if (note.trim()) {
      try {
        await setCloseNote(session.id, note);
      } catch {
        toast('No se pudo guardar la nota', 'error');
      }
    }
    onClosed();
  };
  const counted = text.trim() === '' ? null : parseMoney(text);
  const detailed = can('cash.manage');

  const confirm = async () => {
    if (counted === null || busy) return;
    setBusy(true);
    try {
      setResult(await closeSession(session.id, counted, user?.id ?? null));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo cerrar la caja', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <Modal
        open
        title="Caja cerrada"
        onClose={() => void finish()}
        footer={
          <Button variant="primary" onClick={() => void finish()} {...(withinTolerance(result.difference) && { 'data-autofocus': true })}>
            {exitAfter ? 'Salir' : 'Listo'}
          </Button>
        }
      >
        <div className={styles.result}>
          {result.difference === 0 ? (
            <p className={styles.ok}>Caja cerrada. No hay diferencia.</p>
          ) : withinTolerance(result.difference) ? (
            <p className={styles.ok}>Caja cerrada. La diferencia está dentro de la tolerancia de {formatMoney(CASH_TOLERANCE_CENTS)}.</p>
          ) : (
            <>
              <p className={styles.bad}>Tenés una diferencia de caja.</p>
              <Field label="Nota (opcional)" hint="Si sabés por qué pasó, anotalo. Ej.: di mal un vuelto.">
                {(id) => (
                  <Input
                    id={id}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void finish()}
                    maxLength={200}
                    autoComplete="off"
                    data-autofocus
                  />
                )}
              </Field>
            </>
          )}
          {detailed && (
            <dl className={styles.facts}>
              <dt>Esperado</dt>
              <dd className="num">{formatMoney(result.expected)}</dd>
              <dt>Contado</dt>
              <dd className="num">{formatMoney(result.counted)}</dd>
              <dt>Diferencia</dt>
              <dd>
                <DifferenceBadge value={result.difference} />
              </dd>
            </dl>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open
      title="Cerrar caja"
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>Cancelar</Button>
          <Button variant="primary" disabled={counted === null || busy} onClick={() => void confirm()}>
            {busy ? 'Cerrando…' : exitAfter ? 'Cerrar caja y salir' : 'Cerrar caja'}
          </Button>
        </>
      }
    >
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <p>Contá todo el efectivo del cajón y escribí el total.</p>
        <Field label="Efectivo contado">
          {(id) => <Input id={id} prefix="$" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" data-autofocus />}
        </Field>
        <p className="muted">Revisalo bien antes de confirmar: el conteo no se puede repetir.</p>
      </form>
      {onHandOver && (
        <div className={styles.handOver}>
          <Button onClick={onHandOver}>Dejar turno abierto y salir</Button>
          <p className="muted">Sólo vos, un administrador o un encargado van a poder entrar. Lo que se venda mientras tanto suma a tu caja.</p>
        </div>
      )}
    </Modal>
  );
}

export function WithdrawModal({ session, onClose }: { session: CashSession; onClose: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const amount = parseMoney(text);
  const valid = amount !== null && amount > 0 && reason.trim() !== '';

  const save = async () => {
    if (!valid) return;
    try {
      await addCashMovement({ sessionId: session.id, type: 'withdrawal', amount, reason, userId: user?.id ?? null });
      toast(`Retiro de ${formatMoney(amount)} registrado`, 'success');
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'No se pudo registrar el retiro', 'error');
    }
  };

  return (
    <Modal
      open
      title="Retiro de caja"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!valid} onClick={() => void save()}>
            Registrar retiro
          </Button>
        </>
      }
    >
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Monto">
          {(id) => <Input id={id} prefix="$" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" data-autofocus />}
        </Field>
        <Field label="Motivo">
          {(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: pago a proveedor" autoComplete="off" />}
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
