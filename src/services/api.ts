import axios from 'axios';
import { clearSession, getToken } from '../utils/auth';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  },
});

// Add token to requests if available
api.interceptors.request.use((config) => {
  // "Remember me" decides which store holds the session — check both.
  const token = localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Handle response errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;

    // Session expired / revoked — clear it and send the user to sign in again,
    // but only if they were actually signed in (avoids bouncing public pages).
    if (status === 401 && !error.config?.skipAuthRedirect) {
      const wasAuthed = !!getToken();
      clearSession();
      // The login page reads ?session=expired and explains why they are there.
      if (wasAuthed && !window.location.pathname.startsWith('/login')) {
        window.location.href = '/login?session=expired';
      }
    }

    // Give callers a consistent, human-readable message to show.
    if (!error.response) {
      error.friendlyMessage = 'Cannot reach the server. Please check your connection.';
    } else if (status === 429) {
      const retry = error.response.headers?.['retry-after'];
      error.friendlyMessage = retry
        ? `Too many attempts. Please wait ${retry} seconds and try again.`
        : 'Too many attempts. Please wait a moment and try again.';
    } else if (status === 403) {
      error.friendlyMessage = error.response.data?.message
        || 'You do not have permission to perform this action.';
    } else if (status >= 500) {
      error.friendlyMessage = 'The server ran into a problem. Please try again shortly.';
    } else {
      error.friendlyMessage = error.response.data?.message || '';
    }

    return Promise.reject(error);
  }
);

export default api;

/** Origin of the backend, derived from VITE_API_URL (strips the /api suffix). */
export const API_ORIGIN = API_URL.replace(/\/api\/?$/, '');

/**
 * Turn a stored photo_url into something the browser can actually load.
 *
 * Photos are saved as a path relative to the backend. Older records may hold
 * an absolute URL built from APP_URL — which breaks whenever APP_URL is left
 * at its default (http://localhost) or the domain changes. Both cases are
 * rewritten onto the current API origin so existing records keep working.
 */
export const resolveUploadUrl = (photoUrl?: string | null): string | null => {
  if (!photoUrl) return null;

  const path = photoUrl.startsWith('http')
    ? (() => {
        try {
          return new URL(photoUrl).pathname;
        } catch {
          return null;
        }
      })()
    : photoUrl;

  if (!path) return photoUrl;
  if (!path.includes('/uploads/')) return photoUrl;

  return `${API_ORIGIN}${path.startsWith('/') ? '' : '/'}${path}`;
};

// Auth API
export const authAPI = {
  login: (email: string, password: string) =>
    api.post('/login', { email, password }),
  
  register: (data: any) =>
    api.post('/register', data),

  /** Ask for a reset link. The API answers identically for unknown addresses. */
  forgotPassword: (email: string) =>
    api.post('/forgot-password', { email }),

  resetPassword: (data: {
    token: string;
    email: string;
    password: string;
    password_confirmation: string;
  }) =>
    api.post('/reset-password', data),

  // Signing out of an already-expired session 401s; that is fine here, so it
  // must not trigger the global "session expired" redirect.
  // The token is passed explicitly because signOut() clears it from storage
  // before this request runs.
  logout: (token?: string | null) =>
    api.post('/logout', null, {
      skipAuthRedirect: true,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    } as any),

  me: () =>
    api.get('/me'),

  /** Current session limits. Also the keep-alive while someone is active. */
  session: () =>
    api.get('/session'),
};

// University API
export const universityAPI = {
  search: (query: string) =>
    api.get('/universities/search', { params: { q: query } }),
  
  getAll: (params?: any) =>
    api.get('/universities', { params }),
  
  getOne: (id: number) =>
    api.get(`/universities/${id}`),
  
  create: (data: any) =>
    api.post('/universities', data),
  
  update: (id: number, data: any) =>
    api.put(`/universities/${id}`, data),
  
  delete: (id: number) =>
    api.delete(`/universities/${id}`),
  
  stats: () =>
    api.get('/universities/stats'),

  uploadLogo: (file: File) => {
    const form = new FormData();
    form.append('logo', file);
    return api.post('/universities/upload-logo', form, {
      headers: { 'Content-Type': 'multipart/form-data', Accept: 'application/json' },
    });
  },
};

// Student API
export const studentAPI = {
  getAll: (params?: any) =>
    api.get('/students', { params }),
  
  getOne: (id: number) =>
    api.get(`/students/${id}`),
  
  create: (data: any) =>
    api.post('/students', data),
  
  update: (id: number, data: any) =>
    api.put(`/students/${id}`, data),
  
  delete: (id: number) =>
    api.delete(`/students/${id}`),
  
  bulkUpload: (universityId: number, students: any[]) =>
    api.post('/students/bulk-upload', { university_id: universityId, students }),

  uploadPhoto: (file: File) => {
    const form = new FormData();
    form.append('photo', file);
    // Accept must stay explicit: without it the server can't tell this is an
    // API call and answers auth failures with a redirect instead of JSON.
    return api.post('/students/upload-photo', form, {
      headers: { 'Content-Type': 'multipart/form-data', Accept: 'application/json' },
    });
  },
};

// Verification API
export const verificationAPI = {
  verify: (data: any) =>
    api.post('/verify', data),

  /**
   * Raise a verification request by uploading the certificate itself — the
   * path for older Myanmar-language degrees that can't be keyed into the
   * typed search form. Always comes back as `pending` for registrar review.
   */
  submitWithDocument: (universityId: number, file: File, notes?: string) => {
    const form = new FormData();
    form.append('document', file);
    form.append('university_id', String(universityId));
    if (notes) form.append('notes', notes);
    // Accept must stay explicit: without it the server can't tell this is an
    // API call and answers auth failures with a redirect instead of JSON.
    return api.post('/verify/upload', form, {
      headers: { 'Content-Type': 'multipart/form-data', Accept: 'application/json' },
    });
  },
  
  getLogs: (params?: any) =>
    api.get('/verification-logs', { params }),
  
  getRecentActivity: () =>
    api.get('/verification-logs/recent'),

  recheck: (logId: number) =>
    api.post(`/verification-logs/${logId}/recheck`),

  resolveLog: (logId: number, data: {
    action: 'approve' | 'reject';
    notes?: string;
    archive_ref?: string;
    student_id?: string;
    nrc_number?: string;
    date_of_birth?: string;
    gender?: string;
    // Required only when the request was raised by uploading a certificate,
    // which carries no graduate details of its own.
    graduate_name?: string;
    father_name?: string;
    degree?: string;
    graduation_year?: number;
  }) =>
    api.post(`/verification-logs/${logId}/resolve`, data),
};

// User API
export const userAPI = {
  getAll: (params?: any) =>
    api.get('/users', { params }),
  
  getOne: (id: number) =>
    api.get(`/users/${id}`),
  
  create: (data: any) =>
    api.post('/users', data),
  
  update: (id: number, data: any) =>
    api.put(`/users/${id}`, data),
  
  delete: (id: number) =>
    api.delete(`/users/${id}`),
};

// Registration API (verifier-organization sign up)
export const registrationAPI = {
  create: (data: any) =>
    api.post('/registrations', data),

  getAll: (params?: any) =>
    api.get('/registrations', { params }),

  updateStatus: (id: number, status: string, review_notes?: string) =>
    api.patch(`/registrations/${id}`, { status, review_notes }),
};

// Public contact form — the API emails the message to the support mailbox.
export const contactAPI = {
  send: (data: {
    name: string;
    email: string;
    country?: string;
    organization?: string;
    subject: string;
    message: string;
    not_robot: boolean;
    website?: string;
  }) =>
    api.post('/contact', data),
};

// Account activity trail (Super Admin only)
export const activityAPI = {
  getAll: (params?: any) =>
    api.get('/activity-logs', { params }),

  summary: () =>
    api.get('/activity-logs/summary'),
};


// Credits & billing
export const billingAPI = {
  summary: () => api.get('/billing/summary'),

  transactions: (params?: any) => api.get('/billing/transactions', { params }),

  myTopUps: (params?: any) => api.get('/billing/top-ups', { params }),

  requestTopUp: (data: { credits: number; reference?: string; slip_url?: string }) =>
    api.post('/billing/top-ups', data),

  uploadSlip: (file: File) => {
    const form = new FormData();
    form.append('slip', file);
    return api.post('/billing/upload-slip', form, {
      headers: { 'Content-Type': 'multipart/form-data', Accept: 'application/json' },
    });
  },

  // Online payment (Octoverse: KBZ Pay / CB Pay / A+ PIN, QR, web)
  startPayment: (credits: number) => api.post('/billing/pay', { credits }),

  payWith: (invoice: string, data: { payment_code: string; phone?: string; name?: string }) =>
    api.post(`/billing/pay/${encodeURIComponent(invoice)}`, data),

  paymentStatus: (invoice: string) => api.get(`/billing/pay/${encodeURIComponent(invoice)}`),

  // Super Admin
  adminTopUps: (params?: any) => api.get('/billing/admin/top-ups', { params }),

  recheckTopUp: (id: number) => api.post(`/billing/admin/top-ups/${id}/recheck`),

  reviewTopUp: (id: number, status: 'approved' | 'rejected', review_notes?: string) =>
    api.patch(`/billing/admin/top-ups/${id}`, { status, review_notes }),

  adjust: (userId: number, credits: number, reason: string) =>
    api.post(`/billing/admin/users/${userId}/adjust`, { credits, reason }),
};

// Degree API
export const degreeAPI = {
  getAll: (params?: any) =>
    api.get('/degrees', { params }),
  
  getOne: (id: number) =>
    api.get(`/degrees/${id}`),

  getByUniversity: (universityId: number) =>
    api.get(`/universities/${universityId}/degrees`),
  
  create: (data: any) =>
    api.post('/degrees', data),
  
  update: (id: number, data: any) =>
    api.put(`/degrees/${id}`, data),
  
  delete: (id: number) =>
    api.delete(`/degrees/${id}`),
};

/** @deprecated use resolveUploadUrl */
export const resolvePhotoUrl = resolveUploadUrl;
