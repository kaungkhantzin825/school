import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { verificationAPI, degreeAPI, billingAPI } from '../services/api';
import '../styles/VerificationFormPage.css';
import Header from '../components/Header';
import Footer from '../components/Footer';
import { isAuthenticated } from '../utils/auth';
import UniversityLogo from '../components/UniversityLogo';

interface Degree {
  id: number;
  name: string;
  code: string;
  level: string;
}

/** Certificate scans accepted for the upload path. Mirrors the server rule. */
const ACCEPTED_DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png'];
const ACCEPT_DOC_ATTR = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const MAX_DOC_BYTES = 5 * 1024 * 1024;

const VerificationFormPage = () => {
  const location   = useLocation();
  const navigate   = useNavigate();
  const university = location.state?.university;

  const [degrees,    setDegrees]    = useState<Degree[]>([]);
  const [degLoading, setDegLoading] = useState(true);

  const [formData, setFormData] = useState({
    degree:           '',
    graduateName:     '',
    fatherName:       '',
    graduationYear:   '',
    notes:            '',
  });
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  /* ── Certificate upload (older Myanmar-language degrees) ── */
  const [docFile,     setDocFile]     = useState<File | null>(null);
  const [docNotes,    setDocNotes]    = useState('');
  const [docDragOver, setDocDragOver] = useState(false);
  const [docLoading,  setDocLoading]  = useState(false);
  const [docError,    setDocError]    = useState('');
  const docInputRef = useRef<HTMLInputElement>(null);

  /* ── Credits ──
     Loaded so the cost is shown before submitting. Prices are display-only:
     the server charges from its own config and re-checks the balance. */
  const [billing, setBilling] = useState<{
    billable: boolean;
    balance: number;
    prices: { instant_check: number; archive_review: number };
  } | null>(null);

  /** Set when a submit was refused for lack of credits — shows the top-up prompt. */
  const [shortfall, setShortfall] = useState<{ required: number; balance: number } | null>(null);

  useEffect(() => {
    if (!isAuthenticated()) return;
    billingAPI.summary()
      .then(res => setBilling(res.data))
      .catch(() => setBilling(null));
  }, []);

  // Redirecting has to happen in an effect, not during render: calling
  // navigate() while rendering warns, and an early return here would skip the
  // hooks below and break the rules of hooks on the next render.
  useEffect(() => {
    if (!university) {
      navigate('/', { replace: true });
      return;
    }
    // Guard the page itself, not just the button that leads here — otherwise
    // the URL could be opened directly and produce an anonymous enquiry.
    if (!isAuthenticated()) {
      navigate('/login', { replace: true, state: { redirectTo: '/verification-form', university } });
    }
  }, [university, navigate]);

  useEffect(() => {
    if (!university) return;

    const fetchDegrees = async () => {
      setDegLoading(true);
      try {
        const res = await degreeAPI.getByUniversity(university.id);
        const list: Degree[] = res.data;
        setDegrees(list);
        if (list.length > 0) {
          setFormData(prev => ({ ...prev, degree: list[0].name }));
        }
      } catch {
        setDegrees([]);
      } finally {
        setDegLoading(false);
      }
    };
    fetchDegrees();
  }, [university]);

  if (!university || !isAuthenticated()) return null;

  const set = (field: string, value: string) =>
    setFormData(prev => ({ ...prev, [field]: value }));

  /** A 402 means the request was fine but unaffordable — offer a top-up, not an error. */
  const isShortfall = (err: any) =>
    err?.response?.status === 402 || err?.response?.data?.error === 'INSUFFICIENT_CREDITS';

  const recordShortfall = (err: any) => {
    const d = err.response?.data || {};
    setShortfall({ required: d.required_credits ?? 0, balance: d.credit_balance ?? 0 });
    if (billing) setBilling({ ...billing, balance: d.credit_balance ?? billing.balance });
  };

  // Mirrors the server's instant-lookup window (current year and the two
  // before it). Older years that are not in the registry become an archive
  // review, which costs more.
  const instantFromYear = new Date().getFullYear() - 2;
  const typedYear = parseInt(formData.graduationYear, 10);
  const mayNeedArchive = !Number.isNaN(typedYear) && typedYear < instantFromYear;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const response = await verificationAPI.verify({
        university_id:     university.id,
        graduate_name:     formData.graduateName,
        father_name:       formData.fatherName,
        degree:            formData.degree,
        graduation_year:   parseInt(formData.graduationYear),
        // Verifier identity is taken from the signed-in account on the server,
        // so it can't be typed in (or faked) here any more.
        notes:             formData.notes || undefined,
      });

      navigate('/verification-result', {
        state: {
          university,
          formData,
          isValid:    response.data.verified,
          isPending:  response.data.status === 'pending',
          student:    response.data.student,
          logId:      response.data.log_id,
          requestRef: response.data.request_ref,
          slaDueAt:   response.data.sla_due_at,
        },
      });
    } catch (err: any) {
      if (isShortfall(err)) {
        recordShortfall(err);
        return;
      }
      setError(
        err.response?.data?.message ||
        'An error occurred during verification. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  /* ── Upload path ── */

  const pickDocument = (file?: File | null) => {
    if (!file) return;

    // Checked here as well as on the server so the user gets an instant,
    // specific message instead of a round-trip rejection.
    if (!ACCEPTED_DOC_TYPES.includes(file.type)) {
      setDocError('Please upload a PDF, JPG, JPEG or PNG file.');
      setDocFile(null);
      return;
    }
    if (file.size > MAX_DOC_BYTES) {
      setDocError(`This file is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit is 5 MB. Please upload a smaller scan.`);
      setDocFile(null);
      return;
    }

    setDocError('');
    setDocFile(file);
  };

  const handleDocumentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setDocError('');

    if (!docFile) {
      setDocError('Please choose the certificate file to upload.');
      return;
    }

    setDocLoading(true);
    try {
      const response = await verificationAPI.submitWithDocument(
        university.id,
        docFile,
        docNotes || undefined,
      );

      navigate('/verification-result', {
        state: {
          university,
          // Distinguishes this from a typed enquiry so the result page can
          // explain that the registrar will read the attached document.
          isDocumentSubmission: true,
          documentName: docFile.name,
          formData: { graduateName: docFile.name.replace(/\.[^.]+$/, '') },
          isValid:    false,
          isPending:  true,
          student:    null,
          logId:      response.data.log_id,
          requestRef: response.data.request_ref,
          slaDueAt:   response.data.sla_due_at,
        },
      });
    } catch (err: any) {
      if (isShortfall(err)) {
        recordShortfall(err);
        return;
      }
      setDocError(
        err.friendlyMessage ||
        err.response?.data?.message ||
        'The upload failed. Please try again.'
      );
    } finally {
      setDocLoading(false);
    }
  };

  const docSizeMb = docFile ? (docFile.size / 1024 / 1024).toFixed(2) : '';

  return (
    <div className="verification-form-page" style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>

      {/* ── MAVER Header ── */}
      <Header />

      {/* ── Content ── */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '2.5rem 1.5rem' }}>
        <div className="form-card form-card-split">

          {/* Banner */}
          <div className="form-card-banner">
            <UniversityLogo logoUrl={university.logo_url} name={university.name} size={52} tile />
            <div className="form-banner-text">
              <h2>{university.name}</h2>
              <p>VERIFICATION FORM</p>
            </div>
          </div>

          {/* Progress */}
          <div className="form-steps">
            <div className="step">
              <span className="step-num done">✓</span>
              <span className="step-label done">Select</span>
            </div>
            <div className="step-connector done" />
            <div className="step">
              <span className="step-num active">✎</span>
              <span className="step-label active">Fill Form</span>
            </div>
            <div className="step-connector" />
            <div className="step">
              <span className="step-num">📊</span>
              <span className="step-label">Result</span>
            </div>
          </div>

          <h2 className="vf-method-heading">Please select one verification method below:</h2>

          {/* Shown after a refused submit: the request was valid, the account
              is simply short of credits — so point at the fix, not an error. */}
          {shortfall && (
            <div className="vf-shortfall" role="alert">
              <div>
                <strong>Not enough credits.</strong>{' '}
                This check needs {shortfall.required} credit{shortfall.required === 1 ? '' : 's'} and
                your balance is {shortfall.balance}.
              </div>
              <button
                type="button"
                className="vf-shortfall-btn"
                onClick={() => navigate('/verifier/dashboard', { state: { tab: 'billing' } })}
              >
                Top up credits →
              </button>
            </div>
          )}

          {/* Two panels side by side, separated by an "(OR)" divider. Both
              forms are visible at once so the reader can compare them, but
              only one is ever submitted — each panel has its own submit
              button and its own error state. */}
          <div className="vf-split">

            {/* ── Upload the certificate ── */}
            <form
              className="vf-panel"
              onSubmit={handleDocumentSubmit}
            >
              <div className="vf-panel-head">
                <h3 className="vf-panel-title">
                  <span className="vf-panel-icon" aria-hidden="true">⬆</span>
                  Upload the Degree Certificate (or) Notary Translation
                </h3>
                <p className="vf-panel-desc">
                  For older certificates written in Myanmar. Our registrar reads the
                  document and checks it against the university's archive.
                </p>
              </div>

              <div
                className={`vf-dropzone ${docDragOver ? 'is-over' : ''} ${docFile ? 'has-file' : ''}`}
                onDragOver={e => { e.preventDefault(); setDocDragOver(true); }}
                onDragLeave={() => setDocDragOver(false)}
                onDrop={e => {
                  e.preventDefault();
                  setDocDragOver(false);
                  pickDocument(e.dataTransfer.files?.[0]);
                }}
                onClick={() => docInputRef.current?.click()}
              >
                <input
                  ref={docInputRef}
                  type="file"
                  accept={ACCEPT_DOC_ATTR}
                  hidden
                  onChange={e => pickDocument(e.target.files?.[0])}
                />

                {docFile ? (
                  <>
                    <div className="vf-drop-icon" aria-hidden="true">📄</div>
                    <div className="vf-drop-file">{docFile.name}</div>
                    <div className="vf-drop-meta">{docSizeMb} MB · click to replace</div>
                  </>
                ) : (
                  <>
                    <div className="vf-upload-btn">
                      <span aria-hidden="true">⊕</span> Upload Certificate (JPG, PNG, PDF, max 5MB)
                    </div>
                    <div className="vf-drop-meta">Supported formats:</div>
                    <div className="vf-formats">
                      <span>JPG</span><span>JPEG</span><span>PNG</span><span>PDF</span>
                    </div>
                    <div className="vf-drop-meta">Drag &amp; drop, or click to browse · max 5 MB</div>
                  </>
                )}
              </div>

              <div className="vf-warning">
                <span className="vf-warning-icon" aria-hidden="true">⏱</span>
                <span>
                  Verification for uploaded degree certificate may take{' '}
                  <strong>2 to 5 business days</strong>.
                </span>
              </div>

              <div className="form-group">
                <label>Additional Notes <span className="optional">(optional)</span></label>
                <textarea
                  className="form-control"
                  rows={3}
                  value={docNotes}
                  onChange={e => setDocNotes(e.target.value)}
                  placeholder="e.g. What exactly should the registrar confirm?"
                />
              </div>

              {docError && <div className="vf-error">⚠️ {docError}</div>}

              {billing?.billable && (
                <div className="vf-cost">
                  <span>
                    Cost: <strong>{billing.prices.archive_review} credits</strong>
                    <small> · refunded if the record can't be found</small>
                  </span>
                  <span className={billing.balance < billing.prices.archive_review ? 'vf-cost-low' : ''}>
                    Balance: {billing.balance}
                  </span>
                </div>
              )}

              <button
                type="submit"
                className="btn-submit"
                disabled={docLoading || !docFile}
              >
                {docLoading ? (
                  <><div className="submit-spinner" /> Submitting...</>
                ) : (
                  <>🔍 SUBMIT VERIFICATION</>
                )}
              </button>
            </form>

            {/* ── The "(OR)" divider ── */}
            <div className="vf-or" aria-hidden="true">
              <span className="vf-or-line" />
              <span className="vf-or-label">(OR)</span>
              <span className="vf-or-line" />
            </div>

            {/* ── Type the details ── */}
            <form
              className="vf-panel vf-panel-details"
              onSubmit={handleSubmit}
            >
              <div className="vf-panel-head">
                <h3 className="vf-panel-title">
                  <span className="vf-panel-icon" aria-hidden="true">📝</span>
                  Enter the details instead
                </h3>
                <p className="vf-panel-desc">
                  If the graduate's record exists in our digital registry, verification will be instant.
                </p>
              </div>

              {error && (
                <div className="vf-error">
                  ⚠️ {error}
                </div>
              )}

              {/* Degree */}
              <div className="form-group">
                <label>Degree / Programme</label>
                {degLoading ? (
                  <select className="form-control" disabled>
                    <option>Loading degrees...</option>
                  </select>
                ) : degrees.length === 0 ? (
                  <select className="form-control" disabled>
                    <option>No degrees configured for this university</option>
                  </select>
                ) : (
                  <select
                    className="form-control"
                    value={formData.degree}
                    onChange={(e) => set('degree', e.target.value)}
                    required
                  >
                    {degrees.map(d => (
                      <option key={d.id} value={d.name}>{d.name}</option>
                    ))}
                  </select>
                )}
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Graduate's Full Name</label>
                  <input
                    type="text"
                    className="form-control"
                    value={formData.graduateName}
                    onChange={(e) => set('graduateName', e.target.value)}
                    placeholder="e.g. Maung Maung"
                    required
                  />
                </div>
                <div className="form-group">
                  <label>Father's Name <span className="optional">(on certificate)</span></label>
                  <input
                    type="text"
                    className="form-control"
                    value={formData.fatherName}
                    onChange={(e) => set('fatherName', e.target.value)}
                    placeholder="e.g. U Kyaw Zin"
                    required
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Year of Graduation</label>
                <input
                  type="number"
                  className="form-control"
                  value={formData.graduationYear}
                  onChange={(e) => set('graduationYear', e.target.value)}
                  placeholder="e.g. 2023"
                  min="1950"
                  max={new Date().getFullYear() + 2}
                  required
                />
              </div>

              <div className="form-group">
                <label>Additional Notes <span className="optional">(optional)</span></label>
                <textarea
                  className="form-control"
                  value={formData.notes}
                  onChange={(e) => set('notes', e.target.value)}
                  placeholder="Any extra details to help with the enquiry..."
                  rows={3}
                />
              </div>

              {billing?.billable && (
                <div className="vf-cost">
                  <span>
                    Cost: <strong>{billing.prices.instant_check} credit{billing.prices.instant_check === 1 ? '' : 's'}</strong>
                    {mayNeedArchive && (
                      <small> · {billing.prices.archive_review} if it needs an archive review (refunded if not found)</small>
                    )}
                  </span>
                  <span className={billing.balance < billing.prices.instant_check ? 'vf-cost-low' : ''}>
                    Balance: {billing.balance}
                  </span>
                </div>
              )}

              <button
                type="submit"
                className="btn-submit"
                disabled={loading || degLoading || degrees.length === 0}
              >
                {loading ? (
                  <><div className="submit-spinner" /> Verifying...</>
                ) : (
                  <>🔍 SUBMIT VERIFICATION</>
                )}
              </button>
            </form>
          </div>

          {/* One Back button for the whole page, so neither panel owns it. */}
          <div className="vf-panels-foot">
            <button type="button" className="btn-back-sm" onClick={() => navigate(-1)}>
              ← Back
            </button>
          </div>
        </div>
      </div>

      {/* ── MAVER Footer ── */}
      <Footer />
    </div>
  );
};

export default VerificationFormPage;
