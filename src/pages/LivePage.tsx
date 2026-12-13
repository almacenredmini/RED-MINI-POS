import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentStore, useDevice } from '@/contexts/DeviceContext';
import { closeSessionRemotely } from '@/database/repositories/cash';
import { liveFeed } from '@/database/repositories/live';
import { CashDetailModal, useUserNames } from '@/components/cash/CashModals';
import { SyncIndicator } from '@/components/layout/SyncIndicator';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Card, EmptyState } from '@/components/ui/Card';
import { Select } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { formatMoney } from '@/services/money';
import { PAYMENT_LABELS } from '@/services/payment';
import styles from './LivePage.module.css';

const hour = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });

/**
 * Lo que se está vendiendo ahora: las cajas abiertas y los últimos tickets de hoy.
 * Se actualiza solo cada vez que la sincronización trae ventas nuevas (unos 10 segundos).
 */
export function LivePage() {
  const store = useCurrentStore();
  const { stores } = useDevice();
  const { user, canSwitchStore } = useAuth();
  // Cerrar una caja ajena es sólo del dueño.
  const isOwner = user?.role === 'owner';
  const [closing, setClosing] = useState<{ id: string; who: string; expected: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmClose = async () => {
    if (!closing) return;
    setBusy(true);
    setError(null);
    try {
      await closeSessionRemotely(closing.id, user?.id ?? null);
      setClosing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cerrar la caja');
    } finally {
      setBusy(false);
    }
  };
  const names = useUserNames();
  // El dueño arranca viendo los dos locales; un encargado, el suyo.
  const [storeId, setStoreId] = useState(canSwitchStore ? '' : store.id);
  const [openId, setOpenId] = useState<string | null>(null);
  const feed = useLiveQuery(() => liveFeed(storeId || null), [storeId]);

  const name = (id: string | null) => (id ? (names.get(id) ?? 'Usuario borrado') : 'Sin usuario');
  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? '';
  const allStores = !storeId && stores.length > 1;

  return (
    <>
      <PageHeader title="En vivo" subtitle="Se actualiza solo, unos segundos después de cada venta" actions={<SyncIndicator />} />

      {canSwitchStore && stores.length > 1 && (
        <div className={styles.filters}>
          <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="Sucursal">
            <option value="">Todas las sucursales</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      {!feed ? (
        <p className="muted">Cargando…</p>
      ) : (
        <>
          <h2 className={styles.section}>Cajas abiertas ({feed.cashes.length})</h2>
          {feed.cashes.length === 0 ? (
            <p className="muted">No hay ninguna caja abierta ahora.</p>
          ) : (
            <div className={styles.cashes}>
              {feed.cashes.map((c) => (
                <div key={c.session.id} className={styles.cashBox}>
                <button type="button" className={styles.cash} onClick={() => setOpenId(c.session.id)}>
                  <span className={styles.cashTop}>
                    <strong>{name(c.session.opened_by)}</strong>
                    <Badge tone="success" dot>
                      {allStores ? storeName(c.session.store_id) : 'Abierta'}
                    </Badge>
                  </span>
                  <span className={`${styles.cashTotal} num`}>{formatMoney(c.total)}</span>
                  <span className="muted num">
                    {c.tickets} {c.tickets === 1 ? 'ticket' : 'tickets'} · desde {hour(c.session.opened_at)}
                  </span>
                  <span className="muted num">Efectivo en caja {formatMoney(c.expected)}</span>
                </button>
                  {isOwner && (
                    <Button size="sm" variant="ghost" onClick={() => { setError(null); setClosing({ id: c.session.id, who: name(c.session.opened_by), expected: c.expected }); }}>
                      Cerrar caja
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}

          <Card title="Últimos tickets de hoy" className={styles.tickets}>
            {feed.tickets.length === 0 ? (
              <EmptyState icon="pos" title="Todavía no hay ventas hoy" />
            ) : (
              <ul className={styles.list}>
                {feed.tickets.map(({ sale, items, methods }) => {
                  const voided = sale.status !== 'completed';
                  return (
                    <li key={sale.id} className={voided ? styles.voided : undefined}>
                      <span className={`${styles.time} num`}>{hour(sale.occurred_at)}</span>
                      <span className={styles.body}>
                        <span className={styles.who}>
                          <span className={`${styles.whoTime} num`}>{hour(sale.occurred_at)}</span>
                          {name(sale.user_id)}
                          {allStores && <span className="muted"> · {storeName(sale.store_id)}</span>}
                          {voided && <Badge tone="danger">Anulado</Badge>}
                        </span>
                        <span className={styles.items}>{items.join(', ')}</span>
                      </span>
                      <span className={styles.amount}>
                        <strong className="num">{formatMoney(sale.total_cents)}</strong>
                        <span className="muted">{methods.map((m) => PAYMENT_LABELS[m]).join(' + ')}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}

      {openId && <CashDetailModal sessionId={openId} onClose={() => setOpenId(null)} />}
      {closing && (
        <Modal
          open
          title={`Cerrar la caja de ${closing.who}`}
          onClose={() => !busy && setClosing(null)}
          footer={
            <>
              <Button onClick={() => setClosing(null)} disabled={busy} data-autofocus>
                No cerrar
              </Button>
              <Button variant="danger" onClick={() => void confirmClose()} disabled={busy}>
                Cerrar caja
              </Button>
            </>
          }
        >
          <p>
            Tiene que haber <strong className="num">{formatMoney(closing.expected)}</strong> en efectivo.
          </p>
          <p className="muted">
            Nadie cuenta el efectivo: queda como "sin contar" y lo podés cargar después desde Corte. En ese dispositivo la próxima venta abre una caja nueva.
          </p>
          {error && <p className={styles.error} role="alert">{error}</p>}
        </Modal>
      )}
    </>
  );
}
