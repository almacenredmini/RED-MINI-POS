import { minStockWindow, type Shortage } from '@/database/repositories/minStock';
import type { StockElsewhere } from '@/database/repositories/otherStock';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import styles from './ShortagesModal.module.css';

/** "Hay 14 en Uriburu": lo que se puede pedir al otro local. */
export const elsewhereText = (list: StockElsewhere[]) => list.map((e) => `Hay ${e.quantity} en ${e.storeName}`).join(' · ');

const longDay = (d: Date) => d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'numeric' });

/** Todo lo que falta: lo que debería tener (lo vendido el mismo día de la semana pasada), lo que tiene y la diferencia. */
export function ShortagesModal({ items, storeName, onClose }: { items: Shortage[]; storeName: string; onClose: () => void }) {
  const { from } = minStockWindow();
  const manual = items.some((i) => !i.fromSales);
  const fromOther = items.filter((i) => i.elsewhere.length > 0).length;

  return (
    <Modal open title={`Lo que falta en ${storeName}`} onClose={onClose} footer={<Button variant="primary" onClick={onClose} data-autofocus>Listo</Button>}>
      <p className={styles.intro}>
        <strong>Debería tener</strong> es lo que vendiste el {longDay(from)}, el mismo día de la semana pasada: lo que se espera vender hoy. Mañana se actualiza solo.
      </p>
      {fromOther > 0 && (
        <p className={styles.transfer}>
          {fromOther === 1 ? '1 producto que falta acá lo tiene' : `${fromOther} productos que faltan acá los tiene`} otro local: podés pedírselo.
        </p>
      )}
      <div className={styles.wrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Producto</th>
              <th className="num">Debería</th>
              <th className="num">Tiene</th>
              <th className="num">Falta</th>
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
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
          </tbody>
        </table>
      </div>
      {manual && <p className={styles.note}>* No se vendió ese día: usa el mínimo cargado en el producto.</p>}
    </Modal>
  );
}
