import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useDevice } from '@/contexts/DeviceContext';
import { useToast } from '@/contexts/ToastContext';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { listDevices, setDeviceStatus, type DeviceRow, type DeviceStatus } from '@/services/sync/device';
import styles from './DevicesCard.module.css';

const ago = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 2) return 'recién';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric', year: '2-digit' });
};

function statusBadge(d: DeviceRow) {
  if (d.status === 'disabled') return <Badge tone="warning">Desactivado</Badge>;
  if (d.status === 'wipe') return <Badge tone="danger">Se borra al conectarse</Badge>;
  if (d.status === 'wiped') return <Badge tone="neutral">Bloqueado y borrado</Badge>;
  return <Badge tone="success">Activo</Badge>;
}

interface Pending {
  device: DeviceRow;
  status: DeviceStatus;
}

/** Sólo para el dueño: ver los dispositivos vinculados y desactivarlos o bloquearlos a distancia. */
export function DevicesCard() {
  const { user } = useAuth();
  const { deviceId, stores } = useDevice();
  const toast = useToast();
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setDevices(await listDevices());
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      setError(/404/.test(msg) ? 'Falta correr la migración 0031 en Supabase.' : 'No se pudo traer la lista. Revisá la conexión a Internet.');
    }
  }, []);
  useEffect(() => void load(), [load]);

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await setDeviceStatus(pending.device.id, pending.status, user?.name ?? 'Dueño');
      toast(pending.status === 'active' ? 'Dispositivo activado' : pending.status === 'disabled' ? 'Dispositivo desactivado' : 'Dispositivo bloqueado', 'success');
      setPending(null);
      await load();
    } catch {
      toast('No se pudo cambiar. Revisá la conexión a Internet.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const storeName = (id: string | null) => stores.find((s) => s.id === id)?.name;
  const who = (d: DeviceRow) => d.user_name ?? 'nadie todavía';

  return (
    <Card title="Dispositivos" action={<Button size="sm" variant="ghost" onClick={() => void load()}>Actualizar</Button>}>
      <p className="muted">
        Desactivar: nadie puede entrar y los datos quedan; lo podés volver a activar. Bloquear: se borra todo lo de la app en ese dispositivo apenas tenga Internet, y no se puede deshacer.
      </p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {devices && devices.length === 0 && <p className="muted">Todavía no se anotó ningún dispositivo. Aparecen solos cuando sincronizan.</p>}
      {devices && devices.length > 0 && (
        <ul className={styles.list}>
          {devices.map((d) => {
            const mine = d.id === deviceId;
            const store = storeName(d.store_id);
            return (
              <li key={d.id} className={styles.item}>
                <div className={styles.info}>
                  <strong>
                    {d.label}
                    {mine && <span className={styles.mine}> · este dispositivo</span>}
                  </strong>
                  <span className="muted">
                    {who(d)}
                    {store ? ` · ${store}` : ''} · {ago(d.last_seen_at)}
                  </span>
                  {d.status !== 'active' && d.status_by && (
                    <span className="muted">
                      Por {d.status_by}
                      {d.status_at ? ` · ${ago(d.status_at)}` : ''}
                    </span>
                  )}
                </div>
                <div className={styles.side}>
                  {statusBadge(d)}
                  {!mine && d.status !== 'wiped' && (
                    <div className={styles.buttons}>
                      {d.status === 'active' ? (
                        <Button size="sm" onClick={() => setPending({ device: d, status: 'disabled' })}>
                          Desactivar
                        </Button>
                      ) : (
                        <Button size="sm" onClick={() => setPending({ device: d, status: 'active' })}>
                          {d.status === 'wipe' ? 'Cancelar bloqueo' : 'Activar'}
                        </Button>
                      )}
                      {d.status !== 'wipe' && (
                        <Button size="sm" variant="danger" onClick={() => setPending({ device: d, status: 'wipe' })}>
                          Bloquear
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {pending && (
        <Modal
          open
          title={pending.status === 'wipe' ? 'Bloquear y borrar' : pending.status === 'disabled' ? 'Desactivar dispositivo' : 'Activar dispositivo'}
          onClose={() => !busy && setPending(null)}
          footer={
            <>
              <Button onClick={() => setPending(null)} disabled={busy} data-autofocus>
                Cancelar
              </Button>
              <Button variant={pending.status === 'wipe' ? 'danger' : 'primary'} onClick={() => void confirm()} disabled={busy}>
                {pending.status === 'wipe' ? 'Bloquear y borrar' : pending.status === 'disabled' ? 'Desactivar' : 'Activar'}
              </Button>
            </>
          }
        >
          <p>
            <strong>{pending.device.label}</strong> · último usuario: {who(pending.device)}
          </p>
          {pending.status === 'wipe' && (
            <p>
              Apenas se conecte a Internet, primero sube las ventas que tenga sin mandar y después <strong>borra todos los datos de la app</strong> en ese dispositivo. No se puede deshacer: para volver a usarlo hay que vincularlo de nuevo.
            </p>
          )}
          {pending.status === 'disabled' && <p>Apenas se conecte se cierra la sesión y nadie puede entrar. Los datos quedan y lo podés volver a activar cuando quieras.</p>}
          {pending.status === 'active' && pending.device.status === 'wipe' && <p>Si todavía no se conectó, no se borra nada y sigue funcionando como siempre.</p>}
          {pending.status === 'active' && pending.device.status !== 'wipe' && <p>Se va a poder volver a entrar en cuanto se conecte a Internet.</p>}
        </Modal>
      )}
    </Card>
  );
}
