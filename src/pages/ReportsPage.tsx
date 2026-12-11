import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAuth } from '@/contexts/AuthContext';
import { useDevice } from '@/contexts/DeviceContext';
import { localDay, salesLines, salesReport, stockValue, type Row, type SalesReport } from '@/database/repositories/reports';
import { useToast } from '@/contexts/ToastContext';
import { Button } from '@/components/ui/Button';
import { downloadCsv, pesos, toCsv } from '@/services/csv';
import { BarChart, type Bar } from '@/components/reports/BarChart';
import { SlowMoversCard } from '@/components/reports/SlowMovers';
import { methodLabel, wholesaleReport, type WholesaleReport } from '@/database/repositories/wholesale';
import { formatDuration, listScreenExits } from '@/database/repositories/screenExits';
import { KIND_LABELS, listCartRemovals, removalsByUser } from '@/database/repositories/cartRemovals';
import { Card, FoldCard, StatCard } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Field';
import { PageHeader } from '@/components/ui/PageHeader';
import { formatMoney } from '@/services/money';
import { PAYMENT_LABELS } from '@/services/payment';
import type { Payment, PaymentMethod } from '@/types/domain';
import styles from './ReportsPage.module.css';

type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'lastMonth' | 'custom';

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'today', label: 'Hoy' },
  { value: 'yesterday', label: 'Ayer' },
  { value: '7d', label: 'Últimos 7 días' },
  { value: '30d', label: 'Últimos 30 días' },
  { value: 'month', label: 'Este mes' },
  { value: 'lastMonth', label: 'Mes pasado' },
  { value: 'custom', label: 'Elegir fechas' },
];

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** Rango [desde, hasta) en días locales. */
function presetRange(preset: Preset, from: string, to: string): [Date, Date] {
  const today = startOfDay(new Date());
  switch (preset) {
    case 'today':
      return [today, addDays(today, 1)];
    case 'yesterday':
      return [addDays(today, -1), today];
    case '7d':
      return [addDays(today, -6), addDays(today, 1)];
    case '30d':
      return [addDays(today, -29), addDays(today, 1)];
    case 'month':
      return [new Date(today.getFullYear(), today.getMonth(), 1), addDays(today, 1)];
    case 'lastMonth':
      return [new Date(today.getFullYear(), today.getMonth() - 1, 1), new Date(today.getFullYear(), today.getMonth(), 1)];
    case 'custom': {
      const a = new Date(`${from}T00:00:00`);
      const b = addDays(new Date(`${to}T00:00:00`), 1);
      return a < b ? [a, b] : [b, a];
    }
  }
}

const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1).replace('.', ',')}%` : '—');
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace('.', ','));

export function ReportsPage() {
  const { can, canSwitchStore } = useAuth();
  const { stores, currentStore } = useDevice();
  const showCost = can('products.view_cost');
  const [preset, setPreset] = useState<Preset>('7d');
  const [from, setFrom] = useState(() => localDay(addDays(new Date(), -6)));
  const [to, setTo] = useState(() => localDay(new Date()));
  const [storeId, setStoreId] = useState<string>(currentStore?.id ?? '');
  const [start, end] = presetRange(preset, from, to);
  const scope = storeId || null;
  const toast = useToast();
  const [exporting, setExporting] = useState(false);

  // Una fila por producto vendido: en Excel se puede filtrar y armar tablas dinámicas.
  const exportExcel = async () => {
    setExporting(true);
    try {
      const lines = await salesLines(scope, start.toISOString(), end.toISOString(), (m) => PAYMENT_LABELS[m as PaymentMethod] ?? m);
      if (lines.length === 0) {
        toast('No hay ventas en ese período', 'error');
        return;
      }
      const header = ['Fecha', 'Hora', 'Ticket', 'Sucursal', 'Cajero', 'Medio de pago', 'Categoría', 'Producto', 'Cantidad', 'Precio unitario', 'Descuento', 'Total'];
      if (showCost) header.push('Costo', 'Ganancia');
      const rows = lines.map((l) => {
        const row = [l.date, l.time, l.ticket, l.store, l.user, l.methods, l.category, l.product, l.quantity, pesos(l.unitPrice), pesos(l.discount), pesos(l.total)];
        if (showCost) row.push(pesos(l.cost), pesos(l.total - l.cost));
        return row;
      });
      const place = storeId ? (stores.find((s) => s.id === storeId)?.name ?? 'sucursal') : 'todas';
      downloadCsv(`ventas-${place}-${localDay(start)}-a-${localDay(new Date(end.getTime() - 1))}.csv`.replace(/\s+/g, '-'), toCsv(header, rows));
    } catch {
      toast('No se pudo exportar', 'error');
    } finally {
      setExporting(false);
    }
  };

  const report = useLiveQuery(() => salesReport(scope, start.toISOString(), end.toISOString()), [scope, start.getTime(), end.getTime()]);
  const removals = useLiveQuery(() => listCartRemovals(scope, start.toISOString(), end.toISOString()), [scope, start.getTime(), end.getTime()], []);
  const exits = useLiveQuery(() => listScreenExits(scope, start.toISOString(), end.toISOString()), [scope, start.getTime(), end.getTime()], []);
  const stock = useLiveQuery(() => (showCost ? stockValue(scope) : Promise.resolve([])), [scope, showCost], []);
  // Mayorista no depende del local elegido: son ventas del dueño.
  const wholesale = useLiveQuery(() => wholesaleReport(start.toISOString(), end.toISOString()), [start.getTime(), end.getTime()]);
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);

  return (
    <>
      <PageHeader
        title="Reportes"
        subtitle={storeId ? `Sucursal ${stores.find((s) => s.id === storeId)?.name ?? ''}` : 'Todas las sucursales'}
        actions={
          <Button onClick={() => void exportExcel()} disabled={exporting}>
            {exporting ? 'Exportando…' : 'Exportar a Excel'}
          </Button>
        }
      />

      <div className={styles.filters}>
        <Select value={preset} onChange={(e) => setPreset(e.target.value as Preset)} aria-label="Período">
          {PRESETS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </Select>
        {preset === 'custom' && (
          <>
            <Input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Desde" />
            <Input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} aria-label="Hasta" />
          </>
        )}
        {canSwitchStore && stores.length > 1 && (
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

      {!report ? (
        <p className="muted">Calculando…</p>
      ) : (
        <Report report={report} start={start} days={days} showCost={showCost} allStores={!storeId} />
      )}

      {wholesale && (wholesale.tickets > 0 || can('wholesale.manage')) && <WholesaleCard report={wholesale} showCost={showCost} />}

      <SlowMoversCard storeId={scope} className={styles.block} />

      <FoldCard
        foldId="reports:removals"
        title="Borrado en la caja"
        summary={removals.length === 0 ? 'Nada' : `${formatMoney(removals.reduce((t, r) => t + r.total_cents, 0))} en ${removals.length} ${removals.length === 1 ? 'vez' : 'veces'}`}
        className={styles.block}
      >
        {removals.length === 0 ? (
          <p className="muted">Nadie vació ventas ni quitó productos antes de cobrar en este período.</p>
        ) : (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Cajero</th>
                    <th className="num">Ventas vaciadas</th>
                    <th className={`num ${styles.opt}`}>Productos quitados</th>
                    <th className="num">Monto</th>
                  </tr>
                </thead>
                <tbody>
                  {removalsByUser(removals).map((u) => (
                    <tr key={u.user}>
                      <td>{u.user}</td>
                      <td className="num">{u.clears}</td>
                      <td className={`num ${styles.opt}`}>{u.others}</td>
                      <td className="num">{formatMoney(u.total_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Cuándo</th>
                    <th>Quién</th>
                    {!storeId && <th>Sucursal</th>}
                    <th>Qué</th>
                    <th>Productos</th>
                    <th className="num">Monto</th>
                  </tr>
                </thead>
                <tbody>
                  {removals.slice(0, 200).map((r) => (
                    <tr key={r.id}>
                      <td>{new Date(r.occurred_at).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
                      <td>{r.user_name}</td>
                      {!storeId && <td>{stores.find((s) => s.id === r.store_id)?.name ?? '—'}</td>}
                      <td>
                        {KIND_LABELS[r.kind]}
                        {r.reason && <span className="muted"> · {r.reason}</span>}
                      </td>
                      <td>{r.items.map((i) => `${qty(i.quantity)} × ${i.name}`).join(', ')}</td>
                      <td className="num">{formatMoney(r.total_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <p className="muted">Lo que se sacó de una venta antes de cobrarla. Con la hora exacta podés revisar la cámara: si había un cliente pagando, la venta se cobró y no se registró.</p>
      </FoldCard>

      <FoldCard foldId="reports:exits" title="Salidas de la pantalla de venta" summary={exits.length === 0 ? 'Ninguna' : `${exits.length} ${exits.length === 1 ? 'salida' : 'salidas'}`} className={styles.block}>
        {exits.length === 0 ? (
          <p className="muted">Nadie salió de la pantalla completa en este período.</p>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Cuándo</th>
                  <th>Quién</th>
                  {!storeId && <th>Sucursal</th>}
                  <th className="num">Tiempo afuera</th>
                </tr>
              </thead>
              <tbody>
                {exits.map((e) => (
                  <tr key={e.id}>
                    <td>{new Date(e.left_at).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
                    <td>{e.user_name}</td>
                    {!storeId && <td>{stores.find((s) => s.id === e.store_id)?.name ?? '—'}</td>}
                    <td className="num">{formatDuration(e.seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted">Minimizar, cambiar de programa o salir de pantalla completa, de quienes no tienen permiso para usar la PC libremente.</p>
      </FoldCard>

      {showCost && stock.length > 0 && (
        <FoldCard foldId="reports:stock" title="Stock valorizado (hoy)" summary={`${formatMoney(stock.reduce((t, s) => t + s.cost, 0))} a costo`} className={styles.block}>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Sucursal</th>
                  <th className={`num ${styles.opt}`}>Productos</th>
                  <th className="num">Unidades</th>
                  <th className="num">A costo</th>
                  <th className="num">A precio de venta</th>
                </tr>
              </thead>
              <tbody>
                {stock.map((s) => (
                  <tr key={s.storeId}>
                    <td>
                      {s.storeName}
                      {s.negative > 0 && <span className="muted"> · {s.negative} con stock negativo</span>}
                    </td>
                    <td className={`num ${styles.opt}`}>{s.products}</td>
                    <td className="num">{qty(Math.round(s.units * 1000) / 1000)}</td>
                    <td className="num">{formatMoney(s.cost)}</td>
                    <td className="num">{formatMoney(s.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">No suma los productos con stock negativo ni los que no tienen costo cargado.</p>
        </FoldCard>
      )}
    </>
  );
}

function Report({ report, start, days, showCost, allStores }: { report: SalesReport; start: Date; days: number; showCost: boolean; allStores: boolean }) {
  const profit = report.total - report.cost;
  const dayBars: Bar[] = Array.from({ length: days }, (_, i) => {
    const d = addDays(start, i);
    const key = localDay(d);
    return {
      key,
      label: days > 14 ? String(d.getDate()) : d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' }),
      value: report.byDay.get(key) ?? 0,
      detail: d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }),
    };
  });
  // Sólo las horas en que se vende algo, de la primera a la última.
  const active = report.byHour.map((h, i) => (h.tickets > 0 ? i : -1)).filter((i) => i >= 0);
  const hourBars: Bar[] =
    active.length === 0
      ? []
      : Array.from({ length: active[active.length - 1]! - active[0]! + 1 }, (_, k) => {
          const h = active[0]! + k;
          const row = report.byHour[h]!;
          return { key: String(h), label: `${h}h`, value: row.total, detail: `De ${h} a ${h + 1} h · ${row.tickets} tickets` };
        });

  return (
    <>
      <div className={styles.stats}>
        <StatCard
          label="Ventas"
          value={formatMoney(report.total)}
          icon="pos"
          highlight
          foot={[
            report.voided.count > 0 ? `${report.voided.count} anuladas, ${formatMoney(report.voided.total)}` : 'Sin anuladas',
            report.returns.count > 0 ? `${report.returns.count} ${report.returns.count === 1 ? 'devolución' : 'devoluciones'} (-${formatMoney(report.returns.total)})` : null,
            report.common.count > 0 ? `Sin contar ${report.common.count} productos comunes (${formatMoney(report.common.total)})` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        />
        <StatCard label="Tickets" value={report.tickets} icon="reports" foot={`Promedio ${formatMoney(report.tickets ? Math.round(report.total / report.tickets) : 0)}`} />
        {showCost && <StatCard label="Ganancia bruta" value={formatMoney(profit)} icon="cash" foot={`Margen ${pct(profit, report.total)}`} />}
        <StatCard
          label="Descuentos"
          value={formatMoney(report.discount)}
          icon="minus"
          foot={report.promoDiscount > 0 ? `Por forma de pago ${formatMoney(report.promoDiscount)} · manuales ${formatMoney(report.discount - report.promoDiscount)}` : 'Ya restados de las ventas'}
        />
      </div>

      {/* Los gráficos van a lo ancho; las tablas, en dos columnas que se reparten la altura sin dejar huecos. */}
      <div className={styles.grid}>
        <Card title={days > 1 ? 'Ventas por día' : 'Ventas por horario'}>
          {days > 1 ? (
            <BarChart bars={dayBars} format={formatMoney} labelEvery={days > 14 ? 3 : 1} />
          ) : (
            <BarChart bars={hourBars} format={formatMoney} labelEvery={hourBars.length > 12 ? 2 : 1} />
          )}
        </Card>
        <div className={styles.masonry}>
          {days > 1 && (
            <Card title="Ventas por horario">
              <BarChart bars={hourBars} format={formatMoney} labelEvery={hourBars.length > 12 ? 2 : 1} />
            </Card>
          )}
          <Card title="Por medio de pago">
            <table className={styles.table}>
              <tbody>
                {(Object.entries(report.byMethod) as [Payment['method'], number][])
                  .sort((a, b) => b[1] - a[1])
                  .map(([m, v]) => (
                    <tr key={m}>
                      <td>{PAYMENT_LABELS[m]}</td>
                      <td className="num">{formatMoney(v)}</td>
                      <td className="num muted">{pct(v, report.total + report.common.total)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {report.common.count > 0 && <p className="muted">Incluye lo cobrado por productos comunes ({formatMoney(report.common.total)}), porque es plata que entró a la caja.</p>}
          </Card>
          {allStores && report.byStore.length > 0 && <RankCard foldId="reports:stores" title="Por sucursal" noun={['sucursal', 'sucursales']} rows={report.byStore} count="tickets" showCost={showCost} total={report.total} />}
          <RankCard foldId="reports:users" title="Por cajero" noun={['cajero', 'cajeros']} rows={report.byUser} count="tickets" showCost={showCost} total={report.total} />
          <RankCard foldId="reports:categories" title="Por categoría" noun={['categoría', 'categorías']} rows={report.byCategory} count="quantity" showCost={showCost} total={report.total} />
        </div>
        <RankCard foldId="reports:products" title="Más vendidos" noun={['producto', 'productos']} rows={report.byProduct} count="quantity" showCost={showCost} total={report.total} wide sortable />
      </div>
    </>
  );
}

/** Mayorista: ventas extraordinarias del dueño, aparte y sin local. No están sumadas en Ventas ni en ninguna tabla de arriba. */
function WholesaleCard({ report, showCost }: { report: WholesaleReport; showCost: boolean }) {
  const profit = report.total - report.cost;
  return (
    <FoldCard
      foldId="reports:wholesale"
      title="Ventas extraordinarias · Mayorista"
      summary={report.tickets === 0 ? 'Sin ventas' : `${formatMoney(report.total)} · ${report.tickets} ${report.tickets === 1 ? 'ticket' : 'tickets'}`}
      className={styles.block}
    >
      {report.tickets === 0 ? (
        <p className="muted">No hubo ventas mayoristas en este período.</p>
      ) : (
        <>
          <div className={styles.stats}>
            <StatCard label="Vendido" value={formatMoney(report.total)} icon="truck" foot={`${report.tickets} ${report.tickets === 1 ? 'ticket' : 'tickets'}`} />
            {showCost && <StatCard label="Ganancia" value={formatMoney(profit)} icon="cash" foot={`Margen ${pct(profit, report.total)}`} />}
            <StatCard label="Cobrado" value={formatMoney(report.paid)} icon="check" foot={report.byMethod.map((m) => `${methodLabel(m.method)} ${formatMoney(m.total)}`).join(' · ') || '—'} />
            <StatCard label="Te deben" value={formatMoney(report.pending)} icon="alert" foot={report.pending > 0 ? 'De estos tickets' : 'Todo cobrado'} />
          </div>
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th className={`num ${styles.opt}`}>Tickets</th>
                  <th className="num">Vendido</th>
                  {showCost && <th className="num">Ganancia</th>}
                  <th className="num">Debe</th>
                </tr>
              </thead>
              <tbody>
                {report.byCustomer.map((r) => (
                  <tr key={r.key}>
                    <td className={styles.name}>{r.label}</td>
                    <td className={`num ${styles.opt}`}>{r.tickets}</td>
                    <td className="num">{formatMoney(r.total)}</td>
                    {showCost && <td className="num">{formatMoney(r.total - r.cost)}</td>}
                    <td className="num">{r.pending > 0 ? formatMoney(r.pending) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="muted">No se suman a las ventas de arriba, a la caja ni al stock.</p>
    </FoldCard>
  );
}

type SortKey = 'total' | 'quantity' | 'profit';

/** Filas que se ven antes de tocar "Ver todos". */
const RANK_PREVIEW = 10;

function RankCard({ foldId, title, noun, rows, count, showCost, total, wide, sortable }: { foldId: string; title: string; noun: [string, string]; rows: Row[]; count: 'tickets' | 'quantity'; showCost: boolean; total: number; wide?: boolean; sortable?: boolean }) {
  const [sort, setSort] = useState<SortKey>('total');
  const [all, setAll] = useState(false);
  const sorted = [...rows].sort((a, b) => (sort === 'quantity' ? b.quantity - a.quantity : sort === 'profit' ? b.total - b.cost - (a.total - a.cost) : b.total - a.total));
  const shown = all ? sorted : sorted.slice(0, RANK_PREVIEW);
  const leader = [...rows].sort((a, b) => b.total - a.total)[0];
  const summary = rows.length === 0 ? 'Sin ventas' : `${rows.length} ${rows.length === 1 ? noun[0] : noun[1]} · 1º ${leader!.label}`;

  return (
    <FoldCard
      foldId={foldId}
      title={title}
      summary={summary}
      className={wide ? styles.wide : undefined}
      action={
        sortable && (
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Ordenar por">
            <option value="total">Por ventas</option>
            <option value="quantity">Por cantidad</option>
            {showCost && <option value="profit">Por ganancia</option>}
          </Select>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="muted">Sin ventas en el período.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th />
                <th className="num">{count === 'tickets' ? 'Tickets' : 'Cant.'}</th>
                <th className="num">Ventas</th>
                <th className={`num ${styles.opt}`}>%</th>
                {showCost && <th className="num">Ganancia</th>}
                {showCost && <th className={`num ${styles.opt}`}>Margen</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key}>
                  <td className={styles.name}>{r.label}</td>
                  <td className="num">{count === 'tickets' ? r.tickets : qty(Math.round(r.quantity * 1000) / 1000)}</td>
                  <td className="num">{formatMoney(r.total)}</td>
                  <td className={`num muted ${styles.opt}`}>{pct(r.total, total)}</td>
                  {showCost && <td className="num">{formatMoney(r.total - r.cost)}</td>}
                  {showCost && <td className={`num muted ${styles.opt}`}>{pct(r.total - r.cost, r.total)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > RANK_PREVIEW && (
        <Button size="sm" className={styles.more} onClick={() => setAll(!all)}>
          {all ? `Ver sólo los primeros ${RANK_PREVIEW}` : `Ver todos (${rows.length})`}
        </Button>
      )}
    </FoldCard>
  );
}
