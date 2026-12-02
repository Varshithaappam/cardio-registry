import React from 'react';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { usePermissions } from '../../context/PermissionContext';

export default function PermissionGate({
  module,
  action = 'view',
  anyOf = null,
  fallback = null,
  children
}) {
  const { can, canAny } = usePermissions();

  const allowed = Array.isArray(anyOf) ? canAny(anyOf) : can(module, action);
  if (!allowed) {
    return fallback;
  }

  return <>{children}</>;
}

export function AccessRestricted({
  title = 'Access Restricted',
  message = 'Your current role does not have permission to view or perform actions in this section.'
}) {
  const navigate = useNavigate();

  return (
    <div className="max-w-xl mx-auto my-12 bg-white rounded-2xl border border-slate-200 shadow-xs p-8 text-center space-y-4">
      <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mx-auto">
        <ShieldAlert className="w-6 h-6" />
      </div>
      <h2 className="text-lg font-bold text-slate-900">{title}</h2>
      <p className="text-xs text-slate-500 leading-relaxed">{message}</p>
      <button
        type="button"
        onClick={() => navigate(-1)}
        className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span>Go Back</span>
      </button>
    </div>
  );
}
