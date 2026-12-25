import { Fragment, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { listCategories } from '@/database/repositories/categories';
import { horizonDays, listShortages, type Horizon, type Shortage } from '@/database/repositories/minStock';
import { OTHER_STOCK_KEY, type OtherStockSnapshot, type StockElsewhere } from '@/database/repositories/otherStock';
import { getMeta } from '@/database/meta';
import { getSyncConfig } from '@/services/sync/config';
import { refreshOtherStockNow } from '@/services/sync/engine';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import styles from './ShortagesModal.module.css';

/** "Hay 14 en Uriburu": lo que se puede pedir al otro local. */
export const elsewhereText = (list: StockElsewhere[]) => list.map((e) => `Hay ${e.quantity} en ${e.storeName}`).join(' · ');

const HORIZONS: { value: Horizon; label: string }[] = [
  { value: 0, label: 'Hoy' },
  { value: 1, label: 'Mañana' },
  { value: 3, label: '3 días' },
  { value: 5, label: '5 días' },
];

const shortDay = (d: Date) => d.toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' });
const longDay = (d: Date) => d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric' });

const NO_CATEGORY = 'none';
const CATS_KEY = 'shortages_categories';

/** Las categorías elegidas se recuerdan en este dispositivo: cada proveedor tiene las suyas. */
function loadCats(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(CATS_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function saveCats(cats: Set<string>) {
  try {
    localStorage.setItem(CATS_KEY, JSON.stringify([...cats]));
  } catch {
    // Sin almacenamiento: el filtro vale sólo mientras esté abierta la ventana.
  }
}

/** "jue 3, vie 4 y sáb 5" */
const listDays = (days: Date[], fmt: (d: Date) => string) => {
  const parts = days.map(fmt);
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}`;
};

/**
 * Todo lo que falta para cubrir hoy, mañana, 3 o 5 días: lo que se vendió esos mismos días la semana pasada,
 * lo que hay y la compra sugerida.
 */
/** "recién", "hace 12 min", "hace 3 h" o la fecha. */
function ago(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 2) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return `el ${new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' })}`;
}

export function ShortagesModal({ storeId, storeName, onClose }: { storeId: string; storeName: string; onClose: () => void }) {
  const [horizon, setHorizon] = useState<Horizon>(0);
  const items = useLiveQuery(() => listShortages(storeId, horizon), [storeId, horizon]);
  const categories = useLiveQuery(listCategories, [], []);
  // El stock de los otros locales se pide al abrir (si tiene más de 5 minutos) y con el botón Actualizar.
  const linked = useLiveQuery(async () => (await getSyncConfig()) !== undefined, [], false);
  const otherAt = useLiveQuery(async () => (await getMeta<OtherStockSnapshot>(OTHER_STOCK_KEY))?.at ?? null, [], null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refreshOther = async (maxAgeMs: number) => {
    setRefreshing(true);
    setRefreshFailed(!(await refreshOtherStockNow(maxAgeMs)));
    setRefreshing(false);
  };
  useEffect(() => {
    void refreshOther(5 * 60_000);
  }, []);
  // Vacío = todas las categorías.
  const [cats, setCats] = useState<Set<string>>(loadCats);
  const toggleCat = (id: string | null) => {
    const next = id === null ? new Set<string>() : new Set(cats);
    if (id !== null) {
      if (next.has(id)) next.delete(id);
      else next.add(id);
    }
    setCats(next);
    saveCats(next);
  };
  // Una categoría guardada que después se borró no tiene que esconder todo.
  const valid = new Set([...cats].filter((c) => c === NO_CATEGORY || categories.some((x) => x.id === c)));
  const { days } = horizonDays(horizon);
  const pastDays = days.map((d) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7));
  const list = (items ?? []).filter((i) => valid.size === 0 || valid.has(i.product.category_id ?? NO_CATEGORY));
  const manual = list.some((i) => !i.fromSales);
  const fromOther = list.filter((i) => i.elsewhere.length > 0).length;
  const units = list.reduce((t, i) => t + i.missing, 0);
  // Agrupada por categoría (en orden alfabético, "Sin categoría" al final) para pedir proveedor por proveedor.
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const groups = new Map<string, Shortage[]>();
  for (const s of list) {
    const name = (s.product.category_id && catName.get(s.product.category_id)) || '';
    groups.set(name, [...(groups.get(name) ?? []), s]);
  }
  const grouped = [...groups]
    .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'es')))
    .map(([name, rows]) => ({ name: name || 'Sin categoría', rows: rows.sort((x, y) => x.product.name.localeCompare(y.product.name, 'es')) }));

  return (
    <Modal open wide title={`Lo que falta en ${storeName}`} onClose={onClose} footer={<Button variant="primary" onClick={onClose} data-autofocus>Listo</Button>}>
      {linked && (
        <div className={styles.otherStock}>
          <span className="muted">
            {refreshing ? 'Trayendo el stock de los otros locales…' : refreshFailed ? 'No se pudo traer el stock de los otros locales.' : 'Stock de los otros locales'}
            {!refreshing && otherAt && ` · actualizado ${ago(otherAt)}`}
          </span>
          <Button size="sm" variant="ghost" disabled={refreshing} onClick={() => void refreshOther(0)}>
            Actualizar
          </Button>
        </div>
      )}
      <div className={styles.horizons} role="radiogroup" aria-label="Para cuántos días">
        {HORIZONS.map((h) => (
          <button key={h.value} type="button" role="radio" aria-checked={horizon === h.value} className={horizon === h.value ? styles.horizonOn : styles.horizon} onClick={() => setHorizon(h.value)}>
            {h.label}
          </button>
        ))}
      </div>
      {categories.length > 0 && (
        <div className={styles.cats} role="group" aria-label="Categorías">
          <button type="button" aria-pressed={valid.size === 0} className={valid.size === 0 ? styles.catOn : styles.cat} onClick={() => toggleCat(null)}>
            Todas
          </button>
          {categories.map((c) => (
            <button key={c.id} type="button" aria-pressed={valid.has(c.id)} className={valid.has(c.id) ? styles.catOn : styles.cat} onClick={() => toggleCat(c.id)}>
              {c.name}
            </button>
          ))}
          <button type="button" aria-pressed={valid.has(NO_CATEGORY)} className={valid.has(NO_CATEGORY) ? styles.catOn : styles.cat} onClick={() => toggleCat(NO_CATEGORY)}>
            Sin categoría
          </button>
        </div>
      )}
      <p className={styles.intro}>
        {days.length === 1 ? (
          <>
            Para el <strong>{longDay(days[0]!)}</strong>: lo que vendiste el {longDay(pastDays[0]!)}.
          </>
        ) : (
          <>
            Para <strong>{listDays(days, shortDay)}</strong>: lo que vendiste {listDays(pastDays, shortDay)}.
          </>
        )}{' '}
        Se actualiza solo todos los días.
      </p>
      {list.length > 0 && (
        <p className={styles.summary}>
          Compra sugerida: <strong className="num">{list.length} {list.length === 1 ? 'producto' : 'productos'}</strong>, <strong className="num">{units} {units === 1 ? 'unidad' : 'unidades'}</strong>.
        </p>
      )}
      {fromOther > 0 && (
        <p className={styles.transfer}>
          {fromOther === 1 ? '1 producto que falta acá lo tiene' : `${fromOther} productos que faltan acá los tiene`} otro local: podés pedírselo.
        </p>
      )}
      {items && list.length === 0 ? (
        <p className="muted">{valid.size > 0 ? 'No falta nada de esas categorías para esos días.' : 'No falta nada para esos días.'}</p>
      ) : (
        <div className={styles.wrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Producto</th>
                <th className="num">Debería</th>
                <th className="num">Tiene</th>
                <th className={`num ${styles.twoLines}`}>Compra sugerida</th>
              </tr>
            </thead>
            <tbody>
              {grouped.map((g) => (
                <Fragment key={g.name}>
                  <tr>
                    <td colSpan={4} className={styles.group}>
                      {g.name} <span className={styles.groupCount}>({g.rows.length})</span>
                    </td>
                  </tr>
                  {g.rows.map((s) => (
                <tr key={s.product.id}>
                  <td className={styles.name}>
                    {s.product.name}
                    {!s.fromSales && <span className={styles.mark}> *</span>}
                    {s.elsewhere.length > 0 && <span className={styles.elsewhere}>{elsewhereText(s.elsewhere)}</span>}
                  </td>
                  <td className="num">{s.should}</td>
                  <td className={`num ${s.have <= 0 ? styles.out : ''}`}>{s.have}</td>
                  <td className={`num ${styles.missing}`}>{s.missing}</td>
                </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {manual && <p className={styles.note}>* No se vendió esos días: usa el mínimo cargado en el producto.</p>}
    </Modal>
  );
}
