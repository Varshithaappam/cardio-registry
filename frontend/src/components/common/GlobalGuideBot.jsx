import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { MessageSquare, X, Send, Compass, ArrowRight, ShieldAlert, Sparkles } from 'lucide-react';
import { usePermissions } from '../../context/PermissionContext';
import { fetchDashboardBriefing } from '../../api/executiveDashboardApi';
import api from '../../api/axios';

function parseNavigationActions(text) {
  const actions = [];
  const cleanText = String(text || '').replace(/\[NAVIGATE:([^|\]]+)\|([^\]]+)\]/g, (_, route, label) => {
    actions.push({ route: route.trim(), label: label.trim() });
    return '';
  }).trim();
  return { cleanText, actions };
}

export default function GlobalGuideBot({ records = [] }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { can, canAny } = usePermissions();

  const [isOpen, setIsOpen] = useState(false);
  const [activePatient, setActivePatient] = useState(null);
  const [sessionId, setSessionId] = useState(() => `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
  const [isLoading, setIsLoading] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([
    {
      id: 'welcome',
      sender: 'bot',
      text: 'Hi! I am the **CARE Registry Guide**. Ask me anything about what is on your screen or where to find any feature in the portal.'
    }
  ]);

  const handleNewChat = () => {
    setSessionId(`sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
    setActivePatient(null);
    setMessages([
      {
        id: 'welcome',
        sender: 'bot',
        text: 'Started a **new chat**. Ask me about any patient, follow-up, or registry metric.'
      }
    ]);
  };
  const endRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen]);

  const screenContext = useMemo(() => {
    const path = location.pathname;
    const search = location.search || '';
    const params = new URLSearchParams(search);
    const formType = (params.get('formType') || '').toUpperCase();

    const match = path.match(/^\/patient\/(\d+)/);
    const patientId = match ? match[1] : null;
    const selectedPatient = patientId
      ? records.find((r) => String(r.patient?.id) === String(patientId))?.patient || null
      : null;

    let activeModule = 'CARE Cardiovascular Registry';
    if (path.startsWith('/dashboard')) activeModule = 'Clinical Intelligence & Financial Dashboard';
    else if (path === '/patients') activeModule = 'Master Patient Registry';
    else if (path.includes('/edit')) activeModule = `${formType || 'Clinical'} Registry Form`;
    else if (path.includes('/view')) activeModule = 'Clinical Assessment Print / View';
    else if (path.startsWith('/patient/')) activeModule = 'Longitudinal Patient Profile';
    else if (path.startsWith('/nurse-followup')) activeModule = 'Nurse Follow-Up Report';
    else if (path.startsWith('/users-access')) activeModule = 'Users & Access Administration';
    else if (path.startsWith('/role-master')) activeModule = 'Role Master & Permissions';

    return {
      route: path + search,
      activeModule,
      patientId,
      selectedPatient
    };
  }, [location.pathname, location.search, records]);

  const quickPrompts = useMemo(() => {
    if (screenContext.activeModule.includes('Dashboard')) {
      return ['What is on this screen?', 'Where is the Financial tab?', 'How do I open Follow-Up Report?'];
    }
    if (screenContext.activeModule.includes('Follow-Up')) {
      return ['What is on this screen?', 'How do I log a call?', 'Where do I edit Follow-Up Rules?'];
    }
    if (screenContext.selectedPatient) {
      return ['What is on this screen?', 'How do I add an HF or STEMI form?', 'Where is Deceased Rectification?'];
    }
    return ['What is on this screen?', 'How do I register a patient?', 'Where are Users & Role Master?'];
  }, [screenContext]);

  const buildReply = (queryRaw) => {
    const q = String(queryRaw || '').toLowerCase();
    const { activeModule, selectedPatient, patientId } = screenContext;

    // 1. Current screen explanation
    if (q.includes('this screen') || q.includes('current') || q.includes('what is here') || q.includes('where am i')) {
      if (activeModule.includes('Dashboard') && typeof document !== 'undefined') {
        const headingEl = Array.from(document.querySelectorAll('h2, h1')).find((el) => /Executive Dashboard/i.test(el.textContent || '')) || document.querySelector('h2, h1');
        const heading = (headingEl?.textContent || activeModule).trim();
        const chartTitles = Array.from(document.querySelectorAll('h3, h4, .text-sm.font-bold.text-slate-800, .text-base.font-bold.text-slate-800, .text-xs.font-black.uppercase'))
          .map((el) => (el.textContent || '').trim())
          .filter((t) => t.length > 3 && t.length < 90 && !/GLOBAL FILTERS/i.test(t));
        const uniqueCharts = [...new Set(chartTitles)].slice(0, 20);
        const chartsList = uniqueCharts.length > 0
          ? `\n\n**Sections & Graphs on this screen:**\n${uniqueCharts.map((t, i) => `${i + 1}. ${t}`).join('\n')}`
          : '';
        return `You are on **${heading}** (\`/dashboard\`).${chartsList}`;
      }
      if (activeModule.includes('Master Patient Registry')) {
        return `You are on the **Master Patient Registry** (\`/patients\`). Here you can search patients by Name, MRN, or IP No, click **Register New Patient**, or open a patient's **Portfolio** or **+ HF / + STEMI / + NSTEMI** forms.`;
      }
      if (activeModule.includes('Longitudinal Patient Profile')) {
        const ptLabel = selectedPatient ? `**${selectedPatient.name}** (MRN: ${selectedPatient.mrNo})` : 'this patient';
        return `You are viewing the **Longitudinal Patient Profile** for ${ptLabel}. You can review their clinical timeline, add new **HF / STEMI / NSTEMI** encounters, view **1-Min Case Summary**, or manage **Deceased Notice / Rectification** if authorized.`;
      }
      if (activeModule.includes('Form')) {
        const ptLabel = selectedPatient ? ` for **${selectedPatient.name}**` : '';
        return `You are in the **${activeModule}**${ptLabel}. Fill out the clinical sections, click **Save as Draft** to save partial progress, or **Verify & Submit Registry** to finalize (requires Approve permission).`;
      }
      if (activeModule.includes('Follow-Up')) {
        return `You are on the **Nurse Follow-Up Report** (\`/nurse-followup\`). Filter patients by pathway or status, click **Log Outreach** on any row to record telephonic/OPD follow-ups, or click **Follow-Up Rules** to configure schedules.`;
      }
      if (screenContext.route.includes('/dashboard') && typeof document !== 'undefined') {
        const heading = (document.querySelector('h1, h2')?.textContent || activeModule).trim();
        const chartTitles = Array.from(document.querySelectorAll('h3, h4'))
          .map((el) => (el.textContent || '').trim())
          .filter((t) => t.length > 3 && t.length < 90);
        const uniqueCharts = [...new Set(chartTitles)].slice(0, 15);
        const chartsList = uniqueCharts.length > 0
          ? `\n\n**Graphs & Sections on this screen:**\n${uniqueCharts.map((t) => `- ${t}`).join('\n')}`
          : '';
        return `You are on **${heading}** (\`/dashboard\`).${chartsList}`;
      }
      return `You are currently on **${activeModule}** (\`${screenContext.route}\`). Ask me about any chart, form, or where to find a specific module.`;
    }

    // 2. Financial Dashboard
    if (q.includes('financial') || q.includes('cost') || q.includes('payer') || q.includes('insurance')) {
      const allowed = canAny([['FINANCIAL_DASHBOARD', 'view'], ['EXECUTIVE_DASHBOARD', 'view']]);
      const permNote = allowed ? '' : '\n\nNote: Your current role does not have **Financial Dashboard (View)** permission.';
      return `**Navigation Path:** \`Top Navbar → Clinical Intelligence Dashboard → Financial Tab\`\n\nSwitch to the **Financial** sub-tab at the top of the dashboard to view cath lab costs, payer/insurance splits, and length-of-stay metrics.${permNote}\n[NAVIGATE:/dashboard|Go to Dashboard]`;
    }

    // 3. Register / Master Patient Registry
    if (q.includes('register') || q.includes('patient list') || q.includes('master') || q.includes('duplicate') || q.includes('dedup')) {
      const allowed = can('PATIENT_REGISTRATION', 'create');
      const permNote = allowed ? '' : '\n\nNote: Your role does not have **Patient Registration (Create)** permission.';
      return `**Navigation Path:** \`Top Navbar → Master Patient Registry → Register New Patient\`\n\nYou can search existing patients, register new ones with automatic MPI deduplication, or open any patient's **Portfolio**.${permNote}\n[NAVIGATE:/patients|Open Master Registry]`;
    }

    // 4. HF / STEMI / NSTEMI Forms
    if (q.includes('hf') || q.includes('heart failure') || q.includes('stemi') || q.includes('nstemi') || q.includes('add form') || q.includes('clinical form')) {
      const targetType = q.includes('nstemi') ? 'NSTEMI' : (q.includes('stemi') ? 'STEMI' : 'HF');
      if (patientId) {
        return `**Navigation Path:** \`Patient Portfolio → + ${targetType} Form\`\n\nYou already have a patient selected—click below to open the **${targetType} Clinical Form** directly.\n[NAVIGATE:/patient/${patientId}/edit?formType=${targetType}|Open ${targetType} Form]`;
      }
      return `**Navigation Path:** \`Top Navbar → Master Patient Registry → Select Patient → + ${targetType}\`\n\nFirst pick a patient in the **Master Patient Registry**, then click **+ ${targetType}** on their row or inside their **Portfolio**.\n[NAVIGATE:/patients|Go to Master Registry]`;
    }

    // 5. Follow-Up / Nurse Report / Rules
    if (q.includes('follow') || q.includes('outreach') || q.includes('nurse') || q.includes('ltfu') || q.includes('rule') || q.includes('log a call')) {
      const allowed = canAny([['FOLLOWUP_MODULE', 'view'], ['HF_REGISTRY', 'view'], ['STEMI_REGISTRY', 'view'], ['NSTEMI_REGISTRY', 'view']]);
      const permNote = allowed ? '' : '\n\nNote: Your role does not have Follow-Up view permission.';
      return `**Navigation Path:** \`Top Navbar → Nurse Follow-Up Report\`\n\nUse the **Nurse Follow-Up Report** to filter by **Due This Month**, **Overdue**, or **Pathway**, click **Log Outreach** on a patient row, or open **Follow-Up Rules** in the header.${permNote}\n[NAVIGATE:/nurse-followup|Open Follow-Up Report]`;
    }

    // 6. Deceased Rectification
    if (q.includes('deceased') || q.includes('death') || q.includes('rectif')) {
      const allowed = can('DECEASED_RECTIFY', 'approve');
      const permNote = allowed ? '' : '\n\nNote: **Deceased Rectification** requires `DECEASED_RECTIFY:approve` permission.';
      if (patientId) {
        return `**Navigation Path:** \`Patient Portfolio → Deceased Notice Banner → Rectify Vital Status\`\n\nYou can inspect or rectify this patient's vital status directly from their **Longitudinal Patient Profile**.${permNote}\n[NAVIGATE:/patient/${patientId}|View Patient Profile]`;
      }
      return `**Navigation Path:** \`Master Patient Registry → Open Patient Portfolio → Deceased Notice Banner\`\n\nOpen the deceased patient's **Portfolio** to view or rectify their vital status.${permNote}\n[NAVIGATE:/patients|Go to Master Registry]`;
    }

    // 7. Users & Role Master
    if (q.includes('user') || q.includes('password') || q.includes('role') || q.includes('permission') || q.includes('rbac')) {
      const canUsers = can('USERS_ACCESS', 'view');
      const canRoles = can('ROLE_MASTER', 'view');
      if (q.includes('role') || q.includes('permission')) {
        const permNote = canRoles ? '' : '\n\nNote: Your role does not have **Role Master (View)** permission.';
        return `**Navigation Path:** \`Top Navbar (Right) → Role Master\`\n\nConfigure roles and module-level View / Create / Edit / Delete / Approve permissions in **Role Master**.${permNote}${canRoles ? '\n[NAVIGATE:/role-master|Open Role Master]' : ''}`;
      }
      const permNote = canUsers ? '' : '\n\nNote: Your role does not have **Users & Access (View)** permission.';
      return `**Navigation Path:** \`Top Navbar (Right) → Users & Access\`\n\nCreate user accounts, assign roles, toggle active status, and reset passwords in **Users & Access**.${permNote}${canUsers ? '\n[NAVIGATE:/users-access|Open Users & Access]' : ''}`;
    }

    // 8. Dashboard / Export
    if (q.includes('dashboard') || q.includes('export') || q.includes('excel') || q.includes('graph') || q.includes('chart')) {
      return `**Navigation Path:** \`Top Navbar → Clinical Intelligence Dashboard\`\n\nExplore **Executive**, **Heart Failure**, **STEMI**, and **NSTEMI** dashboards, or click **Export .xlsx** to download the multi-sheet clinical audit workbook.\n[NAVIGATE:/dashboard|Open Dashboard]`;
    }

    return `I can help you navigate anywhere in **CARE Cardiovascular Registry** or explain **${activeModule}**. Try asking about **this screen**, **Follow-Up Report**, **Financial tab**, **HF/STEMI/NSTEMI forms**, **Deceased Rectification**, or **Users & Role Master**.`;
  };

  const handleSend = async (textOverride = null) => {
    const trimmed = String(textOverride ?? input).trim();
    if (!trimmed) return;

    const userMsg = { id: `u-${Date.now()}`, sender: 'user', text: trimmed };
    setMessages((prev) => [...prev, userMsg]);
    if (!textOverride) setInput('');

    const q = trimmed.toLowerCase();
    const isSummaryAsk = q.includes('summary') || q.includes('summarize') || q.includes('overview') || q.includes('briefing') || q.includes('what changed') || q.includes('watchlist');
    const isSpecificSummary = /\b(hf|heart failure|stemi|nstemi|financial|follow-up|followup|nurse)\b/i.test(q);
    if (isSummaryAsk && !isSpecificSummary && !location.pathname.includes('/dashboard')) {
      try {
        const res = await api.post('/ai/context-summary', {
          route: location.pathname,
          activeModule: screenContext.activeModule,
          question: trimmed
        });
        if (res?.data?.summary) {
          const botMsg = { id: `b-${Date.now() + 1}`, sender: 'bot', text: res.data.summary };
          setMessages((prev) => [...prev, botMsg]);
          return;
        }
      } catch (err) {
        const errMsg = err?.response?.data?.message || err?.message || 'Unable to reach summary endpoint.';
        setMessages((prev) => [...prev, { id: `b-${Date.now() + 1}`, sender: 'bot', text: `Summary error: ${errMsg}` }]);
        return;
      }
    }

    const isNavOnly = q.includes('where is') || q.includes('how do i open') || q.includes('what is on this screen') || q.includes('take me');
    if (!isNavOnly) {
      setIsLoading(true);
      try {
        const headingEl = typeof document !== 'undefined'
          ? (Array.from(document.querySelectorAll('h2, h1')).find((el) => /Executive Dashboard/i.test(el.textContent || '')) || document.querySelector('h2, h1'))
          : null;
        const activeHeading = (headingEl?.textContent || '').trim();
        const visibleCharts = typeof document !== 'undefined'
          ? [...new Set(Array.from(document.querySelectorAll('h3, h4, .text-sm.font-bold.text-slate-800, .text-base.font-bold.text-slate-800, .text-xs.font-black.uppercase')).map((el) => (el.textContent || '').trim()).filter((t) => t.length > 3 && t.length < 90 && !/GLOBAL FILTERS/i.test(t)))].slice(0, 20)
          : [];
        const visibleKpis = typeof document !== 'undefined'
          ? Array.from(document.querySelectorAll('[class*="rounded-2xl"][class*="border"]'))
              .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
              .filter((t) => t.length > 4 && t.length < 140)
              .slice(0, 10)
          : [];
        const activeFilters = typeof document !== 'undefined'
          ? Array.from(document.querySelectorAll('button, span, div'))
              .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
              .filter((t) => /^(Date range:|Age:|Status:|Gender:|Payment mode:|Consultant:)/i.test(t) && t.length < 60)
          : [];
        const uniqueFilters = [...new Set(activeFilters)];
        const screenContextPayload = {
          route: location.pathname,
          activeModule: screenContext.activeModule,
          activeHeading,
          activeFilters: uniqueFilters,
          visibleCharts,
          visibleKpis
        };
        const questionWithContext = (isSummaryAsk && location.pathname.includes('/dashboard') && activeHeading && !isSpecificSummary)
          ? `${trimmed} (Active screen: ${activeHeading}${visibleCharts.length ? `; Graphs on screen: ${visibleCharts.join(', ')}` : ''})`
          : trimmed;
        const urlPtMatch = location.pathname.match(/^\/patient\/(\d+)/);
        const effectiveActivePatient = activePatient || (urlPtMatch ? { reg_patient_id: Number(urlPtMatch[1]) } : null);
        const chatRes = await api.post('/ai/chat', {
          sessionId,
          question: questionWithContext,
          currentRoute: location.pathname,
          activePatient: effectiveActivePatient,
          screenContext: screenContextPayload
        });
        if (chatRes?.data?.activePatient) {
          setActivePatient(chatRes.data.activePatient);
        }
        if (chatRes?.data?.reply) {
          setMessages((prev) => [...prev, { id: `b-${Date.now() + 1}`, sender: 'bot', text: chatRes.data.reply }]);
          return;
        }
      } catch (err) {
        const friendly = err?.response?.data?.message || 'Unable to process AI query right now.';
        setMessages((prev) => [...prev, { id: `b-${Date.now() + 1}`, sender: 'bot', text: friendly }]);
        return;
      } finally {
        setIsLoading(false);
      }
    }

    const replyText = buildReply(trimmed);
    const botMsg = { id: `b-${Date.now() + 1}`, sender: 'bot', text: replyText };
    setMessages((prev) => [...prev, botMsg]);
  };

  return (
    <div className="fixed bottom-5 right-5 z-40 print:hidden">
      {isOpen ? (
        <div className="w-[360px] sm:w-[390px] max-h-[540px] bg-white border border-slate-200 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="bg-slate-900 text-white px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-teal-500/20 border border-teal-400/40 flex items-center justify-center text-teal-300">
                <Compass className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-extrabold tracking-wide">CARE Registry Guide</div>
                <div className="text-[10px] text-slate-300 truncate max-w-[230px]">
                  {screenContext.activeModule}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              aria-label="Close guide"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Active Patient Context Strip */}
          {screenContext.selectedPatient && (
            <div className="px-3 py-1.5 bg-teal-50 border-b border-teal-200 text-[11px] text-teal-900 font-semibold flex items-center justify-between">
              <span className="truncate">
                Patient: <strong>{screenContext.selectedPatient.name}</strong> ({screenContext.selectedPatient.mrNo})
              </span>
            </div>
          )}

          {/* Active Patient Context & New Chat Bar */}
          <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-2">
            {activePatient ? (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 text-[10px] font-bold truncate">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-600 shrink-0" />
                {activePatient.patient_name || 'Patient'} · ID {activePatient.reg_patient_id}
              </span>
            ) : (
              <span className="text-[10px] font-semibold text-slate-500">All-Registry Context</span>
            )}
            <button
              type="button"
              onClick={handleNewChat}
              className="text-[10px] font-bold text-slate-600 hover:text-rose-700 px-2 py-0.5 rounded hover:bg-white transition cursor-pointer shrink-0"
            >
              New Chat
            </button>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50/70 max-h-[340px]">
            {messages.map((msg) => {
              const { cleanText, actions } = msg.sender === 'bot'
                ? parseNavigationActions(msg.text)
                : { cleanText: msg.text, actions: [] };

              return (
                <div key={msg.id} className={`flex flex-col ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`max-w-[88%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-line ${
                      msg.sender === 'user'
                        ? 'bg-teal-600 text-white'
                        : 'bg-white border border-slate-200 text-slate-700 shadow-2xs'
                    }`}
                  >
                    {cleanText}
                  </div>
                  {actions.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {actions.map((act, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => navigate(act.route)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold shadow-2xs cursor-pointer"
                        >
                          <span>{act.label}</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {isLoading && (
              <div className="flex items-start">
                <div className="rounded-xl px-3 py-2 text-xs bg-white border border-slate-200 text-slate-500 shadow-2xs">
                  Thinking...
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Quick Prompts */}
          <div className="px-3 py-2 bg-white border-t border-slate-100 flex flex-wrap gap-1.5">
            {quickPrompts.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => handleSend(qp)}
                className="px-2 py-1 rounded-md bg-slate-100 hover:bg-teal-50 hover:text-teal-800 text-slate-600 text-[10px] font-semibold transition cursor-pointer"
              >
                {qp}
              </button>
            ))}
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-2.5 bg-white border-t border-slate-200 flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about this screen or where to go..."
              className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
            <button
              type="submit"
              className="p-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white cursor-pointer"
              aria-label="Send message"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="w-14 h-14 rounded-full overflow-hidden shadow-lg border-2 border-white ring-2 ring-teal-500/40 hover:scale-105 cursor-pointer transition-all bg-white"
          title="Open CARE Registry Guide"
        >
          <img
            src="/ai-agent.png"
            alt="CARE Registry Guide"
            className="w-full h-full object-cover"
          />
        </button>
      )}
    </div>
  );
}
