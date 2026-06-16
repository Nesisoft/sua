import { useCallback, useEffect, useState } from 'react';
import { formatMinor, type VerificationDetailDto } from '@sua/shared';
import { messageOf } from './App';
import type { SuaAdminApi } from './api';

export function TeacherDetail({
  api,
  teacherId,
  onBack,
}: {
  api: SuaAdminApi;
  teacherId: string;
  onBack: () => void;
}) {
  const [detail, setDetail] = useState<VerificationDetailDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setDetail(await api.getDetail(teacherId));
  }, [api, teacherId]);

  useEffect(() => {
    let live = true;
    api
      .getDetail(teacherId)
      .then((d) => live && setDetail(d))
      .catch((err) => live && setError(messageOf(err)));
    return () => {
      live = false;
    };
  }, [api, teacherId]);

  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      setError(null);
      try {
        await fn();
        await load();
      } catch (err) {
        setError(messageOf(err));
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  if (!detail) {
    return (
      <div className="card">
        <button className="link" onClick={onBack}>
          ← Back
        </button>
        {error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>}
      </div>
    );
  }

  const status = detail.verificationStatus;
  const canClaim = status === 'documents_submitted';
  const canDecide = status === 'under_review';

  return (
    <>
      <div className="row spread">
        <button className="link" onClick={onBack}>
          ← Back to queue
        </button>
        <span className={`status status-${status}`}>{status.replace(/_/g, ' ')}</span>
      </div>
      {error && <p className="error">{error}</p>}

      <div className="card">
        <div className="row spread">
          <h2 style={{ margin: 0 }}>{detail.fullName ?? 'Unnamed teacher'}</h2>
          <span className="muted">{detail.phoneE164}</span>
        </div>
        <p className="muted">
          {detail.capability.replace(/_/g, ' ')} · {detail.languages.join(', ') || 'no languages'} ·{' '}
          {detail.yearsExperience ?? 0} yrs · area {detail.serviceGeohash5 ?? '—'} (
          {detail.serviceRadiusKm}km)
        </p>
        {detail.bio && <p>{detail.bio}</p>}
        <div>
          {detail.badges.map((b) => (
            <span key={b.badge} className="badge">
              {b.badge.replace(/_/g, ' ')}
            </span>
          ))}
        </div>
        <p className="muted">
          Ghana Card: {detail.hasGhanaCard ? '✓' : '✗ missing'} · KYC consent:{' '}
          {detail.kycConsentGranted ? '✓' : '✗'} · Safety declaration:{' '}
          {detail.safetyDeclarationSigned ? '✓' : '✗'}
        </p>
        {detail.rejectedReason && <p className="error">Reason: {detail.rejectedReason}</p>}
      </div>

      <div className="card">
        <h3>Subjects</h3>
        {detail.subjects.length === 0 ? (
          <p className="muted">No subjects.</p>
        ) : (
          <ul>
            {detail.subjects.map((s) => (
              <li key={s.id}>
                {s.subjectName} ({s.levelCode}) — {s.mode.replace(/_/g, ' ')} —{' '}
                {formatMinor(s.hourlyRateMinor, s.currency)}/hr
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <h3>Documents</h3>
        {detail.documents.length === 0 ? (
          <p className="muted">No documents.</p>
        ) : (
          <table>
            <tbody>
              {detail.documents.map((d) => (
                <tr key={d.id}>
                  <td>{d.docType.replace(/_/g, ' ')}</td>
                  <td>
                    <span className={`status status-${d.status}`}>{d.status}</span>
                    {d.reviewNote && <div className="muted">{d.reviewNote}</div>}
                  </td>
                  <td>
                    {d.downloadUrl && (
                      <a href={d.downloadUrl} target="_blank" rel="noreferrer">
                        View
                      </a>
                    )}
                  </td>
                  <td className="row">
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(() => api.reviewDocument(teacherId, d.id, { status: 'accepted' }))
                      }
                    >
                      Accept
                    </button>
                    <button
                      className="danger"
                      disabled={busy}
                      onClick={() => {
                        const note = window.prompt('Reason for rejecting this document?') ?? undefined;
                        return run(() =>
                          api.reviewDocument(teacherId, d.id, { status: 'rejected', note }),
                        );
                      }}
                    >
                      Reject
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h3>References</h3>
        {detail.references.length === 0 ? (
          <p className="muted">No references.</p>
        ) : (
          <table>
            <tbody>
              {detail.references.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.refName}
                    <div className="muted">
                      {r.relationship} · {r.refPhone}
                    </div>
                  </td>
                  <td>
                    {r.contactedAt ? (
                      <span className="muted">
                        Contacted {new Date(r.contactedAt).toLocaleDateString()}: {r.outcome}
                      </span>
                    ) : (
                      <button
                        disabled={busy}
                        onClick={() => {
                          const outcome = window.prompt('Outcome of the reference call?');
                          if (!outcome) return undefined;
                          return run(() => api.logReferenceContact(teacherId, r.id, { outcome }));
                        }}
                      >
                        Log contact
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <h3>Decision</h3>
        <div className="row">
          <button disabled={busy || !canClaim} onClick={() => run(() => api.claim(teacherId))}>
            Claim for review
          </button>
          <button
            className="primary"
            disabled={busy || !canDecide}
            onClick={() =>
              run(() => api.decide(teacherId, { decision: 'approved', note: 'Approved' }))
            }
          >
            Approve
          </button>
          <button
            disabled={busy || !canDecide}
            onClick={() => {
              const note = window.prompt('What more information is needed?');
              if (!note) return undefined;
              return run(() => api.decide(teacherId, { decision: 'more_info_required', note }));
            }}
          >
            Request more info
          </button>
          <button
            className="danger"
            disabled={busy || !canDecide}
            onClick={() => {
              const note = window.prompt('Reason for rejection?');
              if (!note) return undefined;
              return run(() => api.decide(teacherId, { decision: 'rejected', note }));
            }}
          >
            Reject
          </button>
        </div>
        {!canDecide && !canClaim && (
          <p className="muted">No actions available in the current status.</p>
        )}
      </div>

      <div className="card">
        <h3>Review history</h3>
        {detail.reviews.length === 0 ? (
          <p className="muted">No transitions yet.</p>
        ) : (
          <ul>
            {detail.reviews.map((r) => (
              <li key={r.id}>
                <span className="muted">{new Date(r.createdAt).toLocaleString()}</span> —{' '}
                {r.fromStatus.replace(/_/g, ' ')} → {r.toStatus.replace(/_/g, ' ')}
                {r.note ? `: ${r.note}` : ''}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
