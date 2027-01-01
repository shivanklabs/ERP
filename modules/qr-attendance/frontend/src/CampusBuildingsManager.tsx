import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  DialogModal,
  EmptyState,
  FormField,
  InlineNotice,
  SectionBlock,
  StatusBadge,
  UndoToast,
} from '../../../../shared/components/src';
import type { CampusBuildingDto } from '../../shared/types';
import { captureBrowserGps, qrApiRequest } from './qrClient';

/**
 * Purpose: Admin UI to manage campus building GPS coordinates used as BUILDING_FIXED geofence fallback when indoor teacher GPS exceeds 25m accuracy.
 * Inputs: Optional csrf token string and onToast callback.
 * Outputs: Swiss Academic table + Add/Edit DialogModal.
 * Side Effects: Reads/creates/updates/archives CampusBuilding documents via /api/attendance/buildings.
 */
export function CampusBuildingsManager({
  csrf,
  onToast,
}: {
  csrf?: string;
  onToast?: (msg: string) => void;
}) {
  const [buildings, setBuildings] = useState<CampusBuildingDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CampusBuildingDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [undoBuilding, setUndoBuilding] = useState<{ id: string; code: string; expiresAt: number } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [radius, setRadius] = useState('50');
  const [roomPrefixes, setRoomPrefixes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await qrApiRequest<{ items: CampusBuildingDto[] }>('/attendance/buildings?includeInactive=true');
      setBuildings(data.items);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load campus buildings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setCode('');
    setName('');
    setLat('');
    setLng('');
    setRadius('50');
    setRoomPrefixes('');
    setOpen(true);
  }

  function openEdit(b: CampusBuildingDto) {
    setEditing(b);
    setCode(b.code);
    setName(b.name);
    setLat(String(b.lat));
    setLng(String(b.lng));
    setRadius(String(b.defaultRadiusMeters));
    setRoomPrefixes(b.roomPrefixes.join(', '));
    setOpen(true);
  }

  async function fillMyGps() {
    setGpsBusy(true);
    const snap = await captureBrowserGps(8000);
    setGpsBusy(false);
    if (!snap) {
      setError('Could not read GPS location. Allow location permission or enter coordinates manually.');
      return;
    }
    setLat(snap.lat.toFixed(6));
    setLng(snap.lng.toFixed(6));
    onToast?.(`Captured GPS (±${Math.round(snap.accuracy)}m).`);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        lat: Number(lat),
        lng: Number(lng),
        defaultRadiusMeters: Number(radius),
        roomPrefixes: roomPrefixes.split(',').map((p) => p.trim()).filter(Boolean),
      };
      if (editing) {
        await qrApiRequest(`/attendance/buildings/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }, csrf);
        onToast?.(`Updated building ${editing.code}.`);
      } else {
        await qrApiRequest('/attendance/buildings', {
          method: 'POST',
          body: JSON.stringify({ code: code.trim().toUpperCase(), ...payload }),
        }, csrf);
        onToast?.(`Added building ${code.trim().toUpperCase()}.`);
      }
      setOpen(false);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to save building.');
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(b: CampusBuildingDto) {
    if (archivingId) return;
    setArchivingId(b.id);
    try {
      await qrApiRequest(`/attendance/buildings/${b.id}`, { method: 'DELETE' }, csrf);
      setUndoBuilding({ id: b.id, code: b.code, expiresAt: Date.now() + 10_000 });
      onToast?.(`Deleted ${b.code}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to delete building.');
    } finally {
      setArchivingId(null);
    }
  }

  async function handleUndoBuilding() {
    if (!undoBuilding || undoBusy) return;
    setUndoBusy(true);
    try {
      await qrApiRequest(`/attendance/buildings/${undoBuilding.id}/restore`, { method: 'POST', body: '{}' }, csrf);
      const codeLabel = undoBuilding.code;
      setUndoBuilding(null);
      onToast?.(`Restored ${codeLabel}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to restore building.');
    } finally {
      setUndoBusy(false);
    }
  }

  return (
    <SectionBlock
      title="Campus Buildings (QR Geofence Fallback)"
      caption="Used automatically as BUILDING_FIXED coordinates when a teacher starts a QR session indoors (>25m GPS accuracy)."
      action={<button type="button" className="btn btn-primary" onClick={openCreate}>Add Building</button>}
    >
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
      {loading ? (
        <p style={{ fontSize: 13 }}>Loading building coordinates…</p>
      ) : buildings.length === 0 ? (
        <EmptyState
          title="No campus buildings configured"
          description="Add academic block coordinates so indoor QR sessions still have a fixed geofence reference."
        />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Building Name</th>
                <th>Coordinates (Lat, Lng)</th>
                <th>Default Radius</th>
                <th>Room Prefixes</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {buildings.map((b) => (
                <tr key={b.id}>
                  <td style={{ fontWeight: 600 }}>{b.code}</td>
                  <td>{b.name}</td>
                  <td style={{ fontVariantNumeric: 'tabular-nums' }}>{b.lat.toFixed(6)}, {b.lng.toFixed(6)}</td>
                  <td style={{ fontVariantNumeric: 'tabular-nums' }}>{b.defaultRadiusMeters} m</td>
                  <td>{b.roomPrefixes.join(', ') || '—'}</td>
                  <td><StatusBadge tone={b.status === 'active' ? 'success' : 'neutral'}>{b.status}</StatusBadge></td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button type="button" className="btn btn-light" onClick={() => openEdit(b)} style={{ marginRight: 6 }}>Edit</button>
                    {b.status === 'active' && (
                      <button type="button" className="btn" disabled={archivingId === b.id} onClick={() => void handleArchive(b)}>
                        {archivingId === b.id ? 'Archiving…' : 'Archive'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {open && (
        <DialogModal
          title={editing ? `Edit Building — ${editing.code}` : 'Add Campus Building'}
          onClose={() => setOpen(false)}
        >
        <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 12 }}>
          {!editing && (
            <FormField label="Building Code">
              <input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. CS-BLOCK" required />
            </FormField>
          )}
          <FormField label="Building Name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Computer Science Block" required />
          </FormField>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <FormField label="Latitude">
              <input className="input" type="number" step="any" min={-90} max={90} value={lat} onChange={(e) => setLat(e.target.value)} required />
            </FormField>
            <FormField label="Longitude">
              <input className="input" type="number" step="any" min={-180} max={180} value={lng} onChange={(e) => setLng(e.target.value)} required />
            </FormField>
          </div>
          <div>
            <button type="button" className="btn btn-light" onClick={() => void fillMyGps()} disabled={gpsBusy}>
              {gpsBusy ? 'Reading GPS…' : 'Use My Current GPS'}
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <FormField label="Default Geofence Radius (m)">
              <input className="input" type="number" min={10} max={500} value={radius} onChange={(e) => setRadius(e.target.value)} required />
            </FormField>
            <FormField label="Room Prefixes (comma separated)">
              <input className="input" value={roomPrefixes} onChange={(e) => setRoomPrefixes(e.target.value)} placeholder="CS-, LAB-1" />
            </FormField>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editing ? 'Save Changes' : 'Add Building'}
            </button>
          </div>
        </form>
        </DialogModal>
      )}
      {undoBuilding && (
        <UndoToast
          label={undoBuilding.code}
          expiresAt={undoBuilding.expiresAt}
          busy={undoBusy}
          onUndo={() => void handleUndoBuilding()}
          onExpire={() => setUndoBuilding(null)}
        />
      )}
    </SectionBlock>
  );
}
