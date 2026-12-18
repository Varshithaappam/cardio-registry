/**
 * Whole-website RBAC capability matrix aligned to the 15 clinical & governance modules.
 * True indicates an actionable capability checkbox.
 * False indicates non-applicable for that module (rendered as '—').
 */
export const SYSTEM_MODULE_CAPABILITIES = [
  {
    key: 'EXECUTIVE_DASHBOARD',
    name: 'Executive Dashboard',
    description: 'Executive KPIs, clinical intelligence dashboards (HF/STEMI/NSTEMI) & AI 60-sec scan',
    capabilities: { view: true, create: false, edit: false, delete: false, approve: false }
  },
  {
    key: 'FINANCIAL_DASHBOARD',
    name: 'Financial Dashboard',
    description: 'Hospital cath lab costs, payer mode splits, length-of-stay & financial metrics',
    capabilities: { view: true, create: false, edit: false, delete: false, approve: false }
  },
  {
    key: 'PATIENT_REGISTRATION',
    name: 'Patient Registration & Deduplication',
    description: 'Patient registration form, demographics editing, archiving & MPI duplicate verification / merge',
    capabilities: { view: true, create: true, edit: true, delete: true, approve: false }
  },
  {
    key: 'LONGITUDINAL_PROFILE',
    name: 'Longitudinal Patient Profile',
    description: 'Patient portfolio timeline, LVEF/vitals trends & 1-minute clinical case summary',
    capabilities: { view: true, create: false, edit: false, delete: false, approve: false }
  },
  {
    key: 'HF_REGISTRY',
    name: 'Heart Failure (HF) Registry',
    description: 'HF new form addition, HF history records, attachments & HF follow-up assessments',
    capabilities: { view: true, create: true, edit: true, delete: true, approve: true }
  },
  {
    key: 'STEMI_REGISTRY',
    name: 'STEMI Registry',
    description: 'STEMI new emergency form, STEMI history records & STEMI follow-up assessments',
    capabilities: { view: true, create: true, edit: true, delete: true, approve: true }
  },
  {
    key: 'NSTEMI_REGISTRY',
    name: 'NSTEMI Registry',
    description: 'NSTEMI new clinical form, NSTEMI history records & NSTEMI follow-up assessments',
    capabilities: { view: true, create: true, edit: true, delete: true, approve: true }
  },
  {
    key: 'CABG_REGISTRY',
    name: 'CABG Registry',
    description: 'CABG new surgical form, CABG history records & CABG follow-up assessments',
    capabilities: { view: true, create: true, edit: true, delete: true, approve: true }
  },
  {
    key: 'FOLLOWUP_MODULE',
    name: 'Nurse Follow-Up Report',
    description: 'Complete Nurse Follow-Up Report worklist across all pathways, outreach calls & scheduling',
    capabilities: { view: true, create: true, edit: true, delete: false, approve: false }
  },
  {
    key: 'DECEASED_RECTIFY',
    name: 'Deceased Rectification',
    description: 'Patient portfolio deceased notice & authorizing reverting death flag (Yes -> No)',
    capabilities: { view: true, create: false, edit: true, delete: false, approve: false }
  },
  {
    key: 'CLINICAL_REPORT_EXPORT',
    name: 'Clinical Reports Export & Print',
    description: 'Registry prints & exports (HF export, STEMI/NSTEMI clinical reports & follow-up PDFs)',
    capabilities: { view: true, create: false, edit: false, delete: false, approve: false }
  },
  {
    key: 'DASHBOARD_EXPORT',
    name: 'Dashboard Export',
    description: 'Export Excel (.xlsx) & analytics reports for permitted dashboard scope',
    capabilities: { view: true, create: false, edit: false, delete: false, approve: false }
  },
  {
    key: 'AUDIT_LOGS',
    name: 'Audit Trail Logs',
    description: 'Patient Audit & Verification Trail, field-level change diffs & system audit ledger (Read-only)',
    capabilities: { view: true, create: false, edit: false, delete: false, approve: false }
  },
  {
    key: 'USERS_ACCESS',
    name: 'Users & Access',
    description: 'User account provisioning, login credentials, role assignments, password resets & activation',
    capabilities: { view: true, create: true, edit: true, delete: true, approve: false }
  },
  {
    key: 'ROLE_MASTER',
    name: 'Role Master',
    description: 'Role definitions, operational scope & granular permission matrix configuration',
    capabilities: { view: true, create: true, edit: true, delete: true, approve: false }
  }
];

export const getCapability = (moduleKey, action) => {
  const mod = SYSTEM_MODULE_CAPABILITIES.find(m => m.key === moduleKey);
  if (!mod) return false;
  return Boolean(mod.capabilities?.[action]);
};
