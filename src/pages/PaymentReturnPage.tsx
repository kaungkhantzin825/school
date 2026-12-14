import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Header from '../components/Header';
import Footer from '../components/Footer';
import { billingAPI } from '../services/api';
import { getStoredUser, homeRouteForRole, isAuthenticated } from '../utils/auth';
import { PENDING_INVOICE_KEY } from '../utils/payment';
import '../styles/ComingSoonPage.css';

type State = 'checking' | 'approved' | 'rejected' | 'pending' | 'error' | 'signed-out';

/**
 * Where the Octoverse hosted page sends the payer back:
 * /payment/return?invoiceNo=…&respCode=…&respMsg=…
 *
 * The query string is only a hint — anyone can type it. Credits are issued by
 * the server from the gateway's own result, so this page just asks the server.
 */
const PaymentReturnPage = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invoice = params.get('invoiceNo') || sessionStorage.getItem(PENDING_INVOICE_KEY) || '';

  const [state, setState] = useState<State>(isAuthenticated() ? 'checking' : 'signed-out');
  const [info, setInfo] = useState<{ credits?: number; amount?: number; balance?: number; message?: string }>({});

  useEffect(() => {
    if (!invoice || !isAuthenticated()) {
      if (!invoice) setState('error');
      return;
    }

    let tries = 0;
    let timer: number | undefined;
    let cancelled = false;

    const check = async () => {
      tries++;
      try {
        const { data } = await billingAPI.paymentStatus(invoice);
        if (cancelled) return;
        setInfo({ credits: data.credits, amount: data.amount_mmk, balance: data.balance, message: data.message });

        if (data.status === 'approved' || data.status === 'rejected') {
          sessionStorage.removeItem(PENDING_INVOICE_KEY);
          setState(data.status);
          return;
        }
      } catch {
        if (cancelled) return;
      }

      // The callback usually lands within seconds; keep asking for ~1 minute.
      if (tries < 20) timer = window.setTimeout(check, 3000);
      else setState('pending');
    };

    check();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [invoice]);

  const goBilling = () => {
    const role = getStoredUser()?.role;
    navigate(homeRouteForRole(role), role === 'verifier' ? { state: { tab: 'billing' } } : undefined);
  };

  const view: Record<State, { title: string; text: string }> = {
    checking: { title: 'Confirming payment…', text: 'This takes a few seconds.' },
    approved: {
      title: 'Payment received',
      text: `${info.credits ?? ''} credits added${info.balance !== undefined ? ` — balance ${info.balance}` : ''}.`,
    },
    rejected: { title: 'Payment not completed', text: info.message || 'No money was taken. You can try again.' },
    pending: {
      title: 'Still waiting for the bank',
      text: 'If you paid, your credits appear automatically within a few minutes.',
    },
    error: { title: 'Payment not found', text: 'Open Billing to see your top-ups.' },
    'signed-out': { title: 'Sign in to continue', text: 'Your payment is safe — sign in to see your credits.' },
  };

  return (
    <div className="coming-soon-page">
      <Header />
      <main className="coming-soon-main">
        <div className="coming-soon-card">
          <h1 className="coming-soon-title">{view[state].title}</h1>
          <p className="coming-soon-subtitle">{view[state].text}</p>
          {invoice && <p className="coming-soon-subtitle"><small>Invoice {invoice}</small></p>}
          {state === 'signed-out' ? (
            <button className="coming-soon-btn" onClick={() => navigate('/login')}>Sign in</button>
          ) : state !== 'checking' ? (
            <button className="coming-soon-btn" onClick={goBilling}>Go to Billing</button>
          ) : null}
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default PaymentReturnPage;
