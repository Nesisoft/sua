import { useEffect, useState } from 'react';
import {
  TEACHER_VERIF_STATUSES,
  type ApprovalTimeKpiDto,
  type TeacherVerifStatus,
  type VerificationQueueItemDto,
} from '@sua/shared';
import { messageOf } from './App';
import type { SuaAdminApi } from './api';

export function VerificationQueue({
  api,
  onOpen,
}: {
  api: SuaAdminApi;
  onOpen: (teacherId: string) => void;
}) {
  const [items, setItems] = useState<VerificationQueueItemDto[]>([]);
  const [kpi, setKpi] = useState<ApprovalTimeKpiDto | null>(null);
  const [filter, setFilter] = useState<'active' | TeacherVerifStatus>('active');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    const status = filter === 'active' ? undefined : filter;
    Promise.all([api.listQueue(status), api.approvalTimeKpi()])
      .then(([queue, kpiData]) => {
        if (!live) return;
        setItems(queue);
        setKpi(kpiData);
      })
      .catch((err) => live && setError(messageOf(err)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [api, filter]);

  return (
    <>
      <div className="card row spread">
        <div>
          <strong>Approval-time KPI</strong>
          <div className="muted">
            {kpi
              ? `${kpi.sampleSize} approved · avg ${formatDuration(kpi.averageSeconds)} · max ${formatDuration(kpi.maxSeconds)}`
              : '—'}
          </div>
        </div>
        <div className="field" style={{ margin: 0, minWidth: 220 }}>
          <label htmlFor="filter">Filter</label>
          <select
            id="filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value as 'active' | TeacherVerifStatus)}
          >
            <option value="active">Active queue</option>
            {TEACHER_VERIF_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="card">
        {error && <p className="error">{error}</p>}
        {loading ? (
          <p className="muted">Loading…</p>
        ) : items.length === 0 ? (
          <p className="muted">No applications in this view.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Teacher</th>
                <th>Status</th>
                <th>Subjects</th>
                <th>Docs</th>
                <th>Refs</th>
                <th>Submitted</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.teacherId}>
                  <td>
                    {item.fullName ?? '—'}
                    <div className="muted">{item.phoneE164 ?? ''}</div>
                  </td>
                  <td>
                    <span className={`status status-${item.verificationStatus}`}>
                      {item.verificationStatus.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td>{item.subjectCount}</td>
                  <td>{item.documentCount}</td>
                  <td>{item.referenceCount}</td>
                  <td className="muted">
                    {item.submittedAt ? new Date(item.submittedAt).toLocaleString() : '—'}
                  </td>
                  <td>
                    <button className="link" onClick={() => onOpen(item.teacherId)}>
                      Review →
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)}h`;
  return `${(seconds / 86400).toFixed(1)}d`;
}
