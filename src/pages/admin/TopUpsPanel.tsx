import { useEffect, useState } from 'react';
import { billingAPI, resolveUploadUrl } from '../../services/api';
import { alertSuccess, alertError, escapeHtml } from '../../utils/alerts';
import Swal from '../../utils/alerts';
import '../../styles/admin/TopUpsPanel.css';

interface TopUp {
  id: number;
  credits: number;
  amount_mmk: number;
  method: string;
  invoice_no?: string | null;
  payment_code?: string | null;
  reference?: string | null;
  slip_url?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  review_notes?: string | null;
  created_at: string;
  reviewed_at?: string | null;
  user?: { id: number; name: string; email: string } | null;
}

type Filter = 'pending' | 'approved' | 'rejected' | 'all';

const fmtDateTime = (d?: string | null) => {
  if (!d) return '—';
  const date = new Date(d);
  if (isNaN(date.getTime())) return '—';
  return `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true })}`;
};

/**
 * Confirm verifier top-ups paid by bank transfer.
 *
 * Credits are only issued by the server on approval, and the server refuses
 * to review a request twice — so a double click here cannot double-credit.
 */
const TopUpsPanel = ({ onPendingChange }: { onPendingChange?: (n: number) => void }) => {
  const [filter, setFilter] = useState<Filter>('pending');
  const [rows, setRows] = useState<TopUp[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await billingAPI.adminTopUps(filter === 'all' ? {} : { status: filter });
      setRows(res.data.data || res.data);

      // Keep the sidebar badge honest whichever filter is on screen.
      const pending = filter === 'pending'
        ? (res.data.total ?? (res.data.data || res.data).length)
        : (await billingAPI.adminTopUps({ status: 'pending', per_page: 1 })).data.total;
      onPendingChange?.(pending ?? 0);
    } catch (e: any) {
      alertError('Could Not Load Top-ups', e.friendlyMessage || 'Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [filter]);

  const recheck = async (row: TopUp) => {
    setBusyId(row.id);
    try {
      const { data } = await billingAPI.recheckTopUp(row.id);
      alertSuccess('Gateway checked', data.message);
      load();
    } catch (e: any) {
      alertError('Could Not Check', e.response?.data?.message || e.friendlyMessage || 'Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const review = async (row: TopUp, status: 'approved' | 'rejected') => {
    const approving = status === 'approved';

    const { isConfirmed, value } = await Swal.fire({
      icon: approving ? 'question' : 'warning',
      title: approving ? 'Confirm this transfer?' : 'Reject this top-up?',
      // Name and reference are typed by the verifier — escape them, or a
      // crafted value runs script in this admin session.
      html: `<b>${escapeHtml(row.user?.name ?? 'Verifier')}</b><br>`
        + `${escapeHtml(row.credits)} credits · ${escapeHtml(Number(row.amount_mmk).toLocaleString())} MMK`
        + (row.reference ? `<br><small>Ref: ${escapeHtml(row.reference)}</small>` : ''),
      input: 'text',
      inputPlaceholder: approving ? 'Note (optional), e.g. Matched KBZ statement' : 'Reason, e.g. Transfer not received',
      inputValidator: v => (!approving && !v?.trim() ? 'Please give a reason so the verifier knows what to fix.' : null),
      showCancelButton: true,
      confirmButtonText: approving ? 'Yes, add credits' : 'Reject',
      confirmButtonColor: approving ? '#15803d' : '#dc2626',
      heightAuto: false,
    });

    if (!isConfirmed) return;

    setBusyId(row.id);
    try {
      await billingAPI.reviewTopUp(row.id, status, value?.trim() || undefined);
      alertSuccess(
        approving ? 'Credits added' : 'Top-up rejected',
        approving
          ? `${row.credits} credits were added to ${row.user?.name ?? 'the account'}.`
          : 'The verifier can see the reason on their Billing page.',
      );
      load();
    } catch (e: any) {
      alertError('Could Not Update', e.response?.data?.message || e.friendlyMessage || 'Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="tu-card">
      <div className="tu-head">
        <div>
          <h3 className="tu-title">Credit top-ups</h3>
          <p className="tu-sub">
            Match each request against the bank statement before approving — credits are issued the moment you confirm.
          </p>
        </div>
        <div className="tu-filters">
          {(['pending', 'approved', 'rejected', 'all'] as Filter[]).map(f => (
            <button
              key={f}
              className={`tu-filter ${filter === f ? 'is-active' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f[0].toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div className="tu-scroll">
        <table className="tu-table">
          <thead>
            <tr>
              <th>Requested</th>
              <th>Verifier</th>
              <th>Credits</th>
              <th>Amount</th>
              <th>Reference</th>
              <th>Slip</th>
              <th>Status</th>
              <th className="tu-actions-col">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="tu-empty">Loading…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={8} className="tu-empty">
                {filter === 'pending' ? 'No transfers waiting for confirmation.' : 'Nothing here.'}
              </td></tr>
            ) : rows.map(r => (
              <tr key={r.id}>
                <td className="tu-nowrap">{fmtDateTime(r.created_at)}</td>
                <td>
                  <div className="tu-user">{r.user?.name ?? '—'}</div>
                  <div className="tu-email">{r.user?.email}</div>
                </td>
                <td className="tu-strong">{r.credits}</td>
                <td className="tu-nowrap">{r.amount_mmk.toLocaleString()} MMK</td>
                <td className="tu-mono">
                  {r.method === 'octoverse' ? (
                    <>
                      Online{r.payment_code ? ` · ${r.payment_code}` : ''}
                      <div className="tu-email">{r.invoice_no}{r.reference ? ` / ${r.reference}` : ''}</div>
                    </>
                  ) : (r.reference || '—')}
                </td>
                <td>
                  {r.slip_url
                    ? <a href={resolveUploadUrl(r.slip_url) ?? '#'} target="_blank" rel="noopener noreferrer">View</a>
                    : '—'}
                </td>
                <td>
                  <span className={`tu-status tu-status-${r.status}`}>{r.status}</span>
                  {r.review_notes && <div className="tu-note">{r.review_notes}</div>}
                </td>
                <td className="tu-actions-col">
                  {r.status === 'pending' && r.method === 'octoverse' ? (
                    <button className="tu-btn" disabled={busyId === r.id} onClick={() => recheck(r)}>
                      ↻ Check with gateway
                    </button>
                  ) : r.status === 'pending' ? (
                    <div className="tu-actions">
                      <button
                        className="tu-btn tu-btn-approve"
                        disabled={busyId === r.id}
                        onClick={() => review(r, 'approved')}
                      >
                        ✓ Approve
                      </button>
                      <button
                        className="tu-btn tu-btn-reject"
                        disabled={busyId === r.id}
                        onClick={() => review(r, 'rejected')}
                      >
                        ✕ Reject
                      </button>
                    </div>
                  ) : (
                    <span className="tu-reviewed">{fmtDateTime(r.reviewed_at)}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default TopUpsPanel;
