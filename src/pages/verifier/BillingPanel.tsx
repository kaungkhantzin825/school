import { useEffect, useState } from 'react';
import { billingAPI } from '../../services/api';
import { alertSuccess, alertError, alertWarning } from '../../utils/alerts';
import { PENDING_INVOICE_KEY } from '../../utils/payment';
import '../../styles/verifier/BillingPanel.css';

interface Summary {
  balance: number;
  prices: { instant_check: number; archive_review: number };
  mmk_per_credit: number;
  refund_on_reject: boolean;
  bank: { name?: string; account_name?: string; account_number?: string };
  pending_top_ups: number;
  online_payment?: boolean;
  online_max_credits?: number;
}

interface Txn {
  id: number;
  type: string;
  amount: number;
  balance_after: number;
  description: string;
  created_at: string;
}

interface TopUp {
  id: number;
  credits: number;
  amount_mmk: number;
  method?: string;
  payment_code?: string | null;
  reference?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  review_notes?: string | null;
  created_at: string;
}

const fmtDateTime = (d?: string | null) => {
  if (!d) return '—';
  const date = new Date(d);
  if (isNaN(date.getTime())) return '—';
  return `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: true })}`;
};

const PRESETS = [10, 20, 50, 100];

const methodLabel = (t: TopUp) => (t.method === 'octoverse' ? 'Visa / Mastercard' : 'Bank transfer');

/** Credits, top-ups and the spending ledger for the signed-in verifier. */
const BillingPanel = ({ onBalanceChange }: { onBalanceChange?: (n: number) => void }) => {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [txns, setTxns] = useState<Txn[]>([]);
  const [topUps, setTopUps] = useState<TopUp[]>([]);
  const [loading, setLoading] = useState(false);

  const [credits, setCredits] = useState(20);
  const [reference, setReference] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [tab, setTab] = useState<'card' | 'bank'>('card');
  const [paying, setPaying] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [s, t, u] = await Promise.all([
        billingAPI.summary(),
        billingAPI.transactions(),
        billingAPI.myTopUps(),
      ]);
      setSummary(s.data);
      setTxns(t.data.data || t.data);
      setTopUps(u.data.data || u.data);
      onBalanceChange?.(s.data.balance);
    } catch (e: any) {
      alertError('Could Not Load Billing', e.friendlyMessage || 'Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);
  useEffect(() => { if (summary && !summary.online_payment) setTab('bank'); }, [summary?.online_payment]);

  /**
   * Card details are typed on the gateway's own page, never on ours, so the
   * card number and CVV never pass through ACVR.
   */
  const payByCard = async () => {
    const max = summary?.online_max_credits ?? 5000;
    if (credits < 1 || credits > max) { alertWarning('Check the amount', `Choose between 1 and ${max} credits.`); return; }

    setPaying(true);
    try {
      const { data } = await billingAPI.startPayment(credits);
      sessionStorage.setItem(PENDING_INVOICE_KEY, data.invoice_no);
      window.location.href = data.payment_url;
      return;
    } catch (e: any) {
      alertError('Could Not Start Payment', e.response?.data?.message || e.friendlyMessage || 'Please try again.');
    }
    setPaying(false);
  };

  const submitTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (credits < 1) { alertWarning('Enter an amount', 'Choose how many credits to buy.'); return; }

    setSubmitting(true);
    try {
      await billingAPI.requestTopUp({ credits, reference: reference.trim() || undefined });
      alertSuccess(
        'Top-up submitted',
        'Your credits are added as soon as our team confirms the transfer.',
      );
      setReference('');
      load();
    } catch (e: any) {
      alertError('Could Not Submit', e.response?.data?.message || e.friendlyMessage || 'Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const rate = summary?.mmk_per_credit ?? 1000;
  const byCard = tab === 'card' && !!summary?.online_payment;

  const presets = (
    <div className="bp-presets">
      {PRESETS.map(p => (
        <button
          type="button"
          key={p}
          className={`bp-preset ${credits === p ? 'is-active' : ''}`}
          onClick={() => setCredits(p)}
        >
          {p} credits
          <small>{(p * rate).toLocaleString()} MMK</small>
        </button>
      ))}
    </div>
  );

  const creditsInput = (max: number) => (
    <label>
      <span>Credits</span>
      <input
        type="number"
        min={1}
        max={max}
        value={credits}
        onChange={e => setCredits(Math.max(parseInt(e.target.value || '0', 10), 0))}
        required
      />
    </label>
  );

  return (
    <div className="bp-wrap">

      {/* ── Balance + prices ── */}
      <div className="bp-top">
        <div className="bp-balance">
          <span className="bp-balance-label">Available credits</span>
          <span className="bp-balance-value">{summary?.balance ?? '—'}</span>
          <span className="bp-balance-sub">
            ≈ {((summary?.balance ?? 0) * rate).toLocaleString()} MMK
          </span>
        </div>

        <div className="bp-prices">
          <div className="bp-price">
            <strong>{summary?.prices.instant_check ?? '—'}</strong>
            <span>credit per instant check</span>
          </div>
          <div className="bp-price">
            <strong>{summary?.prices.archive_review ?? '—'}</strong>
            <span>credits per archive review</span>
          </div>
          {summary?.refund_on_reject && (
            <div className="bp-refund-note">
              ↩︎ Credits are returned automatically if the registrar cannot find the record.
            </div>
          )}
        </div>
      </div>

      {/* ── Buy credits ── */}
      <div className="bp-card">
        <div className="bp-card-head">
          <h3 className="bp-card-title">Buy credits</h3>
          {summary?.online_payment && (
            <div className="bp-tabs">
              <button type="button" className={tab === 'card' ? 'is-active' : ''} onClick={() => setTab('card')}>
                Visa / Mastercard
              </button>
              <button type="button" className={tab === 'bank' ? 'is-active' : ''} onClick={() => setTab('bank')}>
                Bank transfer
              </button>
            </div>
          )}
        </div>

        {byCard ? (
          <div className="bp-form">
            <div className="bp-cards">
              <span className="bp-brand bp-brand-visa">VISA</span>
              <span className="bp-brand bp-brand-mc">Mastercard</span>
              <span className="bp-wallets">Next page: Global Card → card number, expiry, CVV, then bank OTP</span>
            </div>
            {presets}
            <div className="bp-form-row">
              {creditsInput(summary?.online_max_credits ?? 5000)}
              <div className="bp-total">
                <span>Total</span>
                <strong>{(credits * rate).toLocaleString()} MMK</strong>
              </div>
            </div>
            <button type="button" className="bp-submit" disabled={paying} onClick={payByCard}>
              {paying ? 'Opening…' : `Pay ${(credits * rate).toLocaleString()} MMK by card`}
            </button>
          </div>
        ) : (
          <>
            {summary && summary.pending_top_ups > 0 && (
              <div className="bp-pending-note">
                ⏳ You have a top-up awaiting confirmation. Credits appear here once our team verifies it.
              </div>
            )}

            <ol className="bp-steps">
              <li>
                Transfer the amount to{' '}
                <strong>{summary?.bank.name || 'our bank account'}</strong>
                {summary?.bank.account_number ? <> — <code>{summary.bank.account_number}</code></> : null}
                {summary?.bank.account_name ? <> ({summary.bank.account_name})</> : null}.
              </li>
              <li>Enter the amount and your transfer reference below.</li>
              <li>We confirm it and your credits appear automatically.</li>
            </ol>

            <form onSubmit={submitTopUp} className="bp-form">
              {presets}

              <div className="bp-form-row">
                {creditsInput(100000)}

                <label>
                  <span>Transfer reference <small>(optional)</small></span>
                  <input
                    type="text"
                    value={reference}
                    onChange={e => setReference(e.target.value)}
                    placeholder="e.g. KBZ-884421"
                  />
                </label>

                <div className="bp-total">
                  <span>Amount to transfer</span>
                  <strong>{(credits * rate).toLocaleString()} MMK</strong>
                </div>
              </div>

              <button type="submit" className="bp-submit" disabled={submitting}>
                {submitting ? 'Submitting…' : 'Submit top-up'}
              </button>
            </form>
          </>
        )}
      </div>

      {/* ── Top-up history ── */}
      <div className="bp-card">
        <h3 className="bp-card-title">Top-ups</h3>
        <div className="bp-table-scroll">
          <table className="bp-table">
            <thead>
              <tr>
                <th>Date</th><th>Method</th><th>Credits</th><th>Amount</th><th>Reference</th><th>Status</th><th>Note</th>
              </tr>
            </thead>
            <tbody>
              {topUps.length === 0 ? (
                <tr><td colSpan={7} className="bp-empty">No top-ups yet.</td></tr>
              ) : topUps.map(t => (
                <tr key={t.id}>
                  <td>{fmtDateTime(t.created_at)}</td>
                  <td>{methodLabel(t)}</td>
                  <td>{t.credits}</td>
                  <td>{t.amount_mmk.toLocaleString()} MMK</td>
                  <td className="bp-mono">{t.reference || '—'}</td>
                  <td><span className={`bp-status bp-status-${t.status}`}>{t.status}</span></td>
                  <td className="bp-note">{t.review_notes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Ledger ── */}
      <div className="bp-card">
        <div className="bp-card-head">
          <h3 className="bp-card-title">Credit history</h3>
          <button className="bp-refresh" onClick={load} disabled={loading}>
            🔄 {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        <div className="bp-table-scroll">
          <table className="bp-table">
            <thead>
              <tr><th>Date</th><th>Activity</th><th>Change</th><th>Balance</th></tr>
            </thead>
            <tbody>
              {txns.length === 0 ? (
                <tr><td colSpan={4} className="bp-empty">Nothing yet — top up to get started.</td></tr>
              ) : txns.map(t => (
                <tr key={t.id}>
                  <td>{fmtDateTime(t.created_at)}</td>
                  <td>{t.description}</td>
                  <td className={t.amount >= 0 ? 'bp-plus' : 'bp-minus'}>
                    {t.amount >= 0 ? `+${t.amount}` : t.amount}
                  </td>
                  <td>{t.balance_after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default BillingPanel;
