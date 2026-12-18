/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, lazy, Suspense } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate, Outlet, useParams, useNavigate, useLocation, useSearchParams } from "react-router-dom";
const HFFormView = lazy(() => import("./components/forms/HFFormView"));
import { getAllPatients } from "../api/patientApi";
import api from "../api/axios";
import { mapPatientRecords } from "./utils/patientMapper";

const Dashboard = lazy(() => import("./components/Dashboard"));
const PatientList = lazy(() => import("./components/PatientList"));
const MappingMatrix = lazy(() => import("./components/MappingMatrix"));
const PatientTimeline = lazy(() => import("./components/PatientTimeline"));
const ClinicalForm = lazy(() => import("./components/ClinicalForm"));
import NurseLogin from "./components/NurseLogin";
const NurseFollowUpReport = lazy(() => import("./components/NurseFollowUpReport"));
const UsersAndAccess = lazy(() => import("./components/rbac/UsersAndAccess"));
const RoleMaster = lazy(() => import("./components/rbac/RoleMaster"));
import ScrollToTop from "./components/ScrollToTop";
import { sanitizePayload } from "./utils/payloadSanitizer";
import { usePermissions } from "./context/PermissionContext";
import { AccessRestricted } from "./components/common/PermissionGate";
import ErrorBoundary from "./components/common/ErrorBoundary";
import GlobalGuideBot from "./components/common/GlobalGuideBot";

import {
  Heart,
  Users,
  Layers,
  LayoutDashboard,
  LogOut,
  PhoneCall,
  UserCog,
  ShieldCheck,
  KeyRound,
  X,
} from "lucide-react";

function isJwtTokenValid(token) {
  if (!token || typeof token !== "string") return false;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64));
    if (payload?.exp && Number(payload.exp) * 1000 <= Date.now()) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getValidStoredToken() {
  const token = sessionStorage.getItem("token") || localStorage.getItem("token");
  if (!token) return null;
  if (!isJwtTokenValid(token)) {
    sessionStorage.removeItem("token");
    sessionStorage.removeItem("user");
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    return null;
  }
  return token;
}

// Protected Route Guard
function ProtectedRoute() {
  const token = getValidStoredToken();
  const location = useLocation();

  if (!token) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <Outlet />;
}

// Role-based Permission Route Guard
function PermissionRoute({ module, action = 'view', anyOf = null, children }) {
  const { can, canAny, permissionsLoaded } = usePermissions();
  if (!permissionsLoaded) {
    return (
      <div className="p-12 text-center bg-white rounded-2xl border border-slate-200 shadow-xs my-6 max-w-md mx-auto">
        <div className="w-7 h-7 border-3 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
        <p className="text-xs font-bold text-slate-600 uppercase tracking-wider">Verifying Access Permissions...</p>
      </div>
    );
  }
  const allowed = Array.isArray(anyOf) ? canAny(anyOf) : can(module, action);
  if (!allowed) {
    return <AccessRestricted />;
  }
  return children ? <>{children}</> : <Outlet />;
}

const REGISTRY_MODULE_BY_FORM_TYPE = {
  HF: 'HF_REGISTRY',
  STEMI: 'STEMI_REGISTRY',
  NSTEMI: 'NSTEMI_REGISTRY',
  CABG: 'CABG_REGISTRY'
};

const PATIENT_DIRECTORY_PERMS = [
  ['PATIENT_REGISTRATION', 'view'],
  ['LONGITUDINAL_PROFILE', 'view'],
  ['HF_REGISTRY', 'view'],
  ['STEMI_REGISTRY', 'view'],
  ['NSTEMI_REGISTRY', 'view'],
  ['CABG_REGISTRY', 'view']
];

function NavTabButton({ id, active, onClick, icon: Icon, label }) {
  return (
    <button
      id={id}
      type="button"
      onClick={onClick}
      className={`px-3.5 py-3 text-xs transition-all flex items-center gap-2 border-b-[3px] -mb-px whitespace-nowrap cursor-pointer ${active
        ? 'border-teal-600 text-teal-700 bg-teal-50/80 font-bold rounded-t-md'
        : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50 font-semibold'
        }`}
    >
      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-teal-600' : 'text-slate-400'}`} />
      <span>{label}</span>
    </button>
  );
}

// Main Application Layout Container
function MainLayout({ records, nurse, onLogout }) {
  const navigate = useNavigate();
  const location = useLocation();
  const path = location.pathname;
  const { user: permUser, can, canAny } = usePermissions();

  const currentUser = permUser || nurse;
  const username = currentUser?.username || currentUser?.name || currentUser?.full_name || 'User';
  const displayName = currentUser?.full_name || currentUser?.name || currentUser?.username || 'Clinician Admin';
  const userRole = currentUser?.role || 'USER';
  const userInitial = username.trim().charAt(0).toUpperCase() || 'U';

  const canViewDashboard = canAny([
    ['EXECUTIVE_DASHBOARD', 'view'],
    ['FINANCIAL_DASHBOARD', 'view'],
    ['HF_REGISTRY', 'approve'],
    ['STEMI_REGISTRY', 'approve'],
    ['NSTEMI_REGISTRY', 'approve']
  ]);
  const canViewPatients = canAny(PATIENT_DIRECTORY_PERMS);
  const canViewFollowup = can('FOLLOWUP_MODULE', 'view') && canAny([
    ['HF_REGISTRY', 'view'],
    ['STEMI_REGISTRY', 'view'],
    ['NSTEMI_REGISTRY', 'view'],
    ['CABG_REGISTRY', 'view']
  ]);
  const canViewUsers = can('USERS_ACCESS', 'view');
  const canViewRoles = can('ROLE_MASTER', 'view');

  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [cpForm, setCpForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [cpStatus, setCpStatus] = useState({ type: '', message: '' });
  const [cpSubmitting, setCpSubmitting] = useState(false);

  const openChangePasswordModal = () => {
    setCpForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    setCpStatus({ type: '', message: '' });
    setShowChangePasswordModal(true);
  };

  const handleChangePasswordSubmit = async (e) => {
    e.preventDefault();
    setCpStatus({ type: '', message: '' });
    const { currentPassword, newPassword, confirmPassword } = cpForm;
    if (!currentPassword || !newPassword || !confirmPassword) {
      setCpStatus({ type: 'error', message: 'All password fields are required.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setCpStatus({ type: 'error', message: 'New password and confirmation do not match.' });
      return;
    }
    const rulesPassed =
      newPassword.length >= 8 &&
      /[A-Z]/.test(newPassword) &&
      /[a-z]/.test(newPassword) &&
      /[0-9]/.test(newPassword) &&
      /[^A-Za-z0-9\s]/.test(newPassword);
    if (!rulesPassed) {
      setCpStatus({
        type: 'error',
        message: 'New password must be at least 8 characters with uppercase, lowercase, number, and symbol.'
      });
      return;
    }

    setCpSubmitting(true);
    try {
      const res = await api.put('/auth/change-password', { currentPassword, newPassword });
      setCpStatus({ type: 'success', message: res.data?.message || 'Password updated successfully.' });
      setCpForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setTimeout(() => {
        setShowChangePasswordModal(false);
        setCpStatus({ type: '', message: '' });
      }, 1200);
    } catch (err) {
      setCpStatus({
        type: 'error',
        message: err.response?.data?.message || err.message || 'Failed to update password.'
      });
    } finally {
      setCpSubmitting(false);
    }
  };

  // Active patient ID if URL is /patient/:id
  const matchPatient = path.match(/^\/patient\/([^/]+)/);
  const selectedPatientId = matchPatient ? matchPatient[1] : null;
  const activePatientRecord = selectedPatientId ? records.find((r) => String(r?.patient?.id) === String(selectedPatientId)) : null;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
      {/* Slim Top Brand Header */}
      <header className="bg-slate-900 text-white border-b border-slate-800 shrink-0 relative z-20">
        <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex justify-between items-center gap-4">
          <div className="flex items-center gap-3 cursor-pointer min-w-0" onClick={() => navigate('/dashboard')}>
            <div className="w-8 h-8 bg-teal-600/20 border border-teal-500/40 text-teal-400 rounded-lg flex items-center justify-center shrink-0">
              <Heart className="w-4 h-4 fill-teal-500/20" />
            </div>
            <div className="flex items-center gap-3 flex-wrap min-w-0">
              <h1 className="text-sm sm:text-[15px] tracking-tight text-white font-extrabold whitespace-nowrap">
                CARE CARDIOVASCULAR REGISTRY
              </h1>

            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Profile Pill with Circular Initial Avatar */}
            <div
              className="flex items-center gap-2.5 bg-slate-800/90 border border-slate-700/70 rounded-lg pl-2 pr-3 py-1"
              title={`${displayName} (@${username}) • ${userRole}`}
            >
              <div className="relative w-7 h-7 rounded-full bg-teal-600 text-white text-xs font-black flex items-center justify-center border border-teal-400/50 shadow-2xs shrink-0">
                <span>{userInitial}</span>
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-400 rounded-full ring-2 ring-slate-900"></span>
              </div>
              <div className="text-left hidden sm:block leading-tight">
                <span className="block text-xs font-bold text-slate-100 leading-none">{username}</span>
                <span className="block text-[9px] text-slate-400 font-semibold mt-0.5 uppercase tracking-wide">{userRole}</span>
              </div>
            </div>

            <button
              id="btn-change-password"
              onClick={openChangePasswordModal}
              className="px-2.5 py-1.5 bg-slate-800/70 hover:bg-slate-700/80 text-slate-200 hover:text-teal-300 border border-slate-700 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
              title="Change Password"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Password</span>
            </button>

            <button
              id="btn-logout"
              onClick={onLogout}
              className="px-3 py-1.5 bg-slate-800/70 hover:bg-red-950/40 text-slate-200 hover:text-red-300 border border-slate-700 hover:border-red-500/40 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 cursor-pointer"
              title="Secure Log Out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>
      </header>

      {showChangePasswordModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden">
            <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-teal-400" />
                <h2 className="text-sm font-bold">Change Account Password</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowChangePasswordModal(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close Change Password Modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleChangePasswordSubmit} className="p-5 space-y-3.5 text-xs">
              {cpStatus.message && (
                <div className={`p-2.5 rounded-lg border font-medium ${cpStatus.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}>
                  {cpStatus.message}
                </div>
              )}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Current Password</label>
                <input
                  type="password"
                  value={cpForm.currentPassword}
                  onChange={(e) => setCpForm((prev) => ({ ...prev, currentPassword: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  required
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">New Password</label>
                <input
                  type="password"
                  value={cpForm.newPassword}
                  onChange={(e) => setCpForm((prev) => ({ ...prev, newPassword: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  required
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Minimum 8 characters, including uppercase, lowercase, number, and symbol.
                </p>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Confirm New Password</label>
                <input
                  type="password"
                  value={cpForm.confirmPassword}
                  onChange={(e) => setCpForm((prev) => ({ ...prev, confirmPassword: e.target.value }))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  required
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowChangePasswordModal(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-600 font-semibold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={cpSubmitting}
                  className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold disabled:opacity-50 cursor-pointer"
                >
                  {cpSubmitting ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Crisp White Underline-Tab Navigation Bar */}
      <nav className="bg-white border-b border-slate-200 shadow-2xs sticky top-0 z-30">
        <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {/* Left Group: Clinical Navigation Tabs */}
          <div className="flex items-center gap-1.5 shrink-0">
            {canViewDashboard && (
              <NavTabButton
                id="nav-dash"
                active={path === '/dashboard' || path === '/'}
                onClick={() => navigate('/dashboard')}
                icon={LayoutDashboard}
                label="Executive Dashboard"
              />
            )}

            {canViewPatients && (
              <NavTabButton
                id="nav-patients"
                active={path === '/patients' || path.startsWith('/patient/')}
                onClick={() => navigate('/patients')}
                icon={Users}
                label="Master Patient Registry"
              />
            )}

            {canViewFollowup && (
              <NavTabButton
                id="nav-nurse-followup"
                active={path === '/nurse-followup'}
                onClick={() => navigate('/nurse-followup')}
                icon={PhoneCall}
                label="Nurse Follow-Up Report"
              />
            )}
          </div>

          {/* Right Group: Active Patient Scope & Administration Tabs */}
          <div className="flex items-center gap-1.5 shrink-0">
            {selectedPatientId && activePatientRecord && (
              <div className="hidden lg:flex items-center gap-2 bg-slate-900 text-white px-2.5 py-1 rounded-md border border-slate-800 text-[11px] shadow-2xs mr-2">
                <span className="w-1.5 h-1.5 bg-teal-400 rounded-full animate-pulse"></span>
                <span className="font-bold text-slate-200">{activePatientRecord.patient.name}</span>
                <span className="text-[10px] text-slate-400 font-semibold">(MR: {activePatientRecord.patient.mrNo})</span>
                <button
                  id="aside-view-portfolio"
                  onClick={() => navigate(`/patient/${selectedPatientId}`)}
                  className={`ml-1 px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${path === `/patient/${selectedPatientId}` ? 'bg-teal-600 text-white' : 'bg-slate-800 text-teal-400 hover:bg-slate-700'
                    }`}
                >
                  View Timeline
                </button>
              </div>
            )}

            {canViewUsers && (
              <NavTabButton
                id="nav-users-access"
                active={path === '/users-access'}
                onClick={() => navigate('/users-access')}
                icon={UserCog}
                label="Users & Access"
              />
            )}

            {canViewRoles && (
              <NavTabButton
                id="nav-role-master"
                active={path === '/role-master'}
                onClick={() => navigate('/role-master')}
                icon={ShieldCheck}
                label="Role Master"
              />
            )}
          </div>
        </div>
      </nav>

      {/* Main Full-Width Content Area */}
      <main className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 flex-1">
        <Outlet />
      </main>

      <footer className="bg-white border-t border-slate-200 py-3.5 shrink-0 text-center text-slate-400 text-xs">
        <div className="max-w-[1600px] mx-auto px-4">
          <span>CARE Clinical Registry Portal • Fully verified according to standard guidelines & medical data quality practices.</span>
        </div>
      </footer>
      {false && <GlobalGuideBot records={records} />}
    </div>
  );
}

// Page Components
function DashboardPage() {
  return <Dashboard />;
}

function RedirectToPatientTimeline() {
  const { id } = useParams();
  return <Navigate to={id ? `/patient/${id}` : '/patients'} replace />;
}

function PatientListPage({ records, loadPatients }) {
  const navigate = useNavigate();
  const [fetching, setFetching] = useState(records.length === 0);

  useEffect(() => {
    let active = true;
    async function sync() {
      if (records.length > 0) return;
      setFetching(true);
      await loadPatients();
      if (active) setFetching(false);
    }
    sync();
    return () => { active = false; };
  }, []);

  if (fetching && records.length === 0) {
    return (
      <div className="p-12 text-center bg-white rounded-2xl border border-slate-200 shadow-xs my-6">
        <div className="w-8 h-8 border-3 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
        <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">Loading Master Patient Registry...</p>
      </div>
    );
  }

  return (
    <PatientList
      patients={records}
      onRegisterPatient={async (newRecord) => {
        await loadPatients();
        const pid =
          newRecord?.patient?.id ||
          newRecord?.reg_patient_id ||
          newRecord?.patient_id ||
          newRecord?.id ||
          (typeof newRecord === 'number' || typeof newRecord === 'string' ? newRecord : null);
        if (pid) navigate(`/patient/${pid}`);
      }}
      onUpdatePatient={async () => {
        await loadPatients();
      }}
      onSelectPatient={(id) => navigate(`/patient/${id}`)}
      onAddEventClick={(regPatientId, formType) => navigate(`/patient/${regPatientId}/edit?formType=${formType}`)}
      onBack={() => navigate('/dashboard')}
    />
  );
}

import { useAlert } from "./context/AlertContext";

function PatientTimelinePage({ records, loadPatients }) {
  const params = useParams();
  const regPatientId = params.id || params.regPatientId;
  const navigate = useNavigate();
  const { showAlert, showConfirm } = useAlert();
  const [fetchingPatients, setFetchingPatients] = useState(records.length === 0);

  useEffect(() => {
    if (records.length === 0 && loadPatients) {
      setFetchingPatients(true);
      loadPatients().finally(() => setFetchingPatients(false));
    } else {
      setFetchingPatients(false);
    }
  }, [records.length]);

  const record = records.find((r) => String(r?.patient?.id) === String(regPatientId)) || null;

  if (fetchingPatients && !record) {
    return (
      <div className="p-8 text-center bg-white rounded-xl border border-slate-200 text-slate-600 font-semibold text-sm">
        Loading patient clinical portfolio...
      </div>
    );
  }

  if (!record) {
    return (
      <div className="p-8 text-center bg-white rounded-xl border border-slate-200">
        <h3>Patient Portfolio Not Found</h3>
        <p className="text-slate-500 text-sm mt-2 mb-4">Patient record ID #{regPatientId} could not be located.</p>
        <button onClick={() => navigate('/patients')} className="px-4 py-2 bg-blue-600 text-white rounded-xl font-bold text-xs">
          Return to Master Patient Registry
        </button>
      </div>
    );
  }

  const handleDeleteClinicalEvent = async (eventId, type, hfId) => {
    const isConfirmed = await showConfirm({
      type: 'delete',
      title: 'Soft-Delete Clinical Event?',
      message: 'Are you sure you want to soft-delete this clinical record? This record will be archived as read-only.',
      confirmText: 'Delete Record',
      cancelText: 'Cancel'
    });

    if (!isConfirmed) return;

    const targetHfId = hfId || eventId;
    if (type === 'HF' || type === 'HF Assessment') {
      try {
        await api.delete(`/hf-registry/${targetHfId}`);
        await showAlert({
          type: 'success',
          title: 'Record Soft-Deleted',
          message: 'HF Registry record soft-deleted successfully.'
        });
        loadPatients();
        return;
      } catch (err) {
        console.error('Error soft-deleting HF record:', err);
        showAlert({
          type: 'danger',
          title: 'Deletion Failed',
          message: err.response?.data?.message || 'Failed to soft-delete record.'
        });
        return;
      }
    } else if (type === 'STEMI') {
      try {
        await api.delete(`/stemi/${targetHfId}`);
        await showAlert({
          type: 'success',
          title: 'Record Soft-Deleted',
          message: 'STEMI Registry record soft-deleted successfully.'
        });
        loadPatients();
        return;
      } catch (err) {
        console.error('Error soft-deleting STEMI record:', err);
        showAlert({
          type: 'danger',
          title: 'Deletion Failed',
          message: err.response?.data?.message || 'Failed to soft-delete STEMI record.'
        });
        return;
      }
    } else if (type === 'NSTEMI') {
      try {
        await api.delete(`/nstemi/${targetHfId}`);
        await showAlert({
          type: 'success',
          title: 'Record Soft-Deleted',
          message: 'NSTEMI Registry record soft-deleted successfully.'
        });
        loadPatients();
        return;
      } catch (err) {
        console.error('Error soft-deleting NSTEMI record:', err);
        showAlert({
          type: 'danger',
          title: 'Deletion Failed',
          message: err.response?.data?.message || 'Failed to soft-delete NSTEMI record.'
        });
        return;
      }
    }
  };

  return (
    <PatientTimeline
      record={record}
      onBack={() => navigate('/patients')}
      onAddEventClick={(formType) => navigate(`/patient/${regPatientId}/edit?formType=${formType}`)}
      onEditEventClick={(hfId, formType = 'HF') => navigate(`/patient/${regPatientId}/edit/${hfId}?formType=${formType}`)}
      onViewEventDetails={(evt, type) => {
        const targetHfId = evt.hf_id || evt.hfId || evt.id;
        const eventType = evt.type || type || 'HF';
        navigate(`/patient/${regPatientId}/view/${targetHfId}?formType=${eventType}`, { state: { from: `/patient/${regPatientId}` } });
      }}
      onDeleteEvent={handleDeleteClinicalEvent}
      onRefreshPatient={loadPatients}
    />
  );
}

function EditFormPage({ records, loadPatients }) {
  const params = useParams();
  const regPatientId = params.id || params.regPatientId;
  const hfId = params.hfId;
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const formType = searchParams.get('formType') || 'HF';
  const [editingRecord, setEditingRecord] = useState(null);
  const [editFetchError, setEditFetchError] = useState(null);
  const [loading, setLoading] = useState(!!hfId);
  const [fetchingPatients, setFetchingPatients] = useState(records.length === 0);
  const { showAlert } = useAlert();
  const { can, permissionsLoaded } = usePermissions();

  const upperFormType = String(formType || 'HF').toUpperCase();
  const regModule = REGISTRY_MODULE_BY_FORM_TYPE[upperFormType] || 'HF_REGISTRY';
  const requiredAction = hfId ? 'edit' : 'create';
  const isPermitted = can(regModule, requiredAction);
  const isSupportedSaveType = upperFormType === 'HF' || upperFormType === 'STEMI' || upperFormType === 'NSTEMI';

  useEffect(() => {
    if (records.length === 0 && loadPatients) {
      setFetchingPatients(true);
      loadPatients().finally(() => setFetchingPatients(false));
    } else {
      setFetchingPatients(false);
    }
  }, [records.length]);

  const activePatientRecord = records.find((r) => String(r?.patient?.id) === String(regPatientId)) || null;

  useEffect(() => {
    if (!hfId || !isSupportedSaveType || (permissionsLoaded && !isPermitted)) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    async function fetchEditData() {
      try {
        setLoading(true);
        setEditFetchError(null);
        const endpoint = upperFormType === 'NSTEMI' ? `/nstemi/${hfId}` : (upperFormType === 'STEMI' ? `/stemi/${hfId}` : `/hf-assessment/${hfId}`);
        const response = await api.get(endpoint);
        if (cancelled) return;
        if (response.data && response.data.success && response.data.data) {
          setEditingRecord(response.data.data);
        } else {
          setEditFetchError(response.data?.message || `Failed to load ${upperFormType} assessment record #${hfId}.`);
        }
      } catch (err) {
        if (cancelled) return;
        console.error(`Error fetching ${formType} assessment for editing:`, err);
        setEditFetchError(err.response?.data?.message || `Could not retrieve ${upperFormType} assessment #${hfId}. Editing aborted to prevent blank-data overwrite.`);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    fetchEditData();
    return () => { cancelled = true; };
  }, [hfId, upperFormType, isSupportedSaveType, permissionsLoaded, isPermitted]);

  if (permissionsLoaded && !isPermitted) {
    return (
      <AccessRestricted
        title="Clinical Form Action Restricted"
        message={`Your current role does not have '${requiredAction}' permission for ${formType} Registry records.`}
      />
    );
  }

  if (loading || fetchingPatients) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center shadow-xs my-6 max-w-xl mx-auto">
        <div className="w-9 h-9 border-3 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
        <h3 className="text-slate-800 font-bold text-sm sm:text-base">Loading {formType} Assessment Record...</h3>
        <p className="text-xs text-slate-500 mt-1">Retrieving clinical findings, medications, and registry parameters.</p>
      </div>
    );
  }

  if (editFetchError) {
    return (
      <div className="p-8 text-center bg-white rounded-xl border border-red-200 max-w-xl mx-auto my-6 space-y-3">
        <h3 className="text-red-700 font-bold text-base">Unable to Load Assessment for Editing</h3>
        <p className="text-xs text-slate-600">{editFetchError}</p>
        <div className="flex justify-center gap-3 pt-2">
          <button onClick={() => navigate(`/patient/${regPatientId}`)} className="px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer">
            Back to Patient Portfolio
          </button>
        </div>
      </div>
    );
  }

  if (!activePatientRecord) {
    return (
      <div className="p-8 text-center bg-white rounded-xl border border-slate-200">
        <h3>Patient Record Not Found</h3>
        <button onClick={() => navigate('/patients')} className="mt-4 px-4 py-2 bg-blue-600 text-white rounded-xl text-xs font-bold">
          Return to Patients
        </button>
      </div>
    );
  }

  return (
    <ClinicalForm
      patientRecord={activePatientRecord}
      formType={formType}
      editingRecord={editingRecord}
      onCancel={() => (window.history.length > 1 ? navigate(-1) : navigate('/patients'))}
      onSave={async (eventData, type) => {
        const upperType = String(type || '').toUpperCase();
        if (upperType === 'HF') {
          try {
            const sanitizedData = sanitizePayload(eventData);
            const isDraft = eventData.isDraft === true;
            const rawEditId = hfId || eventData.id || eventData.hf_id || editingRecord?.id;
            const targetEditId = (rawEditId && !String(rawEditId).startsWith('hfa-') && !isNaN(Number(rawEditId))) ? Number(rawEditId) : null;
            let res;
            if (isDraft) {
              res = targetEditId
                ? await api.put(`/hf-assessment/${targetEditId}`, { ...sanitizedData, id: targetEditId, isDraft: true })
                : await api.post('/hf-assessment/draft', { ...sanitizedData, isDraft: true });
              const regNo = res.data?.data?.hf_registry_no || 'HF Draft';
              await showAlert({
                type: 'info',
                title: 'Draft Saved',
                message: `Draft saved successfully (Registry No: ${regNo}). You can resume and complete it anytime.`
              });
            } else {
              res = targetEditId
                ? await api.put(`/hf-assessment/${targetEditId}`, { ...sanitizedData, id: targetEditId, isDraft: false })
                : await api.post('/hf-assessment', { ...sanitizedData, isDraft: false });
              await showAlert({
                type: 'success',
                title: 'Submission Successful',
                message: 'Heart Failure Assessment details submitted and finalized in database successfully.'
              });
            }
            await loadPatients();
            navigate(`/patient/${regPatientId}`);
          } catch (err) {
            console.error('Error saving HF assessment:', err);
            await showAlert({
              type: 'danger',
              title: 'Save Failed',
              message: err.response?.data?.message || 'Failed to save Heart Failure Assessment details.'
            });
            return;
          }
        } else if (upperType === 'NSTEMI') {
          try {
            const sanitizedData = sanitizePayload(eventData);
            const isDraft = eventData.isDraft === true;
            const payload = { ...sanitizedData, status: isDraft ? 'draft' : 'final' };
            let response;
            if (hfId) {
              response = await api.put(`/nstemi/${hfId}`, payload);
            } else {
              response = await api.post('/nstemi', payload);
            }
            if (response.data && response.data.success) {
              const regNo = response.data?.data?.acs_no || eventData.acs_no || 'NSTEMI Draft';
              if (isDraft) {
                await showAlert({
                  type: 'info',
                  title: 'Draft Saved',
                  message: `Draft saved successfully (Registry No: ${regNo}). You can resume and complete it anytime.`
                });
              } else {
                await showAlert({
                  type: 'success',
                  title: 'Submission Successful',
                  message: 'NSTEMI Registry record submitted and finalized in database successfully.'
                });
              }
              await loadPatients();
              navigate(`/patient/${regPatientId}`);
            } else {
              await showAlert({
                type: 'danger',
                title: 'Save Failed',
                message: response.data?.message || 'Failed to save NSTEMI record.'
              });
              return;
            }
          } catch (err) {
            console.error('Error saving NSTEMI:', err);
            await showAlert({
              type: 'danger',
              title: 'Error',
              message: err.response?.data?.message || 'Error saving NSTEMI record. Please check backend connection.'
            });
            return;
          }
        } else if (upperType === 'STEMI') {
          try {
            const sanitizedData = sanitizePayload(eventData);
            const isDraft = eventData.isDraft === true;
            const payload = { ...sanitizedData, status: isDraft ? 'draft' : 'final' };
            let response;
            if (hfId) {
              response = await api.put(`/stemi/${hfId}`, payload);
            } else {
              response = await api.post('/stemi', payload);
            }
            if (response.data && response.data.success) {
              const regNo = response.data?.data?.acs_no || eventData.acs_no || 'STEMI Draft';
              if (isDraft) {
                await showAlert({
                  type: 'info',
                  title: 'Draft Saved',
                  message: `Draft saved successfully (Registry No: ${regNo}). You can resume and complete it anytime.`
                });
              } else {
                await showAlert({
                  type: 'success',
                  title: 'Submission Successful',
                  message: 'STEMI Registry record submitted and finalized in database successfully.'
                });
              }
              await loadPatients();
              navigate(`/patient/${regPatientId}`);
            } else {
              await showAlert({
                type: 'danger',
                title: 'Save Failed',
                message: response.data?.message || 'Failed to save STEMI record.'
              });
              return;
            }
          } catch (err) {
            console.error('Error saving STEMI:', err);
            await showAlert({
              type: 'danger',
              title: 'Error',
              message: err.response?.data?.message || 'Error saving STEMI record. Please check backend connection.'
            });
            return;
          }
        } else {
          await showAlert({
            type: 'warning',
            title: 'Form Type Not Configured',
            message: `${type || formType} module storage API is not configured yet.`
          });
          return;
        }
      }}
      onBackPatients={() => navigate(`/patient/${regPatientId}`)}
    />
  );
}

function MappingMatrixPage() {
  return <MappingMatrix />;
}

export default function App() {
  const [records, setRecords] = useState([]);
  const { canAny, refreshPermissions, clearPermissions, permissionsLoaded } = usePermissions();
  const [nurse, setNurse] = useState(() => {
    try {
      if (!getValidStoredToken()) return null;
      const uStr = sessionStorage.getItem('user') || localStorage.getItem('user');
      return uStr ? JSON.parse(uStr) : null;
    } catch (e) {
      return null;
    }
  });

  const loadPatients = async () => {
    try {
      const response = await getAllPatients();
      if (response.success) {
        const mappedPatients = mapPatientRecords(response.data);
        setRecords(mappedPatients);
        return mappedPatients;
      }
    } catch (error) {
      console.error('Failed to load patients:', error);
    }
    return [];
  };

  useEffect(() => {
    const token = getValidStoredToken();
    if ((token || nurse) && permissionsLoaded) {
      if (canAny(PATIENT_DIRECTORY_PERMS)) {
        loadPatients();
      }
    }
  }, [nurse, permissionsLoaded, canAny]);

  const handleLogout = () => {
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('user');
    sessionStorage.clear();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    clearPermissions();
    setNurse(null);
    window.location.href = '/login';
  };

  // 10-minute idle session timeout
  useEffect(() => {
    if (!nurse) return;
    const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
    let idleTimer;

    const resetIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        handleLogout();
      }, IDLE_TIMEOUT_MS);
    };

    const activityEvents = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart', 'click'];
    activityEvents.forEach((evt) => window.addEventListener(evt, resetIdleTimer, { passive: true }));
    resetIdleTimer();

    return () => {
      if (idleTimer) clearTimeout(idleTimer);
      activityEvents.forEach((evt) => window.removeEventListener(evt, resetIdleTimer));
    };
  }, [nurse]);

  const getDefaultLandingRoute = () => {
    if (canAny([['EXECUTIVE_DASHBOARD', 'view'], ['FINANCIAL_DASHBOARD', 'view'], ['HF_REGISTRY', 'approve'], ['STEMI_REGISTRY', 'approve'], ['NSTEMI_REGISTRY', 'approve']])) {
      return '/dashboard';
    }
    if (canAny(PATIENT_DIRECTORY_PERMS)) {
      return '/patients';
    }
    if (canAny([['FOLLOWUP_MODULE', 'view'], ['HF_REGISTRY', 'view'], ['STEMI_REGISTRY', 'view'], ['NSTEMI_REGISTRY', 'view'], ['CABG_REGISTRY', 'view']])) {
      return '/nurse-followup';
    }
    if (canAny([['USERS_ACCESS', 'view'], ['USERS_ACCESS', 'create'], ['USERS_ACCESS', 'edit']])) {
      return '/users-access';
    }
    if (canAny([['ROLE_MASTER', 'view'], ['ROLE_MASTER', 'create'], ['ROLE_MASTER', 'edit']])) {
      return '/role-master';
    }
    return '/patients';
  };

  return (
    <Router>
      <ScrollToTop />
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm font-semibold">
              Loading module...
            </div>
          }
        >
          <Routes>
          <Route
            path="/login"
            element={
              nurse && getValidStoredToken() ? <Navigate to={getDefaultLandingRoute()} replace /> : (
                <NurseLogin
                  onLoginSuccess={(userData) => {
                    setNurse(userData);
                    refreshPermissions(userData);
                  }}
                />
              )
            }
          />

          <Route element={<ProtectedRoute />}>
            <Route element={<MainLayout records={records} nurse={nurse} onLogout={handleLogout} />}>
              <Route path="/" element={<Navigate to={getDefaultLandingRoute()} replace />} />
              <Route
                path="/dashboard"
                element={
                  <PermissionRoute
                    anyOf={[
                      ['EXECUTIVE_DASHBOARD', 'view'],
                      ['FINANCIAL_DASHBOARD', 'view'],
                      ['HF_REGISTRY', 'approve'],
                      ['STEMI_REGISTRY', 'approve'],
                      ['NSTEMI_REGISTRY', 'approve']
                    ]}
                  >
                    <DashboardPage />
                  </PermissionRoute>
                }
              />
              <Route path="/clinical-dashboard" element={<Navigate to="/dashboard" replace />} />

              <Route
                path="/patients"
                element={
                  <PermissionRoute anyOf={PATIENT_DIRECTORY_PERMS}>
                    <PatientListPage records={records} loadPatients={loadPatients} />
                  </PermissionRoute>
                }
              />
              <Route path="/master-registry" element={<Navigate to="/patients" replace />} />

              {/* Support both :id and :regPatientId parameter names */}
              <Route
                path="/patient/:id"
                element={
                  <PermissionRoute anyOf={PATIENT_DIRECTORY_PERMS}>
                    <PatientTimelinePage records={records} loadPatients={loadPatients} />
                  </PermissionRoute>
                }
              />
              <Route
                path="/patient/:id/edit"
                element={
                  <PermissionRoute anyOf={[['HF_REGISTRY', 'create'], ['HF_REGISTRY', 'edit'], ['STEMI_REGISTRY', 'create'], ['STEMI_REGISTRY', 'edit'], ['NSTEMI_REGISTRY', 'create'], ['NSTEMI_REGISTRY', 'edit']]}>
                    <EditFormPage records={records} loadPatients={loadPatients} />
                  </PermissionRoute>
                }
              />
              <Route
                path="/patient/:id/edit/:hfId"
                element={
                  <PermissionRoute anyOf={[['HF_REGISTRY', 'edit'], ['STEMI_REGISTRY', 'edit'], ['NSTEMI_REGISTRY', 'edit']]}>
                    <EditFormPage records={records} loadPatients={loadPatients} />
                  </PermissionRoute>
                }
              />
              <Route
                path="/patient/:id/view"
                element={
                  <PermissionRoute anyOf={[['HF_REGISTRY', 'view'], ['STEMI_REGISTRY', 'view'], ['NSTEMI_REGISTRY', 'view'], ['CABG_REGISTRY', 'view']]}>
                    <RedirectToPatientTimeline />
                  </PermissionRoute>
                }
              />
              <Route
                path="/patient/:id/view/:recordId"
                element={
                  <PermissionRoute anyOf={[['HF_REGISTRY', 'view'], ['STEMI_REGISTRY', 'view'], ['NSTEMI_REGISTRY', 'view'], ['CABG_REGISTRY', 'view']]}>
                    <HFFormView />
                  </PermissionRoute>
                }
              />
              <Route
                path="/hf-form/view/:recordId"
                element={
                  <PermissionRoute anyOf={[['HF_REGISTRY', 'view'], ['STEMI_REGISTRY', 'view'], ['NSTEMI_REGISTRY', 'view'], ['CABG_REGISTRY', 'view']]}>
                    <HFFormView />
                  </PermissionRoute>
                }
              />

              <Route
                path="/mapping"
                element={
                  <PermissionRoute anyOf={PATIENT_DIRECTORY_PERMS}>
                    <MappingMatrixPage />
                  </PermissionRoute>
                }
              />
              <Route
                path="/nurse-followup"
                element={
                  <PermissionRoute
                    anyOf={[
                      ['FOLLOWUP_MODULE', 'view'],
                      ['HF_REGISTRY', 'view'],
                      ['STEMI_REGISTRY', 'view'],
                      ['NSTEMI_REGISTRY', 'view'],
                      ['CABG_REGISTRY', 'view']
                    ]}
                  >
                    <NurseFollowUpReport />
                  </PermissionRoute>
                }
              />
              <Route
                path="/users-access"
                element={
                  <PermissionRoute module="USERS_ACCESS" action="view">
                    <UsersAndAccess />
                  </PermissionRoute>
                }
              />
              <Route
                path="/role-master"
                element={
                  <PermissionRoute module="ROLE_MASTER" action="view">
                    <RoleMaster />
                  </PermissionRoute>
                }
              />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to={getDefaultLandingRoute()} replace />} />
        </Routes>
        </Suspense>
      </ErrorBoundary>
    </Router>
  );
}
