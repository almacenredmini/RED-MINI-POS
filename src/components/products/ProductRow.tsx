import { Link } from 'react-router-dom';
import { useCurrentStore } from '@/contexts/DeviceContext';
import { isActiveIn } from '@/database/repositories/products';
import { Badge } from '@/components/ui/Badge';
import { formatMoney, marginPct } from '@/services/money';
import type { Product } from '@/types/domain';
import styles from './ProductRow.module.css';

interface Props {
  product: Product;
  categoryName: string | undefined;
  stock: number;
  showMargin: boolean;
  minStock: number;
  /** En modo selección la fila marca/desmarca en vez de abrir el producto. */
  selected?: boolean;
  onToggle?: () => void;
}

export function ProductRow({ product: p, categoryName, stock, showMargin, minStock, selected, onToggle }: Props) {
  const store = useCurrentStore();
  const margin = marginPct(p.cost_cents, p.price_cents);
  const low = stock <= minStock;

  const main = (
    <div className={styles.main}>
      <span className={styles.name}>{p.name}</span>
      <span className={styles.meta}>{categoryName ?? 'Sin categoría'}</span>
    </div>
  );
  const cols = (
    <>
      <div className={`${styles.col} ${styles.hideSm} num`}>
        <span className={styles.label}>Margen</span>
        {!showMargin || margin === null ? '—' : `${margin.toFixed(0)}%`}
      </div>
      <div className={`${styles.col} ${styles.hideSm} num`}>
        <span className={styles.label}>Stock</span>
        {p.track_stock === false ? 'Ilimitado' : low ? <Badge tone={stock <= 0 ? 'danger' : 'warning'}>{stock}</Badge> : stock}
      </div>
      <div className={`${styles.price} num`}>
        {formatMoney(p.price_cents)}
        {!isActiveIn(p, store.id) && <Badge>Inactivo</Badge>}
      </div>
    </>
  );

  if (onToggle) {
    return (
      <label className={`${styles.row} ${styles.pickable} ${selected ? styles.selected : ''}`}>
        <span className={styles.lead}>
          <input type="checkbox" className={styles.check} checked={!!selected} onChange={onToggle} />
          {main}
        </span>
        {cols}
      </label>
    );
  }

  return (
    <Link to={`/productos/${p.id}`} className={styles.row}>
      {main}
      {cols}
    </Link>
  );
}
