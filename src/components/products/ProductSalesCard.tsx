import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAuth } from '@/contexts/AuthContext';
import { useDevice } from '@/contexts/DeviceContext';
import { productSales, type SaleLine } from '@/database/repositories/productSales';
import { useUserNames } from '@/components/cash/CashModals';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Field';
import styles from './ProductSalesCard.module.css';

const toInputDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) => toInputDate(new Date(Date.now() - n * 86_400_000));
const when = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'numeric', year: '2-digit' });
const whenTime = (iso: string) => new Date(iso).toLocaleString('es-AR', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const qty = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 3 });

const QUICK = [
  { label: '7 días', days: 6 },
  { label: '30 días', days: 29 },
  { label: '90 días', days: 89 },
];

/** Cuánto se vendió del producto en un período y cuántas unidades se llevó cada compra. */
export function ProductSalesCard({ productId }: { productId: string }) {
  const { stores, currentStore } = useDevice();
  const { canSwitchStore } = useAuth();
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(() => toInputDate(new Date()));
  const [storeId, setStoreId] = useState(currentStore?.id ?? '');
  const names = useUserNames();
  const name = (id: string | null) => (id ? (names.get(id) ?? 'Usuario borrado') : 'Sin usuario');
  const saleRow = (t: SaleLine, date: (iso: string) => string) => (
    <li key={t.number}>
      <span className="num">{qty(t.quantity)} u.</span>
      <span className="muted num">
        {date(t.occurred_at)} · {name(t.user_id)} · ticket {t.number}
      </span>
    </li>
  );

  const summary = useLiveQuery(() => {
    const start = new Date(`${from}T00:00:00`).toISOString();
    const end = new Date(new Date(`${to}T00:00:00`).getTime() + 86_400_000).toISOString();
    return productSales(productId, storeId || null, start, end);
  }, [productId, from, to, storeId]);

  const today = toInputDate(new Date());
  const quick = (days: number) => {
    setFrom(daysAgo(days));
    setTo(today);
  };
  const maxBucket = Math.max(1, ...(summary?.buckets.map((b) => b.tickets) ?? []));

  return (
    <Card title="Ventas" className={styles.card}>
      <div className={styles.filters}>
        {QUICK.map((q) => (
          <Button key={q.days} size="sm" variant={from === daysAgo(q.days) && to === today ? 'primary' : 'secondary'} onClick={() => quick(q.days)}>
            {q.label}
          </Button>
        ))}
        <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Desde" />
        <Input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="Hasta" />
        {canSwitchStore && (
          <Select value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="Sucursal">
            <option value="">Todas las sucursales</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      {summary && summary.tickets === 0 ? (
        <p className="muted">No se vendió en esas fechas.</p>
      ) : (
        summary && (
          <>
            <dl className={styles.stats}>
              <div>
                <dt>Unidades vendidas</dt>
                <dd className="num">{qty(summary.units)}</dd>
              </div>
              <div>
                <dt>Compras</dt>
                <dd className="num">{summary.tickets}</dd>
              </div>
              <div>
                <dt>Promedio por compra</dt>
                <dd className="num">{qty(summary.average)}</dd>
              </div>
              <div>
                <dt>Compra más grande</dt>
                <dd className="num">{summary.biggest ? qty(summary.biggest.quantity) : '—'}</dd>
              </div>
            </dl>

            <h3 className={styles.subtitle}>Cuántas unidades se llevó cada compra</h3>
            <ul className={styles.buckets}>
              {summary.buckets.map((b) => (
                <li key={b.label}>
                  <span className={styles.bucketLabel}>{b.label}</span>
                  <span className={styles.bar}>
                    <span style={{ width: `${(b.tickets / maxBucket) * 100}%` }} />
                  </span>
                  <span className="num">
                    {b.tickets} {b.tickets === 1 ? 'compra' : 'compras'}
                  </span>
                </li>
              ))}
            </ul>

            <h3 className={styles.subtitle}>Quién lo vendió</h3>
            <ul className={styles.top}>
              {summary.byUser.map((u) => (
                <li key={u.userId ?? 'none'}>
                  <span>{name(u.userId)}</span>
                  <span className="muted num">
                    {qty(u.units)} u. · {u.tickets} {u.tickets === 1 ? 'compra' : 'compras'}
                  </span>
                </li>
              ))}
            </ul>

            <h3 className={styles.subtitle}>Las compras más grandes</h3>
            <ul className={styles.top}>{summary.top.map((t) => saleRow(t, when))}</ul>

            <h3 className={styles.subtitle}>Últimas ventas</h3>
            <ul className={styles.top}>{summary.latest.map((t) => saleRow(t, whenTime))}</ul>
          </>
        )
      )}
    </Card>
  );
}
