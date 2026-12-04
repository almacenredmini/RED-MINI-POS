import { useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import styles from './Card.module.css';

export function Card({ title, action, children, className }: { title?: string; action?: ReactNode; children: ReactNode; className?: string | undefined }) {
  return (
    <section className={[styles.card, className].filter(Boolean).join(' ')}>
      {(title || action) && (
        <header className={styles.head}>
          {title && <h2>{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

const readOpen = (key: string, fallback: boolean) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
};

/**
 * Recuadro que se abre y se cierra tocando el título. Cerrado muestra sólo el título y un resumen.
 * Cada dispositivo se acuerda de cómo lo dejaron (`foldId`). El contenido se arma recién al abrirlo.
 */
export function FoldCard({ foldId, title, summary, action, children, className, defaultOpen = false }: { foldId: string; title: string; summary?: ReactNode; action?: ReactNode; children: ReactNode; className?: string | undefined; defaultOpen?: boolean }) {
  const key = `fold:${foldId}`;
  const [open, setOpen] = useState(() => readOpen(key, defaultOpen));
  const toggle = () => {
    setOpen(!open);
    try {
      localStorage.setItem(key, open ? '0' : '1');
    } catch {
      // Sin almacenamiento igual se abre y cierra; sólo no se recuerda.
    }
  };
  return (
    <section className={[styles.card, !open && styles.folded, className].filter(Boolean).join(' ')}>
      <header className={[styles.head, styles.foldHead].join(' ')}>
        <button type="button" className={styles.foldToggle} aria-expanded={open} onClick={toggle}>
          <Icon name="back" size={16} className={[styles.chevron, open && styles.chevronOpen].filter(Boolean).join(' ')} />
          <h2>{title}</h2>
          {summary !== undefined && <span className={`${styles.foldSummary} num`}>{summary}</span>}
        </button>
        {open && action}
      </header>
      {open && children}
    </section>
  );
}

interface StatProps {
  label: string;
  value: ReactNode;
  icon: IconName;
  foot?: ReactNode;
  highlight?: boolean;
}

export function StatCard({ label, value, icon, foot, highlight }: StatProps) {
  return (
    <div className={[styles.stat, highlight && styles.highlight].filter(Boolean).join(' ')}>
      <div className={styles.statTop}>
        <span className={styles.statLabel}>{label}</span>
        <Icon name={icon} size={18} />
      </div>
      {/* Los montos largos (millones) se achican un poco más para que entren enteros. */}
      <div className={[styles.statValue, 'num', typeof value === 'string' && value.length > 12 && styles.long].filter(Boolean).join(' ')} title={typeof value === 'string' ? value : undefined}>
        {value}
      </div>
      {foot && <div className={styles.statFoot}>{foot}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <div className={styles.emptyIcon}>
        <Icon name={icon} size={28} />
      </div>
      <h2>{title}</h2>
      {children && <div className={styles.emptyBody}>{children}</div>}
    </div>
  );
}
