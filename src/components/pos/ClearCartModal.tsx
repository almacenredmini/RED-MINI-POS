import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { CLEAR_REASONS } from '@/database/repositories/cartRemovals';
import { formatMoney } from '@/services/money';
import styles from './Pos.module.css';

interface Props {
  totalCents: number;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

/** Vaciar una venta pide el motivo: queda registrado con quién, cuándo y por cuánto. */
export function ClearCartModal({ totalCents, onConfirm, onClose }: Props) {
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const isOther = reason === 'Otro';
  const final = isOther ? other.trim() : reason;

  return (
    <Modal
      open
      title="Vaciar la venta"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>No vaciar</Button>
          <Button variant="danger" disabled={!final} onClick={() => final && onConfirm(isOther ? `Otro: ${final}` : final)}>
            Vaciar
          </Button>
        </>
      }
    >
      <div className={styles.discount}>
        <p>
          Se borran productos por <strong>{formatMoney(totalCents)}</strong>. ¿Por qué?
        </p>
        <div className={styles.reasons} role="radiogroup" aria-label="Motivo">
          {CLEAR_REASONS.map((r) => (
            <Button key={r} variant={reason === r ? 'primary' : 'secondary'} role="radio" aria-checked={reason === r} onClick={() => setReason(r)}>
              {r}
            </Button>
          ))}
        </div>
        {isOther && <Field label="Contá qué pasó">{(id) => <Input id={id} value={other} onChange={(e) => setOther(e.target.value)} maxLength={80} autoComplete="off" data-autofocus />}</Field>}
        <p className="muted">Queda registrado con tu nombre y la hora.</p>
      </div>
    </Modal>
  );
}
