import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import type { HeldCart } from '@/database/repositories/heldCarts';
import { formatMoney } from '@/services/money';
import styles from './Pos.module.css';

const time = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });

/** Tickets pendientes de esta caja: cualquier cajero puede retomarlos. */
export function HeldCartsModal({ items, onTake, onClose }: { items: HeldCart[]; onTake: (id: string) => void; onClose: () => void }) {
  return (
    <Modal open title="Tickets pendientes" onClose={onClose} footer={<Button onClick={onClose}>Cerrar</Button>}>
      {items.length === 0 ? (
        <p className="muted">No hay tickets pendientes.</p>
      ) : (
        <ul className={styles.results}>
          {items.map((h, i) => (
            <li key={h.id}>
              <button type="button" className={styles.result} onClick={() => onTake(h.id)} {...(i === 0 && { 'data-autofocus': true })}>
                <span className={styles.resultName}>
                  <strong>{h.cart.lines.map((l) => l.name).slice(0, 3).join(', ')}{h.cart.lines.length > 3 ? '…' : ''}</strong>
                  <span className="muted">
                    {time(h.held_at)} · {h.units} {h.units === 1 ? 'unidad' : 'unidades'}
                    {h.user_name ? ` · lo dejó ${h.user_name}` : ''}
                  </span>
                </span>
                <span className={`${styles.resultPrice} num`}>{formatMoney(h.total_cents)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 && <p className="muted">Tocá un ticket para seguir cobrándolo.</p>}
    </Modal>
  );
}
