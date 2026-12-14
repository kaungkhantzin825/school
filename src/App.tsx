import { lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import ErrorBoundary from './components/ErrorBoundary';
import SessionWatcher from './components/SessionWatcher';
import SearchPage from './pages/SearchPage';
import UniversityInfoPage from './pages/UniversityInfoPage';
import VerificationFormPage from './pages/VerificationFormPage';
import VerificationResultPage from './pages/VerificationResultPage';
import ComingSoonPage from './pages/ComingSoonPage';
import ContentPage from './pages/ContentPage';
import FaqPage from './pages/FaqPage';
import ContactPage from './pages/ContactPage';


const LoginPage           = lazy(() => import('./pages/admin/LoginPage'));
const ForgotPasswordPage  = lazy(() => import('./pages/admin/ForgotPasswordPage'));
const ResetPasswordPage   = lazy(() => import('./pages/admin/ResetPasswordPage'));
const RegisterPage        = lazy(() => import('./pages/RegisterPage'));
const UserAdminDashboard  = lazy(() => import('./pages/admin/UserAdminDashboard'));
const SuperAdminDashboard = lazy(() => import('./pages/admin/SuperAdminDashboard'));
const VerifierDashboard   = lazy(() => import('./pages/verifier/VerifierDashboard'));
const PaymentReturnPage   = lazy(() => import('./pages/PaymentReturnPage'));

const PageFallback = () => (
  <div style={{
    minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
    color: '#64748b', fontFamily: 'system-ui, sans-serif', fontSize: '0.9rem',
  }}>
    Loading…
  </div>
);

function App() {
  return (
    <ErrorBoundary>
      <Router>
        <SessionWatcher />
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<SearchPage />} />
            <Route path="/university-info" element={<UniversityInfoPage />} />
            <Route path="/verification-form" element={<VerificationFormPage />} />
            <Route path="/verification-result" element={<VerificationResultPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/user/admin" element={<UserAdminDashboard />} />
            <Route path="/superadmin/admin" element={<SuperAdminDashboard />} />
            <Route path="/verifier/dashboard" element={<VerifierDashboard />} />
            <Route path="/payment/return" element={<PaymentReturnPage />} />
            <Route path="/about"   element={<ContentPage doc="about" />} />
            <Route path="/terms"   element={<ContentPage doc="terms" />} />
            <Route path="/privacy" element={<ContentPage doc="privacy" />} />
            <Route path="/faqs"    element={<FaqPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/coming-soon" element={<ComingSoonPage />} />
          </Routes>
        </Suspense>
      </Router>
    </ErrorBoundary>
  );
}

export default App;
