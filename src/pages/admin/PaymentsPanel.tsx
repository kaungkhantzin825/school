import { useEffect, useState } from 'react';
import { paymentAPI } from '../../services/api';
import { alertSuccess, alertError } from '../../utils/alerts';
import '../../styles/admin/PaymentsPanel.css';

interface Payment {
  id: number;
  invoice_no: string;
  kind: 'search' | 'document';
  amount_mmk: number;
  status: 'pending' | 'paid' | 'failed';
  gateway_ref?: string | null;
  gateway_message?: string | null;
  created_at: string;
  paid_at?: string | null;
  user?: { id: number; name: string; email: string } | null;
  log?: { id: number; request_ref?: string | null; status: string; result: string } | null;
}

type Filter = 'all' | 'paid' | 'pending' | 'failed';

const fmtDateTime = (d?: string | null) => {
  if (!d) return '—';
  const date = new Date(d);
  if (isNaN(date.getTime())) return '—';
  return `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true })}`;
};

/** Visa / Mastercard payments for verifications. Settled by the gateway only. */
const PaymentsPanel = () => {
  const [filter, setFilter] = useState<Filter>('all');
  const [rows, setRows] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await paymentAPI.adminList(filter === 'all' ? {} : { status: filter });
      setRows(res.data.data || res.data);
    } catch (e: any) {
      alertError('Could Not Load Payments', e.friendlyMessage || 'Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [filter]);

  const recheck = async (row: Payment) => {
    setBusyId(row.id);
    try {
      const { data } = await paymentAPI.adminRecheck(row.id);
      alertSuccess('Gateway checked', data.message);
      load();
    } catch (e: any) {
      alertError('Could Not Check', e.response?.data?.message || e.friendlyMessage || 'Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="tu-card">
      <div className="tu-head">
        <h3 className="tu-title">Payments</h3>
        <div className="tu-filters">
          {(['all', 'paid', 'pending', 'failed'] as Filter[]).map(f => (
            <button key={f} className={`tu-filter ${filter === f ? 'is-active' : ''}`} onClick={() => setFilter(f)}>
              {f[0].toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div className="tu-scroll">
        <table className="tu-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Verifier</th>
              <th>For</th>
              <th>Amount</th>
              <th>Invoice / Ref</th>
              <th>Status</th>
              <th className="tu-actions-col">Action</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="tu-empty">Loading…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={7} className="tu-empty">No payments.</td></tr>
            ) : rows.map(r => (
              <tr key={r.id}>
                <td className="tu-nowrap">{fmtDateTime(r.created_at)}</td>
                <td>
                  <div className="tu-user">{r.user?.name ?? '—'}</div>
                  <div className="tu-email">{r.user?.email}</div>
                </td>
                <td>
                  {r.kind === 'document' ? 'Certificate upload' : 'Search'}
                  {r.log?.request_ref && <div className="tu-email">{r.log.request_ref}</div>}
                </td>
                <td className="tu-nowrap tu-strong">{r.amount_mmk.toLocaleString()} MMK</td>
                <td className="tu-mono">
                  {r.invoice_no}
                  {r.gateway_ref && <div className="tu-email">{r.gateway_ref}</div>}
                </td>
                <td>
                  <span className={`tu-status tu-status-${r.status === 'paid' ? 'approved' : r.status === 'failed' ? 'rejected' : 'pending'}`}>
                    {r.status}
                  </span>
                  {r.status !== 'paid' && r.gateway_message && <div className="tu-note">{r.gateway_message}</div>}
                </td>
                <td className="tu-actions-col">
                  {r.status === 'pending' ? (
                    <button className="tu-btn" disabled={busyId === r.id} onClick={() => recheck(r)}>
                      ↻ Check with gateway
                    </button>
                  ) : (
                    <span className="tu-reviewed">{fmtDateTime(r.paid_at)}</span>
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

export default PaymentsPanel;
