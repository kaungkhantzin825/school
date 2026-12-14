import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { verificationAPI, paymentAPI, resolveUploadUrl } from '../../services/api';
import { alertSuccess, alertError, alertInfo } from '../../utils/alerts';
import StudentPhoto from '../../components/StudentPhoto';
import { getStoredUser, getToken } from '../../utils/auth';
import { signOut } from '../../utils/session';
import '../../styles/verifier/VerifierDashboard.css';

type Tab = 'dashboard' | 'verified' | 'pending' | 'rejected' | 'billing';

interface Pricing {
  requires_payment: boolean;
  card_available: boolean;
  recent_mmk: number;
  archive_mmk: number;
  recent_from_year: number;
}

interface PaymentRow {
  id: number;
  invoice_no: string;
  kind: 'search' | 'document';
  amount_mmk: number;
  status: 'pending' | 'paid' | 'failed';
  label: string | null;
  created_at: string;
  paid_at: string | null;
  message: string | null;
  log: { id: number; request_ref: string | null; status: string; result: string } | null;
}

interface LogRow {
  id: number;
  request_ref: string | null;
  searched_name: string;
  searched_father_name: string;
  searched_degree: string;
  searched_year: number;
  result: string;
  status: string;
  created_at: string;
  updated_at?: string;
  sla_due_at: string | null;
  /**
   * The verifier's own note, written when the enquiry was raised. It is NOT
   * overwritten when a registrar resolves the request — the registrar's
   * wording goes to `resolution_notes` instead.
   */
  notes?: string | null;
  /** The registrar's decision note: the reason, for a rejected request. */
  resolution_notes?: string | null;
  /** Set when the request was raised by uploading a certificate scan. */
  document_url?: string | null;
  document_name?: string | null;
  verifier_email?: string;
  organization_name?: string;
  university?: { name: string };
  student?: {
    id: number;
    graduate_name: string;
    father_name: string;
    gender: string;
    student_id: string;
    date_of_birth: string;
    nrc_number: string;
    degree: string;
    specialization: string;
    graduation_year: number;
    photo_url?: string | null;
  } | null;
}

const fmtDate = (d?: string) => {
  if (!d) return '—';
  const date = new Date(d);
  if (isNaN(date.getTime())) return d;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

/**
 * Date on one line, clock time beneath — mirrors the "Data Entry Date & Time"
 * presentation on the University Admin panel.
 */
const fmtDateTime = (d?: string | null) => {
  if (!d) return null;
  const date = new Date(d);
  if (isNaN(date.getTime())) return null;
  return {
    date: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
    time: date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true }),
  };
};

/** Stacked date / time cell, shared by the Verified and Pending tables. */
const DateTimeCell = ({ value }: { value?: string | null }) => {
  const dt = fmtDateTime(value);
  if (!dt) return <span className="vd-dt-empty">—</span>;
  return (
    <>
      <div className="vd-dt-date">{dt.date}</div>
      <div className="vd-dt-time">{dt.time}</div>
    </>
  );
};

const formatDegree = (log: LogRow) => {
  const deg = log.student?.degree || log.searched_degree || '';
  const spec = log.student?.specialization;
  if (!spec) return deg;
  if (deg.toLowerCase().includes(spec.toLowerCase())) return deg;
  if (deg.includes('(')) return deg;
  if (deg === 'M.Med.Sc') return `${deg} (${spec})`;
  return `${deg}(${spec})`;
};

/**
 * Rows resolved before `resolution_notes` existed kept the registrar's wording
 * in `notes`. Fall back to it so older rejections still explain themselves.
 */
const rejectionReason = (log: LogRow) => log.resolution_notes || log.notes || null;

const slaStatus = (log: LogRow) => {
  if (!log.sla_due_at) return { label: 'New Request', cls: 'sla-text-new' };
  const now = Date.now();
  const created = new Date(log.created_at).getTime();
  const due = new Date(log.sla_due_at).getTime();
  const hoursSinceSubmit = (now - created) / 3_600_000;
  const daysLeft = Math.ceil((due - now) / 86_400_000);

  if (hoursSinceSubmit < 24) return { label: 'New Request', cls: 'sla-text-new' };
  if (daysLeft <= 1) return { label: `Urgent - ⏱ ${Math.max(daysLeft, 0)} day left`, cls: 'sla-text-urgent' };
  return { label: `In Process - ⏱ ${daysLeft} days left`, cls: 'sla-text-process' };
};

const readStoredUser = () => getStoredUser() || ({} as any);

const VerifierDashboard = () => {
  const navigate = useNavigate();
  const [user] = useState(readStoredUser);

  useEffect(() => {
    if (!getToken() || user?.role !== 'verifier') {
      navigate('/login');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Other pages can deep-link to a tab via router state.
  const location = useLocation();
  const requestedTab = (location.state as { tab?: Tab } | null)?.tab;
  const [tab, setTab] = useState<Tab>(requestedTab ?? 'verified');
  const [verified, setVerified] = useState<LogRow[]>([]);
  const [pending, setPending] = useState<LogRow[]>([]);
  const [rejected, setRejected] = useState<LogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  /** Row shown in the rejection detail modal. */
  const [detailLog, setDetailLog] = useState<LogRow | null>(null);

  /**
   * Row numbering counts up from the oldest request, so a given enquiry keeps
   * the same number as newer ones arrive. The lists come back newest-first, so
   * the top row carries the highest number. Totals come from the paginated
   * response — using the loaded array length would restart the count on page 2.
   */
  const [totals, setTotals] = useState({ verified: 0, pending: 0, rejected: 0 });

  /* ── Direct pay-per-check billing (no credits / top-ups) ── */
  const [pricing, setPricing] = useState<Pricing | null>(null);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [billingLoading, setBillingLoading] = useState(false);

  const rowNumber = (total: number, idx: number) => Math.max(total - idx, 1);

  const fetchVerified = async () => {
    setLoading(true);
    try {
      const res = await verificationAPI.getLogs({ status: 'success' });
      const rows = res.data.data || res.data;
      setVerified(rows);
      setTotals(t => ({ ...t, verified: res.data.total ?? rows.length }));
    } catch {
      setVerified([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchPending = async () => {
    setLoading(true);
    try {
      const res = await verificationAPI.getLogs({ status: 'pending' });
      const rows = res.data.data || res.data;
      setPending(rows);
      setTotals(t => ({ ...t, pending: res.data.total ?? rows.length }));
    } catch {
      setPending([]);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Requests a registrar declined. The server filters on
   * status=failed + request_ref, so instant "not found" searches — which
   * never reached a registrar — are not mixed in here.
   */
  const fetchRejected = async () => {
    setLoading(true);
    try {
      const res = await verificationAPI.getLogs({ rejected: 1 });
      const rows = res.data.data || res.data;
      setRejected(rows);
      setTotals(t => ({ ...t, rejected: res.data.total ?? rows.length }));
    } catch {
      setRejected([]);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Pricing and the caller's own card payments. This is the direct-purchase
   * model: each verification is paid on the gateway's card page, with no
   * prepaid credits to buy or top up.
   */
  const fetchBilling = async () => {
    setBillingLoading(true);
    try {
      const [priceRes, payRes] = await Promise.all([
        paymentAPI.pricing(),
        paymentAPI.mine({ per_page: 50 }),
      ]);
      setPricing(priceRes.data);
      setPayments(payRes.data.data || payRes.data);
    } catch {
      // Keep whatever is already shown; a 401 is handled by the API layer.
    } finally {
      setBillingLoading(false);
    }
  };

  // The Dashboard tab's stat cards need all three counts, so load them once on
  // mount; switching tabs afterwards refreshes just that tab.
  const mounted = useRef(false);

  useEffect(() => {
    fetchVerified();
    fetchPending();
    fetchRejected();
    mounted.current = true;
    if (requestedTab === 'billing') fetchBilling();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mounted.current) return;
    if (tab === 'verified') fetchVerified();
    if (tab === 'pending') fetchPending();
    if (tab === 'rejected') fetchRejected();
    if (tab === 'billing') fetchBilling();
  }, [tab]);

  const handleReview = async (log: LogRow) => {
    setReviewingId(log.id);
    try {
      const res = await verificationAPI.recheck(log.id);
      if (res.data.status === 'success') {
        alertSuccess('Credential Verified!', `${log.searched_name} has now been found in the university records.`);
        fetchPending();
        fetchVerified();
      } else {
        alertInfo('Still Under Review', `The registrar is still checking ${log.request_ref || ('#VR-' + log.id)}. Please check back later.`);
      }
    } catch {
      alertError('Review Failed', 'Could not review this request right now. Please try again.');
    } finally {
      setReviewingId(null);
    }
  };

  // Revokes the token on the server too, not just in this browser.
  const handleLogout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="vd-shell">
      {/* ── Topbar ── */}
      <header className="vd-topbar-wrap">
        <h1 className="vd-topbar-title">VERIFIER SIDE DASHBOARD</h1>
      </header>

      <div className="vd-body">
        {/* ── Sidebar ── */}
        <aside className="vd-sidebar">
          {/* User profile row */}
          <div className="vd-user">
            <div className="vd-avatar-circle">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
            </div>
            <span className="vd-user-name">{user?.name || 'Mr. Smith'}</span>
          </div>

          {/* Navigation Links */}
          <nav className="vd-nav">
            <button
              className={`vd-nav-item ${tab === 'dashboard' ? 'active' : ''}`}
              onClick={() => setTab('dashboard')}
            >
              <span className="vd-nav-icon">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                  <rect x="3" y="3" width="7" height="7" rx="1.5" />
                  <rect x="14" y="3" width="7" height="7" rx="1.5" />
                  <rect x="3" y="14" width="7" height="7" rx="1.5" />
                  <rect x="14" y="14" width="7" height="7" rx="1.5" />
                </svg>
              </span>
              <span>Dashboard</span>
            </button>

            <button
              className={`vd-nav-item ${tab === 'verified' ? 'active' : ''}`}
              onClick={() => setTab('verified')}
            >
              <span className="vd-nav-icon">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <polyline points="9 12 11 14 15 10" />
                </svg>
              </span>
              <span>Verified Records</span>
            </button>

            <button
              className={`vd-nav-item ${tab === 'pending' ? 'active' : ''}`}
              onClick={() => setTab('pending')}
            >
              <span className="vd-nav-icon">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
              </span>
              <span>Pending Requests</span>
            </button>

            <button
              className={`vd-nav-item ${tab === 'rejected' ? 'active' : ''}`}
              onClick={() => setTab('rejected')}
            >
              <span className="vd-nav-icon">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="15" y1="9" x2="9" y2="15" />
                  <line x1="9" y1="9" x2="15" y2="15" />
                </svg>
              </span>
              <span>Reject Record</span>
            </button>

            <button
              className={`vd-nav-item ${tab === 'billing' ? 'active' : ''}`}
              onClick={() => setTab('billing')}
            >
              <span className="vd-nav-icon">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="5" width="20" height="14" rx="2" />
                  <line x1="2" y1="10" x2="22" y2="10" />
                </svg>
              </span>
              <span>Billing &amp; Purchases</span>
            </button>

          </nav>

          <button className="vd-logout-btn" onClick={handleLogout}>
            🚪 Sign Out
          </button>
        </aside>

        {/* ── Main Content Area ── */}
        <main className="vd-main">
          {/* TAB 1: DASHBOARD OVERVIEW */}
          {tab === 'dashboard' && (
            <div className="vd-overview-wrap">
              <div className="vd-overview-stats">
                <div className="vd-stat-card" onClick={() => setTab('verified')} style={{ cursor: 'pointer' }}>
                  <div className="vd-stat-icon stat-green">✅</div>
                  <div>
                    <div className="vd-stat-val">{verified.length}</div>
                    <div className="vd-stat-lbl">Verified Records</div>
                  </div>
                </div>

                <div className="vd-stat-card" onClick={() => setTab('pending')} style={{ cursor: 'pointer' }}>
                  <div className="vd-stat-icon stat-amber">🕒</div>
                  <div>
                    <div className="vd-stat-val">{pending.length}</div>
                    <div className="vd-stat-lbl">Pending Requests</div>
                  </div>
                </div>

                <div className="vd-stat-card" onClick={() => setTab('rejected')} style={{ cursor: 'pointer' }}>
                  <div className="vd-stat-icon stat-red">✕</div>
                  <div>
                    <div className="vd-stat-val">{rejected.length}</div>
                    <div className="vd-stat-lbl">Rejected Requests</div>
                  </div>
                </div>

                <div className="vd-stat-card">
                  <div className="vd-stat-icon stat-blue">🏢</div>
                  <div>
                    <div className="vd-stat-val" style={{ fontSize: '1rem', wordBreak: 'break-all' }}>
                      {user?.email || 'smith@verifier.com'}
                    </div>
                    <div className="vd-stat-lbl">Signed in as Verifier</div>
                  </div>
                </div>
              </div>

              <div className="vd-overview-info">
                <h3>Welcome to your Verifier Portal</h3>
                <p>
                  As an authorized verifying organization, you can access confirmed student credentials via{' '}
                  <strong>Verified Records</strong>, and track degree searches undergoing registrar archival review in{' '}
                  <strong>Pending Requests</strong>.
                </p>
                <div style={{ marginTop: '1rem', display: 'flex', gap: '0.75rem' }}>
                  <button className="vd-btn-primary" onClick={() => setTab('verified')}>
                    View Verified Records →
                  </button>
                  <button className="vd-btn-secondary" onClick={() => setTab('pending')}>
                    View Pending Requests →
                  </button>
                  <button className="vd-btn-secondary" onClick={() => setTab('billing')}>
                    Billing &amp; Purchases →
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: VERIFIED RECORDS (Image 1) */}
          {tab === 'verified' && (
            <div className="vd-table-container">
              <div className="vd-action-bar">
                <button className="vd-refresh-btn" onClick={fetchVerified} disabled={loading}>
                  🔄 {loading ? 'Refreshing...' : 'Refresh Records'}
                </button>
              </div>

              <div className="vd-table-scroll">
                <table className="vd-verified-table">
                  <thead>
                    <tr>
                      <th className="col-no">No.</th>
                      <th className="col-center">Verified Timestamp</th>
                      <th>Photo</th>
                      <th>University Name</th>
                      <th>Graduate Name</th>
                      <th>Gender</th>
                      <th className="col-center">Graduate Reg. Number</th>
                      <th>Date of Birth</th>
                      <th>NRC Number</th>
                      <th>Degree / Specialization</th>
                      <th className="col-center">Graduation Year</th>
                    </tr>
                  </thead>
                  <tbody>
                    {verified.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="vd-empty-cell">
                          No verified records found.
                        </td>
                      </tr>
                    ) : (
                      verified.map((log, idx) => (
                        <tr key={log.id}>
                          <td className="col-no">{rowNumber(totals.verified, idx)}</td>
                          <td className="col-center col-datetime">
                            <DateTimeCell value={log.created_at} />
                          </td>
                          <td>
                            <StudentPhoto
                              photoUrl={log.student?.photo_url}
                              name={log.student?.graduate_name || log.searched_name}
                              size={36}
                            />
                          </td>
                          <td className="col-uni">{log.university?.name || '—'}</td>
                          <td className="col-bold">{log.student?.graduate_name || log.searched_name}</td>
                          <td>{log.student?.gender || '—'}</td>
                          <td className="col-center col-reg">
                            {log.student?.student_id || '—'}
                          </td>
                          <td>{fmtDate(log.student?.date_of_birth)}</td>
                          <td className="col-nrc">{log.student?.nrc_number || '—'}</td>
                          <td>{formatDegree(log)}</td>
                          <td className="col-center col-year">
                            {log.student?.graduation_year || log.searched_year}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: PENDING REQUESTS (Image 2) */}
          {tab === 'pending' && (
            <div className="vd-pending-card">
              <div className="vd-pending-header">
                <h2 className="vd-pending-title">PENDING REQUESTS LIST</h2>
                <button className="vd-refresh-btn" onClick={fetchPending} disabled={loading}>
                  🔄 {loading ? 'Refreshing...' : 'Refresh Requests'}
                </button>
              </div>

              <div className="vd-table-scroll">
                <table className="vd-pending-table">
                  <thead>
                    <tr>
                      <th className="col-no">No.</th>
                      <th>Request ID</th>
                      <th>Candidate Name</th>
                      <th>Degree / Specialization</th>
                      <th>Date Submitted</th>
                      <th>SLA Status</th>
                      <th className="col-center">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pending.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="vd-empty-cell">
                          No pending requests at the moment.
                        </td>
                      </tr>
                    ) : (
                      pending.map((log, idx) => {
                        const sla = slaStatus(log);
                        const reqId = log.request_ref || `VR-${String(log.id).padStart(4, '0')}`;
                        const displayRef = reqId.startsWith('#') ? reqId : `#${reqId}`;
                        return (
                          <tr key={log.id}>
                            <td className="col-no">{rowNumber(totals.pending, idx)}</td>
                            <td className="col-ref">{displayRef}</td>
                            <td className="col-bold">{log.searched_name}</td>
                            <td>
                              {log.searched_degree
                                ? log.searched_degree
                                : (!log.document_url && <span style={{ color: '#94a3b8' }}>—</span>)}
                              {log.document_url && (
                                <a
                                  className="vd-doc-chip"
                                  href={resolveUploadUrl(log.document_url) || '#'}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Open ${log.document_name || 'the uploaded certificate'} in a new tab`}
                                >
                                  <span aria-hidden="true">📎</span> Open certificate
                                </a>
                              )}
                            </td>
                            <td><DateTimeCell value={log.created_at} /></td>
                            <td>
                              <span className={`vd-sla-text ${sla.cls}`}>{sla.label}</span>
                            </td>
                            <td className="col-center">
                              <button
                                className="vd-review-btn"
                                onClick={() => handleReview(log)}
                                disabled={reviewingId === log.id}
                              >
                                {reviewingId === log.id ? 'CHECKING...' : 'REVIEW'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: REJECTED REQUESTS — the registrar's reason, shown back to
              the verifier so a declined enquiry is not a silent dead end. */}
          {tab === 'rejected' && (
            <div className="vd-pending-card">
              <div className="vd-pending-header">
                <h2 className="vd-pending-title">REJECTED RECORDS</h2>
                <button className="vd-refresh-btn" onClick={fetchRejected} disabled={loading}>
                  🔄 {loading ? 'Refreshing...' : 'Refresh Requests'}
                </button>
              </div>

              <p className="vd-rejected-note">
                These requests were declined by the university registrar after checking
                the archive. The reason given is shown so you can tell the candidate
                exactly what was wrong with the enquiry.
              </p>

              <div className="vd-table-scroll">
                <table className="vd-pending-table vd-rejected-table">
                  <thead>
                    <tr>
                      <th className="col-no">No.</th>
                      <th>Request ID</th>
                      <th>Candidate Name</th>
                      <th>Degree / Specialization</th>
                      <th>Date Submitted</th>
                      <th>Date Rejected</th>
                      <th>Reason for Rejection</th>
                      <th className="col-center">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rejected.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="vd-empty-cell">
                          No rejected records.
                        </td>
                      </tr>
                    ) : (
                      rejected.map((log, idx) => {
                        const reqId = log.request_ref || `VR-${String(log.id).padStart(4, '0')}`;
                        const displayRef = reqId.startsWith('#') ? reqId : `#${reqId}`;
                        return (
                          <tr key={log.id}>
                            <td className="col-no">{rowNumber(totals.rejected, idx)}</td>
                            <td className="col-ref">{displayRef}</td>
                            <td className="col-bold">{log.searched_name}</td>
                            <td>
                              {log.searched_degree
                                ? log.searched_degree
                                : (!log.document_url && <span style={{ color: '#94a3b8' }}>—</span>)}
                              {log.document_url && (
                                <a
                                  className="vd-doc-chip"
                                  href={resolveUploadUrl(log.document_url) || '#'}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`Open ${log.document_name || 'the uploaded certificate'} in a new tab`}
                                >
                                  <span aria-hidden="true">📎</span> Open certificate
                                </a>
                              )}
                            </td>
                            <td><DateTimeCell value={log.created_at} /></td>
                            <td><DateTimeCell value={log.updated_at} /></td>
                            <td className="vd-reason">{rejectionReason(log) || '—'}</td>
                            <td className="col-center">
                              <button
                                className="vd-review-btn vd-view-btn"
                                onClick={() => setDetailLog(log)}
                              >
                                VIEW
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: BILLING — direct pay-per-check. Replaces the old prepaid
              credit top-up: nothing is bought in advance, each verification
              is paid on the gateway's Visa / Mastercard page. */}
          {tab === 'billing' && (
            <div className="vd-billing-wrap">
              <div className="vd-billing-head">
                <h2 className="vd-pending-title">Billing &amp; Purchases</h2>
                <p className="vd-billing-sub">
                  Pay only for the checks you run. There are no credits to buy or top up —
                  each verification is paid by card when you submit it.
                </p>
              </div>

              <div className="vd-price-grid">
                <div className="vd-price-card">
                  <span className="vd-price-badge">Instant</span>
                  <div className="vd-price-amount">
                    {pricing ? pricing.recent_mmk.toLocaleString() : '—'} <span>MMK</span>
                  </div>
                  <div className="vd-price-title">Recent graduate check</div>
                  <p className="vd-price-desc">
                    Graduated {pricing ? pricing.recent_from_year : '—'} or later. Verified
                    instantly against the university registry.
                  </p>
                </div>

                <div className="vd-price-card">
                  <span className="vd-price-badge archive">Archive</span>
                  <div className="vd-price-amount">
                    {pricing ? pricing.archive_mmk.toLocaleString() : '—'} <span>MMK</span>
                  </div>
                  <div className="vd-price-title">Archive review</div>
                  <p className="vd-price-desc">
                    Older graduation years, or a certificate you upload. Checked by the
                    university registrar team.
                  </p>
                </div>
              </div>

              <div className="vd-pay-note">
                <span className="vd-pay-icon" aria-hidden="true">💳</span>
                <div>
                  <strong>Pay securely with Visa or Mastercard.</strong>
                  <p>
                    You are redirected to a secure bank payment page. Card details never
                    touch this portal, and the verification runs automatically the moment
                    the payment succeeds.
                  </p>
                  {pricing && !pricing.card_available && (
                    <p className="vd-pay-warn">
                      Card payment is temporarily unavailable. Please contact support before
                      submitting a check.
                    </p>
                  )}
                </div>
              </div>

              <div className="vd-billing-actions">
                <button className="vd-btn-primary" onClick={() => navigate('/')}>
                  🔍 Start a new verification →
                </button>
              </div>

              <div className="vd-billing-history">
                <div className="vd-pending-header">
                  <h3 className="vd-billing-h3">Payment history</h3>
                  <button className="vd-refresh-btn" onClick={fetchBilling} disabled={billingLoading}>
                    🔄 {billingLoading ? 'Refreshing...' : 'Refresh'}
                  </button>
                </div>

                <div className="vd-table-scroll">
                  <table className="vd-pending-table vd-billing-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Request</th>
                        <th>Type</th>
                        <th>Amount</th>
                        <th>Invoice</th>
                        <th>Status</th>
                        <th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {payments.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="vd-empty-cell">
                            No payments yet. Start a verification above to make your first check.
                          </td>
                        </tr>
                      ) : (
                        payments.map(p => (
                          <tr key={p.id}>
                            <td><DateTimeCell value={p.created_at} /></td>
                            <td className="col-bold">{p.label || '—'}</td>
                            <td>{p.kind === 'document' ? 'Certificate upload' : 'Search'}</td>
                            <td className="vd-amount">{p.amount_mmk.toLocaleString()} MMK</td>
                            <td className="col-ref">{p.invoice_no}</td>
                            <td>
                              <span className={`vd-bill-status vd-bill-${p.status}`}>
                                {p.status}
                              </span>
                              {p.status === 'failed' && p.message && (
                                <div className="vd-bill-muted">{p.message}</div>
                              )}
                            </td>
                            <td>
                              {p.log ? (
                                <span className={`vd-bill-status vd-bill-${p.log.result === 'verified' ? 'paid' : p.log.status === 'pending' ? 'pending' : 'failed'}`}>
                                  {p.log.result === 'verified'
                                    ? 'Verified'
                                    : p.log.status === 'pending'
                                      ? 'In review'
                                      : 'Not found'}
                                </span>
                              ) : (
                                <span className="vd-bill-muted">
                                  {p.status === 'pending' ? 'Awaiting payment' : '—'}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ── Rejection detail modal ── */}
      {detailLog && (
        <div className="vd-modal-overlay" onClick={() => setDetailLog(null)}>
          <div
            className="vd-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Rejection details"
            onClick={e => e.stopPropagation()}
          >
            <div className="vd-modal-head">
              <h3>Reject Verification Request</h3>
              <button
                type="button"
                className="vd-modal-close"
                onClick={() => setDetailLog(null)}
                aria-label="Close"
              >
                ×
              </button>
            </div>

            <div className="vd-modal-body">
              <div className="vd-detail-grid">
                <span className="vd-detail-lbl">Request ID</span>
                <span className="vd-detail-val vd-detail-ref">
                  {detailLog.request_ref || `VR-${String(detailLog.id).padStart(4, '0')}`}
                </span>

                <span className="vd-detail-lbl">Candidate</span>
                <span className="vd-detail-val">{detailLog.searched_name}</span>

                <span className="vd-detail-lbl">Father's Name</span>
                <span className="vd-detail-val">{detailLog.searched_father_name || '—'}</span>

                <span className="vd-detail-lbl">Degree / Year</span>
                <span className="vd-detail-val">
                  {formatDegree(detailLog) || '—'}
                  {detailLog.searched_year ? ` (${detailLog.searched_year})` : ''}
                </span>

                <span className="vd-detail-lbl">Verifier</span>
                <span className="vd-detail-val">
                  {detailLog.organization_name || '—'}
                  {detailLog.verifier_email ? ` (${detailLog.verifier_email})` : ''}
                </span>

                <span className="vd-detail-lbl">Additional Notes</span>
                <span className="vd-detail-val vd-detail-pre">
                  {detailLog.notes || '—'}
                </span>
              </div>

              {detailLog.document_url && (
                <a
                  className="vd-doc-chip vd-detail-doc"
                  href={resolveUploadUrl(detailLog.document_url) || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span aria-hidden="true">📎</span> Open submitted certificate
                </a>
              )}

              <div className="vd-modal-section">
                <label>Rejection Reason</label>
                <div className="vd-modal-reason">
                  {rejectionReason(detailLog) || 'No reason was recorded for this rejection.'}
                </div>
              </div>

              <p className="vd-modal-foot-note">
                Rejected on {fmtDate(detailLog.updated_at)}
                {detailLog.university?.name ? ` by ${detailLog.university.name}` : ''}.
                If you believe this is wrong, confirm the details with the candidate
                and submit a new request.
              </p>
            </div>

            <div className="vd-modal-actions">
              <button
                type="button"
                className="vd-btn-secondary"
                onClick={() => setDetailLog(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default VerifierDashboard;
