import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Header from '../components/Header';
import Footer from '../components/Footer';
import { paymentAPI } from '../services/api';
import { isAuthenticated } from '../utils/auth';
import { PENDING_INVOICE_KEY } from '../utils/payment';
import '../styles/ComingSoonPage.css';

type State = 'checking' | 'failed' | 'pending' | 'error' | 'signed-out';

/**
 * Where the Octoverse card page sends the payer back:
 * /payment/return?invoiceNo=…&respCode=…&respMsg=…
 *
 * The query string is only a hint — anyone can type it. The verification is
 * run by the server from the gateway's own result; this page asks the server
 * and, once paid, opens the normal result page.
 */
const PaymentReturnPage = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invoice = params.get('invoiceNo') || sessionStorage.getItem(PENDING_INVOICE_KEY) || '';

  const [state, setState] = useState<State>(isAuthenticated() ? 'checking' : 'signed-out');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!isAuthenticated()) return;
    if (!invoice) { setState('error'); return; }

    let tries = 0;
    let timer: number | undefined;
    let cancelled = false;

    const check = async () => {
      tries++;
      try {
        const { data } = await paymentAPI.status(invoice);
        if (cancelled) return;

        if (data.status === 'paid' && data.result) {
          sessionStorage.removeItem(PENDING_INVOICE_KEY);
          const r = data.result;
          navigate('/verification-result', {
            replace: true,
            state: {
              university: data.university,
              formData: data.form,
              isDocumentSubmission: data.kind === 'document',
              documentName: data.document_name,
              isValid: r.verified,
              isPending: r.status === 'pending',
              student: r.student,
              logId: r.log_id,
              requestRef: r.request_ref,
              slaDueAt: r.sla_due_at,
            },
          });
          return;
        }

        if (data.status === 'failed') {
          sessionStorage.removeItem(PENDING_INVOICE_KEY);
          setMessage(data.message || '');
          setState('failed');
          return;
        }
      } catch (e: any) {
        if (cancelled) return;
        if (e.response?.status === 404) { setState('error'); return; }
      }

      // The callback usually lands within seconds; keep asking for ~1 minute.
      if (tries < 20) timer = window.setTimeout(check, 3000);
      else setState('pending');
    };

    check();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [invoice, navigate]);

  const view: Record<State, { title: string; text: string }> = {
    checking: { title: 'Confirming payment…', text: 'This takes a few seconds.' },
    failed: { title: 'Payment not completed', text: message || 'No money was taken. You can try again.' },
    pending: {
      title: 'Still waiting for the bank',
      text: 'If you paid, your verification appears under Dashboard within a few minutes.',
    },
    error: { title: 'Payment not found', text: 'Please start the verification again.' },
    'signed-out': { title: 'Sign in to continue', text: 'Your payment is safe — sign in to see the result.' },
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
          ) : state === 'pending' ? (
            <button className="coming-soon-btn" onClick={() => navigate('/verifier/dashboard')}>Go to Dashboard</button>
          ) : state !== 'checking' ? (
            <button className="coming-soon-btn" onClick={() => navigate('/')}>Start again</button>
          ) : null}
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default PaymentReturnPage;
