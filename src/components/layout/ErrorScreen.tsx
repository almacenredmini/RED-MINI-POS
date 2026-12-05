import { Component, useEffect, type ReactNode } from 'react';
import { isRouteErrorResponse, useNavigate, useRouteError } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/Card';
import styles from './ErrorScreen.module.css';

const RELOADED_KEY = 'error:reloaded';

/** Después de publicar una versión nueva, una pantalla que todavía no se había abierto puede no encontrar su archivo viejo. */
export const isStaleChunk = (e: unknown) => /dynamically imported module|Importing a module script failed|error loading dynamically|ChunkLoadError/i.test(String((e as Error)?.message ?? e));

const detail = (e: unknown) => {
  if (isRouteErrorResponse(e)) return `${e.status} ${e.statusText}`;
  if (e instanceof Error) return e.message;
  return String(e);
};

function ErrorBody({ error, onHome }: { error: unknown; onHome: () => void }) {
  const stale = isStaleChunk(error);

  // Versión nueva: recarga sola una vez (si vuelve a fallar, queda la pantalla con los botones).
  useEffect(() => {
    if (!stale) return;
    try {
      if (sessionStorage.getItem(RELOADED_KEY)) return;
      sessionStorage.setItem(RELOADED_KEY, '1');
    } catch {
      return;
    }
    location.reload();
  }, [stale]);

  useEffect(() => console.error(error), [error]);

  return (
    <div className={styles.wrap}>
      <EmptyState icon="alert" title={stale ? 'Hay una versión nueva' : 'Algo falló en esta pantalla'}>
        <p>{stale ? 'Recargá para usar la última versión.' : 'Las ventas y los datos guardados no se perdieron. Volvé a Vender o recargá para seguir.'}</p>
        <div className={styles.actions}>
          <Button variant="primary" icon="pos" onClick={onHome}>
            Volver a Vender
          </Button>
          <Button onClick={() => location.reload()}>Recargar</Button>
        </div>
        <details className={styles.detail}>
          <summary>Detalle para soporte</summary>
          <code>{detail(error)}</code>
        </details>
      </EmptyState>
    </div>
  );
}

/** Error dentro de una pantalla: el menú sigue a mano y se puede seguir vendiendo. */
export function RouteError() {
  const error = useRouteError();
  const navigate = useNavigate();
  return <ErrorBody error={error} onHome={() => navigate('/vender')} />;
}

/** Última red: si falla algo fuera de las pantallas (login, arranque), en vez de una página en blanco. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <ErrorBody
        error={this.state.error}
        onHome={() => {
          location.hash = '#/vender';
          location.reload();
        }}
      />
    );
  }
}

/** Si la app arrancó bien, se puede volver a recargar sola la próxima vez que haya una versión nueva. */
export function clearReloadFlag() {
  try {
    sessionStorage.removeItem(RELOADED_KEY);
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}
