/**
 * CARE Hospitals - Executive & Financial Dashboard Multi-Sheet Excel Workbook Generator
 *
 * Generates a 6-tab filtered workbook aligned 1:1 with the Executive Dashboard:
 * Tab 1: "Executive Overview & KPIs"      - Clinical KPIs, demographics, quality, risk, monthly trends & follow-up summary
 * Tab 2: "Financial Analysis & Billing"   - Financial KPIs, component composition, vessel/TIMI/payer & stay billing
 * Tab 3: "Heart Failure Registry"         - Filtered 96-column clinical HF registry (Sheet1)
 * Tab 4: "STEMI Patient Cohort"           - Filtered 30-column STEMI clinical & billing roster
 * Tab 5: "NSTEMI Patient Cohort"          - Filtered 30-column NSTEMI clinical & billing roster
 * Tab 6: "Follow-Up & Retention"          - Longitudinal follow-up compliance, milestone funnel, call reachability & cohort retention
 */

import ExcelJS from 'exceljs';
import { buildSheet1, syncSheet1Calculations } from './excelReportGenerator.js';
import { fetchHfSheet1Export } from '../api/gdmtApi.js';
import { buildRiskFactorDistribution, getAcsBilledCost } from './executiveAnalyticsHelpers.js';

// Color Palette Constants
const COLOR_NAVY_DARK = 'FF0F172A';   // #0F172A (slate-900)
const COLOR_SLATE_HEADER = 'FF1E293B';// #1E293B (slate-800)
const COLOR_TEAL_PRIMARY = 'FF0F766E';// #0F766E (teal-700)
const COLOR_AMBER_DARK = 'FFB45309';  // #B45309 (amber-700)
const COLOR_LIGHT_BLUE = 'FFE0F2FE';  // #E0F2FE (sky-100)
const COLOR_ZEBRA_BG = 'FFF8FAFC';    // #F8FAFC (slate-50)
const COLOR_BORDER_GRAY = 'FFE2E8F0'; // #E2E8F0 (slate-200)

const FONT_TITLE = { name: 'Segoe UI', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
const FONT_SUBTITLE = { name: 'Segoe UI', size: 10, italic: true, color: { argb: 'FFE2E8F0' } };
const FONT_SECTION = { name: 'Segoe UI', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
const FONT_HEADER = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
const FONT_DATA_REGULAR = { name: 'Segoe UI', size: 9.5, color: { argb: 'FF1E293B' } };
const FONT_DATA_BOLD = { name: 'Segoe UI', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };

const BORDER_THIN = {
  top: { style: 'thin', color: { argb: COLOR_BORDER_GRAY } },
  left: { style: 'thin', color: { argb: COLOR_BORDER_GRAY } },
  bottom: { style: 'thin', color: { argb: COLOR_BORDER_GRAY } },
  right: { style: 'thin', color: { argb: COLOR_BORDER_GRAY } }
};

const BORDER_SECTION = {
  top: { style: 'medium', color: { argb: COLOR_NAVY_DARK } },
  left: { style: 'thin', color: { argb: COLOR_BORDER_GRAY } },
  bottom: { style: 'medium', color: { argb: COLOR_NAVY_DARK } },
  right: { style: 'thin', color: { argb: COLOR_BORDER_GRAY } }
};

function formatCurrency(val) {
  if (val === null || val === undefined || isNaN(Number(val))) return '₹ —';
  return `₹ ${Math.round(Number(val)).toLocaleString('en-IN')}`;
}

function formatLakhOrCr(val) {
  if (val === null || val === undefined || isNaN(Number(val))) return '₹ —';
  const num = Number(val);
  if (num >= 10000000) return `₹ ${(num / 10000000).toFixed(2)} Cr`;
  if (num >= 100000) return `₹ ${(num / 100000).toFixed(2)} L`;
  return `₹ ${Math.round(num).toLocaleString('en-IN')}`;
}

function buildFilterSummary(filters) {
  const filterParts = [];
  if (filters?.datePreset && filters.datePreset !== 'All Time') {
    filterParts.push(`Date: ${filters.datePreset}${filters.startDate || filters.endDate ? ` (${filters.startDate || '...'} to ${filters.endDate || '...'})` : ''}`);
  } else if (filters?.startDate || filters?.endDate) {
    filterParts.push(`Date: Custom (${filters.startDate || '...'} to ${filters.endDate || '...'})`);
  }
  if (filters?.agePreset && filters.agePreset !== 'All') {
    filterParts.push(`Age: ${filters.agePreset}${filters.minAge || filters.maxAge ? ` (${filters.minAge || 0}-${filters.maxAge || '120'} yrs)` : ''}`);
  } else if (filters?.minAge || filters?.maxAge) {
    filterParts.push(`Age: ${filters.minAge || 0}-${filters.maxAge || '120'} yrs`);
  }
  if (filters?.vitalStatus && filters.vitalStatus !== 'All Records') filterParts.push(`Status: ${filters.vitalStatus}`);
  if (filters?.gender && filters.gender !== 'All') filterParts.push(`Gender: ${filters.gender}`);
  if (filters?.paymentMode && filters.paymentMode !== 'All') filterParts.push(`Payment: ${filters.paymentMode}`);
  if (filters?.consultant && filters.consultant !== 'All') filterParts.push(`Consultant: ${filters.consultant}`);
  return filterParts.length > 0 ? filterParts.join(' | ') : 'All Time Records (Full Cohort - Unfiltered)';
}

function addBanner(ws, title, subtitle, totalRecords, hfCount, stemiCount, nstemiCount, filterInfo, accentBg = 'FFF0FDFA', accentFont = 'FF0F766E') {
  ws.mergeCells('A1:H1');
  const r1 = ws.getCell('A1');
  r1.value = title;
  r1.font = FONT_TITLE;
  r1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_NAVY_DARK } };
  r1.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(1).height = 32;

  ws.mergeCells('A2:H2');
  const r2 = ws.getCell('A2');
  r2.value = subtitle;
  r2.font = FONT_SUBTITLE;
  r2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_SLATE_HEADER } };
  r2.alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(2).height = 20;

  ws.mergeCells('A3:H3');
  const r3 = ws.getCell('A3');
  const dateStr = new Date().toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  r3.value = `Exported: ${dateStr}   |   Active Scope: Total Records N=${totalRecords} (Heart Failure: ${hfCount}, STEMI: ${stemiCount}, NSTEMI: ${nstemiCount})   |   Filters: ${filterInfo}`;
  r3.font = { name: 'Segoe UI', size: 9, bold: true, color: { argb: accentFont } };
  r3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accentBg } };
  r3.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  ws.getRow(3).height = 24;

  ws.addRow([]);
}

function addSectionHeader(ws, title, color = COLOR_TEAL_PRIMARY) {
  const row = ws.addRow([title]);
  const rowNum = row.number;
  ws.mergeCells(`A${rowNum}:H${rowNum}`);
  const cell = ws.getCell(`A${rowNum}`);
  cell.font = FONT_SECTION;
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
  cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  row.height = 24;
}

function addTableHeader(ws, columns, color = COLOR_SLATE_HEADER) {
  const row = ws.addRow(columns);
  row.height = 22;
  row.eachCell((cell) => {
    cell.font = FONT_HEADER;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = BORDER_THIN;
  });
  return row;
}

function addDataRow(ws, values, isEven = false, alignLeftCols = [1]) {
  const row = ws.addRow(values);
  row.height = 20;
  row.eachCell((cell, colNum) => {
    cell.font = FONT_DATA_REGULAR;
    cell.border = BORDER_THIN;
    if (isEven) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_ZEBRA_BG } };
    }
    if (alignLeftCols.includes(colNum)) {
      cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    } else {
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    }
  });
  return row;
}

function addHighlightRow(ws, values, alignLeftCols = [1]) {
  const row = ws.addRow(values);
  row.height = 22;
  row.eachCell((cell, colNum) => {
    cell.font = FONT_DATA_BOLD;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR_LIGHT_BLUE } };
    cell.border = BORDER_SECTION;
    cell.alignment = {
      vertical: 'middle',
      horizontal: alignLeftCols.includes(colNum) ? 'left' : 'center',
      indent: alignLeftCols.includes(colNum) ? 1 : 0
    };
  });
  return row;
}

/**
 * Build Tab 1: "Executive Overview & KPIs" (Strictly respects Global Filters)
 */
function buildExecutiveSummarySheet(ws, metrics, cohortsSummary, filterSummary, cohortsRaw = {}) {
  const { totalRecords, hfCount, stemiCount, nstemiCount } = cohortsSummary;

  ws.columns = [
    { width: 34 },
    { width: 22 },
    { width: 20 },
    { width: 20 },
    { width: 22 },
    { width: 24 },
    { width: 24 },
    { width: 28 }
  ];

  addBanner(
    ws,
    'CARE HOSPITALS — EXECUTIVE CLINICAL INTELLIGENCE AUDIT',
    'Cross-Registry Clinical Performance, Demographics, Reperfusion Quality, Risk Stratification & Trends',
    totalRecords,
    hfCount,
    stemiCount,
    nstemiCount,
    filterSummary
  );

  // 1. HEADLINE KPIS (Clinical Overview — Cost KPIs live on Tab 2 Financial Analysis)
  addSectionHeader(ws, '1. HEADLINE EXECUTIVE KPIS & CLINICAL TARGETS', COLOR_NAVY_DARK);
  addTableHeader(ws, [
    'Executive KPI Metric',
    'Consolidated Result',
    'Heart Failure (HF)',
    'STEMI Registry',
    'NSTEMI Registry',
    'Clinical Target / Guideline',
    'Total Events / Patients',
    'Status & Significance'
  ], COLOR_SLATE_HEADER);

  const hasRecords = totalRecords > 0;
  const headlineData = [
    [
      'Total Registered Records (Admissions)',
      `${totalRecords} Records`,
      `${hfCount} (${totalRecords > 0 ? ((hfCount / totalRecords) * 100).toFixed(1) : '0.0'}%)`,
      `${stemiCount} (${totalRecords > 0 ? ((stemiCount / totalRecords) * 100).toFixed(1) : '0.0'}%)`,
      `${nstemiCount} (${totalRecords > 0 ? ((nstemiCount / totalRecords) * 100).toFixed(1) : '0.0'}%)`,
      '100.0% Registry Audit',
      `${metrics.overallUniquePatients ?? 0} Unique Patients`,
      'Active filtered registry scope'
    ],
    [
      'Total All-Cause Mortality',
      `${metrics.displayOverallMortality ?? '0.0'}%`,
      `${metrics.displayHfMortality ?? '0.0'}%`,
      `${metrics.displayStemiMortality ?? '0.0'}%`,
      `${metrics.displayNstemiMortality ?? '0.0'}%`,
      '< 8.0% Benchmark',
      `${metrics.displayTotalDeaths ?? 0} Deaths`,
      !hasRecords ? 'No Matching Records' : (Number(metrics.displayOverallMortality) <= 8.0 ? 'Optimal Performance' : 'Clinical Review Indicated')
    ],
    [
      'Strict In-Hospital Mortality',
      `${metrics.displayOverallInHospMortality ?? '0.0'}%`,
      `${metrics.displayHfInHospMortality ?? '0.0'}%`,
      `${metrics.displayStemiInHospMortality ?? '0.0'}%`,
      `${metrics.displayNstemiInHospMortality ?? '0.0'}%`,
      '< 5.0% In-Hospital Target',
      `${metrics.displayTotalInHospDeaths ?? 0} In-Hosp Deaths`,
      !hasRecords ? 'No Matching Records' : (Number(metrics.displayOverallInHospMortality) <= 5.0 ? 'Met Target' : 'Action Required')
    ],
    [
      '30-Day Readmission Rate',
      `${metrics.displayOverallReadmissionRate ?? '0.0'}%`,
      `${metrics.displayHfReadmissionRate ?? '0.0'}% (${metrics.displayHfReadmCount ?? 0} readm)`,
      `${metrics.displayStemiReadmissionRate ?? '0.0'}% (${metrics.displayStemiReadmCount ?? 0} readm)`,
      `${metrics.displayNstemiReadmissionRate ?? '0.0'}% (${metrics.displayNstemiReadmCount ?? 0} readm)`,
      '< 15.0% 30-Day Target',
      `${metrics.displayTotalReadmissions ?? 0} Readmissions`,
      !hasRecords ? 'No Matching Records' : (Number(metrics.displayOverallReadmissionRate) <= 15.0 ? 'Met Target' : 'Elevated Readmission Risk')
    ],
    [
      'Reperfusion Timeliness (D2B / Cath)',
      `${metrics.overallTimelinessRate ?? 0}% Overall Met`,
      'N/A (Non-ACS)',
      stemiCount > 0 ? `D2B ≤ 90m: ${metrics.d2bMetRate ?? 0}% (Avg ${metrics.meanD2B ?? 0}m)` : 'No STEMI Records',
      nstemiCount > 0 ? `Cath < 24h: ${metrics.cathNstemiRate ?? 0}% (Avg ${metrics.meanCath ?? 0}h)` : 'No NSTEMI Records',
      '≥ 90.0% Guideline Benchmark',
      `${stemiCount + nstemiCount} ACS Admissions`,
      'ACC/AHA Guideline Compliance'
    ],
    [
      'Door-to-Needle (STEMI Thrombolysis)',
      stemiCount > 0 ? `${metrics.d2nMetRate ?? '0.0'}% Met (≤ 30 min)` : 'No STEMI Records',
      'N/A',
      stemiCount > 0 ? `Mean D2N: ${metrics.meanD2N ?? '0.0'} minutes` : 'No STEMI Records',
      'N/A',
      '≤ 30 min Guideline Target',
      'STEMI Lysis Cohort',
      'Pharmacological Reperfusion Speed'
    ],
    [
      'HF GDMT 4-Pillar Adherence',
      hfCount > 0 ? `${metrics.hfGdmtAdherence ?? '0.0'}% Mean Adherence` : 'No HF Records',
      hfCount > 0 ? `${metrics.hfGdmtAdherence ?? '0.0'}% Adherent (${metrics.hfZeroDrugsPercent ?? '0.0'}% on 0 drugs)` : 'No HF Records',
      'N/A (ACS Protocol)',
      'N/A (ACS Protocol)',
      '≥ 60.0% ESC/ACC Target',
      `${cohortsSummary.hfCount} HF Records`,
      hfCount === 0 ? 'No HF Cases in Filter' : (Number(metrics.hfGdmtAdherence) >= 60 ? 'Target Met' : 'Pillar Optimization Needed')
    ],
    [
      'Average Length of Stay (ALOS)',
      metrics.stayStats?.combinedAvg || '0.0 days',
      'Tracked Separately',
      metrics.stayStats?.stemiAvg || '0.0 d',
      metrics.stayStats?.nstemiAvg || '0.0 d',
      '4.0 - 7.0 Days Standard',
      `${metrics.stayStats?.combinedCount ?? 0} Evaluated Admissions`,
      'In-patient bed utilization'
    ]
  ];

  headlineData.forEach((rowVals, idx) => addDataRow(ws, rowVals, idx % 2 === 1, [1]));
  ws.addRow([]);

  // 2. PATIENT DEMOGRAPHICS, OVERLAP & PRESENTATION PROFILE
  addSectionHeader(ws, '2. PATIENT DEMOGRAPHICS, OVERLAP & PRESENTATION PROFILE', COLOR_TEAL_PRIMARY);

  // Table 2A: Age Distribution
  addTableHeader(ws, ['Age Bracket', 'Heart Failure (Unique %)', 'STEMI Registry (Unique %)', 'NSTEMI Registry (Unique %)', 'Cohort Note', '', '', ''], COLOR_SLATE_HEADER);
  const ageRows = metrics.ageDistributionData || [
    { bracket: '<50 yrs', HF: 0, STEMI: 0, NSTEMI: 0 },
    { bracket: '50-60 yrs', HF: 0, STEMI: 0, NSTEMI: 0 },
    { bracket: '61-70 yrs', HF: 0, STEMI: 0, NSTEMI: 0 },
    { bracket: '>70 yrs', HF: 0, STEMI: 0, NSTEMI: 0 }
  ];
  ageRows.forEach((r, idx) => {
    addDataRow(ws, [
      r.bracket,
      `${r.HF ?? 0}%`,
      `${r.STEMI ?? 0}%`,
      `${r.NSTEMI ?? 0}%`,
      r.bracket === '50-60 yrs' ? 'Middle-aged CAD/HF group' : (r.bracket === '<50 yrs' ? 'Young adult / premature CAD' : 'Older adult cohort'),
      '', '', ''
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  // Table 2B: Gender Distribution
  addTableHeader(ws, ['Registry Cohort', 'Male Percentage (%)', 'Female Percentage (%)', 'Male Count (Unique)', 'Female Count (Unique)', 'Total Unique Patients', 'Sex Distribution', ''], COLOR_SLATE_HEADER);
  const genderRows = metrics.genderDistributionData || [
    { registry: 'HF', Male: 0, Female: 0 },
    { registry: 'STEMI', Male: 0, Female: 0 },
    { registry: 'NSTEMI', Male: 0, Female: 0 }
  ];
  genderRows.forEach((g, idx) => {
    const isHf = g.registry === 'Heart Failure' || g.registry === 'HF';
    const isStemi = g.registry === 'STEMI';
    const tot = isHf
      ? (cohortsSummary.hfUniqueCount ?? metrics.hfUniqueCount ?? cohortsSummary.hfCount ?? 0)
      : (isStemi
        ? (cohortsSummary.stemiUniqueCount ?? metrics.stemiUniqueCount ?? cohortsSummary.stemiCount ?? 0)
        : (cohortsSummary.nstemiUniqueCount ?? metrics.nstemiUniqueCount ?? cohortsSummary.nstemiCount ?? 0));
    const mCount = tot > 0 ? (g.Male_count ?? Math.round((Number(g.Male || 0) / 100) * tot)) : 0;
    const fCount = tot > 0 ? (g.Female_count ?? Math.max(0, tot - mCount)) : 0;
    addDataRow(ws, [
      isHf ? 'Heart Failure' : g.registry,
      tot > 0 ? `${g.Male ?? 0}%` : '0.0%',
      tot > 0 ? `${g.Female ?? 0}%` : '0.0%',
      mCount,
      fCount,
      tot,
      tot === 0 ? 'No Cases' : (g.Male >= 65 ? 'Male Predominance' : (g.Female >= 65 ? 'Female Predominance' : 'Mixed Gender Ratio')),
      ''
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  // Table 2C: Cross-Registry Overlap
  addTableHeader(ws, ['Multimorbidity Overlap Category', 'Shared Patient Count', 'Clinical Impact & Management Pathway', '', '', '', '', ''], COLOR_SLATE_HEADER);
  const overlapRows = metrics.crossRegistryOverlapData || [
    { name: 'HF & STEMI', patients: 0 },
    { name: 'STEMI & NSTEMI', patients: 0 },
    { name: 'HF & NSTEMI', patients: 0 },
    { name: 'All Three', patients: 0 }
  ];
  overlapRows.forEach((o, idx) => {
    addDataRow(ws, [
      o.name,
      `${o.patients ?? 0} Patients`,
      'Cross-referencing index admissions for recurrent CAD progression and ischemic cardiomyopathy',
      '', '', '', '', ''
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  // Table 2D: Clinical Presentation Comparison (ACS)
  addTableHeader(ws, ['Presentation Symptom (ACS)', 'STEMI Incidence (%)', 'NSTEMI Incidence (%)', 'Clinical Presentation Note', '', '', '', ''], COLOR_SLATE_HEADER);
  const presRows = metrics.presentationComparisonData || [
    { presentation: 'Typical Angina', STEMI: 0, NSTEMI: 0 },
    { presentation: 'Atypical Pain', STEMI: 0, NSTEMI: 0 },
    { presentation: 'Breathlessness', STEMI: 0, NSTEMI: 0 },
    { presentation: 'Syncope', STEMI: 0, NSTEMI: 0 }
  ];
  presRows.forEach((p, idx) => {
    addDataRow(ws, [
      p.presentation,
      stemiCount > 0 ? `${p.STEMI ?? 0}%` : '0.0%',
      nstemiCount > 0 ? `${p.NSTEMI ?? 0}%` : '0.0%',
      p.presentation === 'Typical Angina' ? 'Primary ACS complaint across registries' : (p.presentation === 'Atypical Pain' ? 'Higher in NSTEMI/Elderly' : 'Associated heart failure / hemodynamic marker'),
      '', '', '', ''
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  // 3. CARE QUALITY, REPERFUSION & PROCEDURAL BENCHMARKS
  addSectionHeader(ws, '3. CLINICAL CARE QUALITY, REPERFUSION & PROCEDURAL BENCHMARKS', COLOR_NAVY_DARK);
  addTableHeader(ws, [
    'Care Quality / Benchmark Category',
    'STEMI Registry Metric',
    'NSTEMI Registry Metric',
    'Quality Standard / Guideline Benchmark',
    'Procedural Target',
    'Clinical Efficacy Indicator',
    '', ''
  ], COLOR_SLATE_HEADER);

  const hasStemi = cohortsSummary.stemiCount > 0;
  const hasNstemi = cohortsSummary.nstemiCount > 0;

  const careQualityData = [
    ['Reperfusion Strategy - Primary PCI (PAMI)', hasStemi ? `${metrics.stemiPami ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiPami ?? 0}%` : 'N/A', 'Guideline-Directed Primary Reperfusion', '≥ 70% in STEMI', 'Rapid mechanical restoration of coronary blood flow', '', ''],
    ['Reperfusion Strategy - Thrombolysis', hasStemi ? `${metrics.stemiLysis ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiLysis ?? 0}%` : 'N/A', 'Pharmacological Reperfusion (D2N ≤ 30 min)', '< 10% where Primary PCI is accessible', 'Timely fibrinolysis when transfer delay > 120m', '', ''],
    ['Reperfusion Strategy - Conservative Medical', hasStemi ? `${metrics.stemiCons ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiCons ?? 0}%` : 'N/A', 'Risk-Stratified Selective Medical Management', 'Clinical Indication', 'Appropriate for low-risk NSTEMI / delayed presentation', '', ''],
    ['Post-Procedure TIMI Flow Grade 3 (Normal Flow)', hasStemi ? `${metrics.stemiTimiGrade3 ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiTimiGrade3 ?? 0}%` : 'N/A', 'Complete Microvascular & Epicardial Perfusion', '≥ 90.0% Procedural Target', 'Strongest predictor of in-hospital survival', '', ''],
    ['Post-Procedure TIMI Flow Grade 2 (Slow Flow)', hasStemi ? `${metrics.stemiTimiGrade2 ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiTimiGrade2 ?? 0}%` : 'N/A', 'Suboptimal Flow / Slow-Reflow Phenomenon', '< 5.0% Complication Target', 'Requires vasodilator or GP IIb/IIIa infusion', '', ''],
    ['Post-Procedure TIMI Flow Grade 0/1 (No Reflow)', hasStemi ? `${metrics.stemiTimiGrade01 ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiTimiGrade01 ?? 0}%` : 'N/A', 'No-Reflow / Minimal Flow', '< 5.0% Benchmark', 'Associated with high infarct size & adverse remodeling', '', ''],
    ['Culprit Vessel - Left Anterior Descending (LAD)', hasStemi ? `${metrics.stemiLad ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiLad ?? 0}%` : 'N/A', 'Anterior Myocardial Wall Perfusion', 'Diagnostic Angiography', 'Most frequent infarct-related coronary artery', '', ''],
    ['Culprit Vessel - Right Coronary Artery (RCA)', hasStemi ? `${metrics.stemiRca ?? 0}%` : 'N/A', hasNstemi ? `${metrics.stemiRca ?? 0}%` : 'N/A', 'Inferior Wall & Conduction System Supply', 'Diagnostic Angiography', 'Monitored for AV blocks and RV involvement', '', ''],
    ['Culprit Vessel - Left Circumflex (LCX)', hasStemi ? `${metrics.stemiLcx ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiLcx ?? 0}%` : 'N/A', 'Posterior & Lateral Wall Perfusion', 'Diagnostic Angiography', 'Often presents with circumflex-related silent ischemia', '', ''],
    ['In-Hospital Safety - Target Vessel Re-MI', hasStemi ? `${metrics.stemiReMi ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiReMi ?? 0}%` : 'N/A', '< 5.0% Safety Threshold', '< 3.0% Quality Standard', 'Low recurrent ischemia indicates effective stenting', '', ''],
    ['In-Hospital Safety - Non-Fatal Stroke / CVA', hasStemi ? `${metrics.stemiStroke ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiStroke ?? 0}%` : 'N/A', '< 2.0% Safety Threshold', '< 1.5% Quality Standard', 'Safe antithrombotic & antiplatelet balance', '', ''],
    ['In-Hospital Safety - Major Bleeding Complication', hasStemi ? `${metrics.stemiBleed ?? 0}%` : 'N/A', hasNstemi ? `${metrics.nstemiBleed ?? 0}%` : 'N/A', '< 4.0% Safety Threshold', '< 3.0% Quality Standard', 'Favorable radial access safety profile', '', '']
  ];
  careQualityData.forEach((rowVals, idx) => addDataRow(ws, rowVals, idx % 2 === 1, [1]));
  ws.addRow([]);

  // 4. TIMI RISK STRATIFICATION
  addSectionHeader(ws, '4. STANDARDIZED TIMI RISK SCORE STRATIFICATION', COLOR_TEAL_PRIMARY);
  addTableHeader(ws, [
    'Registry Cohort',
    'Scoring Scale',
    'Mean Cohort Score',
    'Low Risk Tier (%)',
    'Intermediate Risk Tier (%)',
    'High Risk Tier (%)',
    'Evaluated Cases',
    ''
  ], COLOR_SLATE_HEADER);

  const timi = metrics.timiRiskDistribution || {};
  const stTimi = timi.stemi || { total: stemiCount, avg: '—', lowPct: '0.0', medPct: '0.0', highPct: '0.0' };
  const nstTimi = timi.nstemi || { total: nstemiCount, avg: '—', lowPct: '0.0', medPct: '0.0', highPct: '0.0' };

  addDataRow(ws, [
    'STEMI Registry',
    'Scale 0 to 16 Points',
    stTimi.avg !== '—' ? `${stTimi.avg} Points` : '—',
    `Low (0-3 pts): ${stTimi.lowPct}%`,
    `Medium (4-7 pts): ${stTimi.medPct}%`,
    `High (8-16 pts): ${stTimi.highPct}%`,
    `${stTimi.total ?? stemiCount} Admissions`,
    ''
  ], false, [1]);

  addDataRow(ws, [
    'NSTEMI Registry',
    'Scale 0 to 21 Points',
    nstTimi.avg !== '—' ? `${nstTimi.avg} Points` : '—',
    `Low (0-5 pts): ${nstTimi.lowPct}%`,
    `Medium (6-11 pts): ${nstTimi.medPct}%`,
    `High (12-21 pts): ${nstTimi.highPct}%`,
    `${nstTimi.total ?? nstemiCount} Admissions`,
    ''
  ], true, [1]);
  ws.addRow([]);

  // 5. RISK FACTORS & COMORBIDITIES: LIVE ALIVE VS DECEASED AUDIT ACROSS ALL 3 REGISTRIES
  addSectionHeader(ws, '5. RISK FACTORS & COMORBIDITY AUDIT: ALIVE VS DECEASED (LIVE FILTERED)', COLOR_NAVY_DARK);

  const rfByReg = metrics.riskFactorsByRegistry || {
    HF: buildRiskFactorDistribution('HF', cohortsRaw.hfCohort || []),
    STEMI: buildRiskFactorDistribution('STEMI', cohortsRaw.stemiCohort || []),
    NSTEMI: buildRiskFactorDistribution('NSTEMI', cohortsRaw.nstemiCohort || [])
  };

  const renderRiskFactorTable = (label, data, headerColor) => {
    const totN = (data?.aliveCount || 0) + (data?.deceasedCount || 0);
    addTableHeader(ws, [
      `${label} Clinical Factor (N=${totN}: ${data?.aliveCount || 0} Alive, ${data?.deceasedCount || 0} Deceased)`,
      'Alive Count',
      'Alive Prevalence (%)',
      'Deceased Count',
      'Deceased Prevalence (%)',
      'Deceased vs Alive Disparity',
      'Registry Scope Note',
      ''
    ], headerColor);

    const items = data?.items || [];
    if (items.length === 0) {
      addDataRow(ws, ['No records match the active filters', 0, '0.0%', 0, '0.0%', '—', data?.subtitleDesc || '', ''], false, [1]);
    } else {
      items.forEach((rf, idx) => {
        const diff = Number((Number(rf.deadPct || 0) - Number(rf.alivePct || 0)).toFixed(1));
        const disparity = totN === 0
          ? 'No Cases'
          : (diff > 0 ? `+${diff}% higher in Deceased` : (diff < 0 ? `${diff}% lower in Deceased` : 'Equal Prevalence'));
        addDataRow(ws, [
          rf.name,
          rf.aliveN ?? 0,
          `${rf.alivePct ?? 0}%`,
          rf.deadN ?? 0,
          `${rf.deadPct ?? 0}%`,
          disparity,
          data?.subtitleDesc || '',
          ''
        ], idx % 2 === 1, [1]);
      });
    }
    ws.addRow([]);
  };

  renderRiskFactorTable('Heart Failure', rfByReg.HF, 'FF0F766E');
  renderRiskFactorTable('STEMI', rfByReg.STEMI, 'FFC2410C');
  renderRiskFactorTable('NSTEMI', rfByReg.NSTEMI, 'FF6B21A8');

  // 6. CROSS-REGISTRY COMMON RISK FACTORS COMPARISON
  addSectionHeader(ws, '6. CROSS-REGISTRY COMMON RISK FACTORS COMPARISON (HF VS STEMI VS NSTEMI)', COLOR_TEAL_PRIMARY);
  addTableHeader(ws, [
    'Risk Factor / Comorbidity',
    'HF Prevalence (%)',
    'HF Count',
    'STEMI Prevalence (%)',
    'STEMI Count',
    'NSTEMI Prevalence (%)',
    'NSTEMI Count',
    'Clinical Relevance'
  ], COLOR_SLATE_HEADER);

  const comorbRows = metrics.comorbidityComparisonData || [];
  comorbRows.forEach((c, idx) => {
    addDataRow(ws, [
      c.name,
      `${c.HF ?? 0}%`,
      c.HF_count ?? 0,
      `${c.STEMI ?? 0}%`,
      c.STEMI_count ?? 0,
      `${c.NSTEMI ?? 0}%`,
      c.NSTEMI_count ?? 0,
      'Cross-registry modifiable / chronic burden'
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  // 7. MONTHLY ADMISSIONS, QUALITY & MORTALITY TRENDS
  addSectionHeader(ws, '7. MONTHLY CLINICAL ADMISSIONS, QUALITY & MORTALITY TRENDS (12 MONTHS)', COLOR_NAVY_DARK);
  addTableHeader(ws, [
    'Calendar Month',
    'Heart Failure Admissions',
    'STEMI Admissions',
    'NSTEMI Admissions',
    'Total Admissions',
    'Overall Mortality (%)',
    'In-Hospital Mortality (%)',
    'Avg Door-to-Balloon (min)'
  ], COLOR_SLATE_HEADER);

  const months = metrics.monthlyTrends || [];
  let totHf = 0, totSt = 0, totNst = 0, totAdm = 0;
  months.forEach((m, idx) => {
    totHf += m.HF || 0;
    totSt += m.STEMI || 0;
    totNst += m.NSTEMI || 0;
    totAdm += m.totalAdmissions || 0;
    addDataRow(ws, [
      m.month,
      m.HF ?? 0,
      m.STEMI ?? 0,
      m.NSTEMI ?? 0,
      m.totalAdmissions ?? 0,
      m.AllMortalityRate != null ? `${m.AllMortalityRate}%` : '—',
      m.InHospMortalityRate != null ? `${m.InHospMortalityRate}%` : '—',
      m.D2B ? `${m.D2B} min` : '—'
    ], idx % 2 === 1, [1]);
  });

  addHighlightRow(ws, [
    'Full Period Total / Mean',
    totHf,
    totSt,
    totNst,
    totAdm,
    `${metrics.displayOverallMortality ?? '0.0'}%`,
    `${metrics.displayOverallInHospMortality ?? '0.0'}%`,
    metrics.meanD2B ? `${metrics.meanD2B} min` : '—'
  ]);
  ws.addRow([]);

  // 8. LONGITUDINAL FOLLOW-UP & RETENTION SUMMARY
  const fu = metrics.followupAnalytics || {};
  addSectionHeader(ws, '8. LONGITUDINAL FOLLOW-UP & RETENTION ANALYTICS', COLOR_TEAL_PRIMARY);
  addTableHeader(ws, [
    'Follow-Up Retention Metric',
    'Overall Value',
    'Completed Visits',
    'Pending / Scheduled',
    'Overdue / LTFU Risk',
    'Deceased Closed',
    'Actionable Visits',
    'Clinical Governance Note'
  ], COLOR_SLATE_HEADER);

  const actionableVisits = Math.max(0, (fu.totalVisits || 0) - (fu.deceasedCount || 0));
  addDataRow(ws, [
    'Overall Milestone Compliance Rate',
    `${fu.complianceRate ?? 0}%`,
    fu.completedVisits ?? 0,
    fu.pendingVisits ?? 0,
    fu.overdueVisits ?? 0,
    fu.deceasedCount ?? 0,
    actionableVisits,
    'Excludes deceased/cancelled from compliance denominator'
  ], false, [1]);

  addDataRow(ws, [
    'Active Outreach Pipeline & Call Reachability',
    `${fu.reachabilityRate ?? 0}%`,
    fu.answeredEpisodes ?? 0,
    fu.dueThisMonthCount ?? 0,
    fu.inGraceCount ?? 0,
    fu.protocolCompletedCount ?? 0,
    fu.totalPatients ?? 0,
    `Reached ${fu.answeredEpisodes ?? 0}/${fu.attemptedEpisodes ?? 0} attempted · Due this month: ${fu.dueThisMonthCount ?? 0} · Grace: ${fu.inGraceCount ?? 0}`
  ], true, [1]);

  if (Array.isArray(fu.byRegistry) && fu.byRegistry.length > 0) {
    fu.byRegistry.forEach((r, idx) => {
      addDataRow(ws, [
        `${r.registry} Follow-Up Outreach Adherence`,
        `${r.compliancePct ?? 0}%`,
        r.Completed ?? 0,
        r.Pending ?? 0,
        r.Overdue ?? 0,
        r.Deceased ?? 0,
        r.total ?? 0,
        `${r.episodes ?? 0} enrolled ${r.registry} follow-up episodes`
      ], idx % 2 === 1, [1]);
    });
  }
}

/**
 * Build Tab 6: "Follow-Up & Retention" (Matches Section 7 of Executive Dashboard 1:1)
 */
function buildFollowupRetentionSheet(ws, metrics, cohortsSummary, filterSummary) {
  const { totalRecords, hfCount, stemiCount, nstemiCount } = cohortsSummary;
  const fu = metrics.followupAnalytics || {};
  const tasksList = Array.isArray(metrics.followupTasks) ? metrics.followupTasks : [];

  ws.columns = [
    { width: 34 },
    { width: 20 },
    { width: 20 },
    { width: 20 },
    { width: 20 },
    { width: 20 },
    { width: 22 },
    { width: 32 }
  ];

  addBanner(
    ws,
    'CARE HOSPITALS — LONGITUDINAL FOLLOW-UP & RETENTION AUDIT',
    'Milestone Compliance Funnel, Registry Outreach Status, Call Reachability & Cohort Retention Protocol',
    totalRecords,
    hfCount,
    stemiCount,
    nstemiCount,
    filterSummary,
    'FFF0FDFA',
    'FF0F766E'
  );

  // 1. FOLLOW-UP & RETENTION HEADLINE KPIS
  addSectionHeader(ws, '1. FOLLOW-UP & RETENTION HEADLINE KPIS', COLOR_NAVY_DARK);
  addTableHeader(ws, [
    'Retention KPI Metric',
    'Metric Value',
    'Sub-Breakdown / Denominator',
    'Registry Scope',
    'Benchmark / Note',
    '', '', ''
  ], COLOR_SLATE_HEADER);

  const actionableVisits = Math.max(0, (fu.totalVisits || 0) - (fu.deceasedCount || 0));
  const kpiRows = [
    ['Milestone Compliance Rate (%)', `${fu.complianceRate ?? 0}%`, `${fu.completedVisits ?? 0} completed / ${actionableVisits} actionable visits`, 'All Registries', 'Excludes deceased & superseded visits'],
    ['Active Pipeline', fu.pendingVisits ?? 0, `Due this month: ${fu.dueThisMonthCount ?? 0}`, 'All Registries', 'Scheduled & pending nurse outreach'],
    ['Overdue / LTFU Risk Visits', fu.overdueVisits ?? 0, `${fu.deceasedCount ?? 0} deceased exclusions`, 'All Registries', 'Missed, Overdue, Max Attempts, LTFU & Unable to Contact'],
    ['Call Reachability Rate (%)', `${fu.reachabilityRate ?? 0}%`, `${fu.answeredEpisodes ?? 0} answered / ${fu.attemptedEpisodes ?? 0} attempted episodes`, 'All Registries', `${fu.protocolCompletedCount ?? 0} ACS episodes completed full protocol`]
  ];
  kpiRows.forEach((row, idx) => addDataRow(ws, [...row, '', '', ''], idx % 2 === 1, [1]));
  ws.addRow([]);

  // 2. MILESTONE COMPLETION FUNNEL
  addSectionHeader(ws, '2. MILESTONE COMPLETION FUNNEL (BY INTERVAL)', COLOR_TEAL_PRIMARY);
  addTableHeader(ws, [
    'Milestone Interval',
    'Completed Visits',
    'Pending / Scheduled',
    'Overdue / LTFU',
    'Deceased Closed',
    'Total Scheduled Visits',
    'Compliance Rate (%)',
    'Operational Interpretation'
  ], COLOR_SLATE_HEADER);

  const milestones = Array.isArray(fu.milestones) ? fu.milestones : [];
  if (milestones.length === 0) {
    addDataRow(ws, ['No milestone follow-up data matching current filters', 0, 0, 0, 0, 0, '0.0%', '—'], false, [1]);
  } else {
    milestones.forEach((m, idx) => {
      addDataRow(ws, [
        m.milestone,
        m.Completed ?? m.completed ?? 0,
        m.Pending ?? m.pending ?? 0,
        m.Overdue ?? m.overdue ?? 0,
        m.Deceased ?? m.deceased ?? 0,
        m.total ?? 0,
        `${m.compliancePct ?? m.completionRate ?? 0}%`,
        'Completed / (Total - Deceased)'
      ], idx % 2 === 1, [1]);
    });
  }
  ws.addRow([]);

  // 3. REGISTRY-WISE OUTREACH STATUS
  addSectionHeader(ws, '3. REGISTRY-WISE OUTREACH STATUS (HF VS STEMI VS NSTEMI)', COLOR_AMBER_DARK);
  addTableHeader(ws, [
    'Registry Cohort',
    'Enrolled Episodes',
    'Completed Visits',
    'Pending Visits',
    'Overdue / LTFU',
    'Deceased Closed',
    'Total Scheduled Visits',
    'Compliance Rate (%)'
  ], COLOR_SLATE_HEADER);

  const byReg = Array.isArray(fu.byRegistry) ? fu.byRegistry : [];
  if (byReg.length === 0) {
    addDataRow(ws, ['No registry breakdown available', 0, 0, 0, 0, 0, 0, '0.0%'], false, [1]);
  } else {
    byReg.forEach((r, idx) => {
      addDataRow(ws, [
        r.registry,
        r.episodes ?? 0,
        r.Completed ?? 0,
        r.Pending ?? 0,
        r.Overdue ?? 0,
        r.Deceased ?? 0,
        r.total ?? 0,
        `${r.compliancePct ?? 0}%`
      ], idx % 2 === 1, [1]);
    });
  }
  ws.addRow([]);

  // 4. COMPLETED FOLLOW-UPS BY CALL ATTEMPT
  addSectionHeader(ws, '4. COMPLETED FOLLOW-UPS BY CALL ATTEMPT', COLOR_NAVY_DARK);
  addTableHeader(ws, [
    'Call Attempt Bucket',
    'Completed Follow-Ups',
    'Share of Completed (%)',
    'Visit Mode / Interpretation',
    '', '', '', ''
  ], COLOR_SLATE_HEADER);

  const attempts = Array.isArray(fu.attemptDistribution) ? fu.attemptDistribution : [];
  const totalCompletedCalls = attempts.reduce((sum, x) => sum + Number(x.completed ?? x.reached ?? 0), 0);
  if (attempts.length === 0) {
    addDataRow(ws, ['No completed follow-up call data available', 0, '0.0%', '—', '', '', '', ''], false, [1]);
  } else {
    attempts.forEach((a, idx) => {
      const completedCnt = Number(a.completed ?? a.reached ?? 0);
      const sharePct = totalCompletedCalls > 0 ? ((completedCnt / totalCompletedCalls) * 100).toFixed(1) : '0.0';
      const interp = a.bucket === '0 Calls'
        ? 'In-person visit / completed without call'
        : a.bucket === '3+ Calls'
          ? 'Completed after 3+ outreach attempts'
          : `Completed on ${a.bucket} attempt`;
      addDataRow(ws, [
        a.bucket,
        completedCnt,
        `${sharePct}%`,
        interp,
        '', '', '', ''
      ], idx % 2 === 1, [1]);
    });
  }
  ws.addRow([]);

  // 5. COHORT RETENTION PROTOCOL (HF VISIT MODES & ACS PROTOCOL)
  addSectionHeader(ws, '5. COHORT-SPECIFIC FOLLOW-UP PROTOCOLS (HF MODALITY & ACS RETENTION)', COLOR_TEAL_PRIMARY);
  addTableHeader(ws, [
    'Cohort / Category',
    'Metric / Modality',
    'Episode / Visit Count',
    'Share / Compliance (%)',
    'Protocol Completed / Grace',
    'Due Now',
    'Overdue / LTFU',
    'Scope Notes'
  ], COLOR_SLATE_HEADER);

  const hfModes = Array.isArray(fu.hfModeBreakdown) ? fu.hfModeBreakdown : [];
  hfModes.forEach((hm, idx) => {
    addDataRow(ws, [
      'Heart Failure (HF)',
      hm.name,
      hm.count ?? 0,
      `${hm.percent ?? 0}%`,
      fu.hfSummary?.completed ?? 0,
      fu.hfSummary?.pending ?? 0,
      fu.hfSummary?.overdue ?? 0,
      `HF Overall Compliance: ${fu.hfSummary?.complianceRate ?? 0}%`
    ], idx % 2 === 1, [1]);
  });

  const acsComp = Array.isArray(fu.acsComparison) ? fu.acsComparison : [];
  acsComp.forEach((ac, idx) => {
    addDataRow(ws, [
      `ACS (${ac.registry})`,
      '1M/3M/6M/12M Protocol',
      ac.episodes ?? 0,
      `${ac.complianceRate ?? 0}%`,
      `${ac.protocolDone ?? 0} Full / ${ac.inGrace ?? 0} Grace`,
      ac.dueNow ?? 0,
      ac.overdue ?? 0,
      `${ac.completed ?? 0} completed visits`
    ], (hfModes.length + idx) % 2 === 1, [1]);
  });

  if (tasksList.length > 0) {
    ws.addRow([]);
    addSectionHeader(ws, `6. FILTERED FOLLOW-UP EPISODE ROSTER (${tasksList.length} EPISODES)`, COLOR_NAVY_DARK);
    addTableHeader(ws, [
      'Patient Name',
      'UHID',
      'Registry',
      'Current Milestone',
      'Status',
      'Target Date',
      'Call Attempts',
      'Visit Mode / Assigned Nurse'
    ], COLOR_SLATE_HEADER);

    tasksList.forEach((t, idx) => {
      addDataRow(ws, [
        t.patient_name || 'N/A',
        t.uhid || t.mr_no || (t.reg_patient_id ? `PAT-${t.reg_patient_id}` : 'N/A'),
        t.registry_type || 'HF',
        t.timeframe || (t.visit_no ? `Visit ${t.visit_no}` : 'Scheduled'),
        t.status || 'Required',
        t.target_date || 'N/A',
        t.attempt_count ?? 0,
        `${t.visit_mode || 'Telephonic'}${t.assigned_nurse ? ` · ${t.assigned_nurse}` : ''}`
      ], idx % 2 === 1, [1]);
    });
  }
}

/**
 * Build Tab 2: "Financial Analysis & Billing" (Matches Financial Tab 1:1 & Honors Global Filters)
 */
function buildFinancialAnalysisSheet(ws, metrics, cohortsSummary, filterSummary) {
  const { totalRecords, hfCount, stemiCount, nstemiCount } = cohortsSummary;

  ws.columns = [
    { width: 34 },
    { width: 22 },
    { width: 22 },
    { width: 22 },
    { width: 22 },
    { width: 22 },
    { width: 22 },
    { width: 28 }
  ];

  addBanner(
    ws,
    'CARE HOSPITALS — FINANCIAL & RESOURCE UTILIZATION AUDIT',
    'Cross-Registry Payer Realization, Heart Failure Cost Intelligence, ACS Cost Drivers & Billing Reconciliation',
    totalRecords,
    hfCount,
    stemiCount,
    nstemiCount,
    filterSummary,
    'FFFFFBEB',
    'FF92400E'
  );

  const costStats = metrics.costStats || {};
  const stay = metrics.detailedStayStats || {};
  const staySummary = metrics.stayStats || {};
  const compList = metrics.costComponentComposition || [];
  const cathShare = compList[0] || { percent: 0, amount: 0, avgAmount: 0 };
  const hfFin = metrics.hfFinancial || null;
  const hfSummary = hfFin?.summary || {};

  // 1. FINANCIAL & RESOURCE HEADLINE KPIS
  addSectionHeader(ws, '1. FINANCIAL & RESOURCE HEADLINE KPIS', COLOR_AMBER_DARK);
  addTableHeader(ws, [
    'Financial KPI Metric',
    'Consolidated Value',
    'STEMI Breakdown',
    'NSTEMI Breakdown',
    'Heart Failure (HF)',
    'Evaluated / Billed Scope',
    'Clinical / Revenue Interpretation',
    ''
  ], COLOR_SLATE_HEADER);

  const finKpis = [
    [
      'Total Revenue / In-Hospital Spend',
      costStats.combinedDisplay || '₹ 0.00 Cr',
      costStats.stemiDisplay || '₹ 0.00 Cr',
      costStats.nstemiDisplay || '₹ 0.00 Cr',
      costStats.hfDisplay || formatLakhOrCr(hfSummary.totalSpend || 0),
      `${costStats.billedAcsCount ?? 0} Billed of ${totalRecords} Total`,
      'Actual billed charges from hospitalization tables',
      ''
    ],
    [
      'Average Cost per Billed Admission',
      formatCurrency(metrics.totalCostPerAdmission ?? 0),
      formatCurrency(costStats.stemiAvgCost ?? 0),
      formatCurrency(costStats.nstemiAvgCost ?? 0),
      formatCurrency(costStats.hfAvgCost ?? hfSummary.avgCost ?? 0),
      'Billed Admissions Only',
      'Mean hospital realization per billed encounter',
      ''
    ],
    [
      'Cath Lab & Stent Share',
      `${cathShare.percent ?? 0}%`,
      `Packages Total: ${formatLakhOrCr(cathShare.amount || 0)}`,
      `Avg / Case: ${formatCurrency(cathShare.avgAmount || 0)}`,
      hfSummary.ipAvgCost ? `HF IP Avg: ${formatCurrency(hfSummary.ipAvgCost)}` : '—',
      `${costStats.billedAcsCount ?? 0} Billed Cases`,
      'Largest primary procedural cost driver',
      ''
    ],
    [
      'Average Length of Stay (ALOS)',
      staySummary.combinedAvg || '0.0 days',
      staySummary.stemiAvg || '0.0 d',
      staySummary.nstemiAvg || '0.0 d',
      hfSummary.ipAvgStayDays ? `HF IP: ${hfSummary.ipAvgStayDays} d` : '—',
      `${staySummary.combinedCount ?? 0} Evaluated Stays`,
      'ICCU + Stepdown ICU + General Floor',
      ''
    ],
    [
      'Billed Coverage & Cumulative Spend',
      `${costStats.billedAcsCount ?? 0} Billed`,
      `ACS Cohort: ${stemiCount + nstemiCount}`,
      `HF Billed: ${costStats.hfBilledCount ?? hfSummary.billedCount ?? 0} / ${hfCount}`,
      `Combined: ${formatLakhOrCr(costStats.combinedRaw ?? 0)}`,
      filterSummary,
      'Real-time filtered multi-registry billing coverage',
      ''
    ]
  ];
  finKpis.forEach((r, idx) => addDataRow(ws, r, idx % 2 === 1, [1]));
  ws.addRow([]);

  // 2. CROSS-REGISTRY PAYER REALIZATION & MONTHLY COST TRAJECTORY (ALL 3 REGISTRIES)
  addSectionHeader(ws, '2. CROSS-REGISTRY PAYER REALIZATION & MONTHLY COST TRAJECTORY (HF, STEMI & NSTEMI)', COLOR_TEAL_PRIMARY);
  addTableHeader(ws, [
    'Payer Scheme (All 3 Registries)',
    'Billed Cases',
    'Average Cost / Admission (₹)',
    'Total Revenue Realized (₹)',
    'Total Revenue (Compact)',
    'Revenue Share (%)',
    'Payer Note',
    ''
  ], COLOR_SLATE_HEADER);

  const payerSchemeRows = metrics.costAndRevenueByPayer || [];
  payerSchemeRows.forEach((p, idx) => {
    addDataRow(ws, [
      p.scheme,
      p.count ?? 0,
      formatCurrency(p.avgCost ?? 0),
      formatCurrency(p.totalRevenue ?? 0),
      formatLakhOrCr(p.totalRevenue ?? 0),
      `${p.sharePct ?? 0}%`,
      p.scheme === 'Insurance' ? 'Private / TPA settlement' : (p.scheme === 'Arogyasree' ? 'State scheme package tariff' : (p.scheme === 'Govt' ? 'Government / CGHS / ECHS' : 'Direct / Cash self-pay')),
      ''
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  addTableHeader(ws, ['Payer Mix Distribution (Billed Cases)', 'Proportion (%)', 'Billed Cases', 'Reimbursement Scope', '', '', '', ''], COLOR_SLATE_HEADER);
  const allPayerMixRows = metrics.costByPayerData || [];
  allPayerMixRows.forEach((p, idx) => {
    addDataRow(ws, [
      p.name,
      `${p.value ?? 0}%`,
      p.count ?? 0,
      'Billed HF, STEMI & NSTEMI encounters (total_cost > 0)',
      '', '', '', ''
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  addTableHeader(ws, ['Calendar Month', 'STEMI Avg Cost (₹)', 'NSTEMI Avg Cost (₹)', 'HF Avg Cost (₹)', 'STEMI Cases', 'NSTEMI Cases', 'HF Cases', 'Trajectory Note'], COLOR_SLATE_HEADER);
  const months = metrics.monthlyTrends || [];
  months.forEach((m, idx) => {
    addDataRow(ws, [
      m.month,
      m.CostSTEMI != null ? formatCurrency(m.CostSTEMI) : '—',
      m.CostNSTEMI != null ? formatCurrency(m.CostNSTEMI) : '—',
      m.CostHF != null ? formatCurrency(m.CostHF) : '—',
      m.STEMI ?? 0,
      m.NSTEMI ?? 0,
      m.HF ?? 0,
      'Monthly average billed cost across HF, STEMI & NSTEMI'
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  // 3. HEART FAILURE (HF) FINANCIAL INTELLIGENCE (hf_hospitalization)
  addSectionHeader(ws, '3. HEART FAILURE (HF) FINANCIAL INTELLIGENCE (hf_hospitalization)', COLOR_TEAL_PRIMARY);
  addTableHeader(ws, ['HF Cost Component Group', 'Total Spend (₹)', 'Total Spend (Compact)', 'Share (%)', 'Visit Type / Billing Scope', '', '', ''], COLOR_SLATE_HEADER);
  const hfCompRows = hfFin?.costBreakdown || [];
  hfCompRows.forEach((c, idx) => {
    addDataRow(ws, [
      c.name,
      formatCurrency(c.amount ?? 0),
      formatLakhOrCr(c.amount ?? 0),
      `${c.percent ?? 0}%`,
      'Heart Failure Cost of Care (hf_hospitalization)',
      '', '', ''
    ], idx % 2 === 1, [1]);
  });
  addHighlightRow(ws, [
    'Total HF Spend & Visit Type Comparison',
    formatCurrency(hfSummary.totalSpend ?? 0),
    formatLakhOrCr(hfSummary.totalSpend ?? 0),
    `${hfSummary.billedCount ?? 0} Billed Cases`,
    `IP: ${hfSummary.ipCount ?? 0} cases (Avg ${formatCurrency(hfSummary.ipAvgCost ?? 0)}, ${hfSummary.ipAvgStayDays ?? 0}d) · OP: ${hfSummary.opCount ?? 0} cases (Avg ${formatCurrency(hfSummary.opAvgCost ?? 0)})`,
    '', '', ''
  ]);
  ws.addRow([]);

  addTableHeader(ws, ['GDMT Adherence Bracket (4 Pillars)', 'Billed Cases', 'Avg Spend (₹)', 'Total Spend (₹)', 'Total Spend (Compact)', 'Clinical Value Tier', '', ''], COLOR_SLATE_HEADER);
  (hfFin?.costByGdmtAdherence || []).forEach((g, idx) => {
    addDataRow(ws, [
      g.bracket,
      g.count ?? 0,
      formatCurrency(g.avgCost ?? 0),
      formatCurrency(g.totalCost ?? 0),
      formatLakhOrCr(g.totalCost ?? 0),
      '4-pillar GDMT adherence vs HF hospitalization spend',
      '', ''
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  addTableHeader(ws, ['HF Device Therapy & MACE Category', 'Billed Cases', 'Avg Cost (₹)', 'Total Spend (₹)', 'Total Spend (Compact)', 'Clinical Acuity Note', '', ''], COLOR_SLATE_HEADER);
  const hfDev = hfFin?.costByDeviceAndMace || {};
  (hfDev.bars || []).forEach((d, idx) => {
    addDataRow(ws, [
      d.category,
      d.count ?? 0,
      formatCurrency(d.avgCost ?? 0),
      formatCurrency(d.totalCost ?? 0),
      formatLakhOrCr(d.totalCost ?? 0),
      d.category.includes('MACE') ? `MACE Cost Multiplier: ${hfDev.maceMultiplier ?? 0}x` : 'Device vs medical-only stratification',
      '', ''
    ], idx % 2 === 1, [1]);
  });
  addHighlightRow(ws, [
    'HF Device & MACE Multipliers',
    `Device Cases: ${hfDev.deviceCohortCount ?? 0}`,
    `Device Avg: ${formatCurrency(hfDev.deviceCohortAvg ?? 0)}`,
    `Non-Device Avg: ${formatCurrency(hfDev.nonDeviceAvg ?? 0)}`,
    `MACE Avg: ${formatCurrency(hfDev.maceAvgCost ?? 0)}`,
    `MACE Multiplier: ${hfDev.maceMultiplier ?? 0}x`,
    '', ''
  ]);
  ws.addRow([]);

  addTableHeader(ws, ['HF NYHA Severity Class', 'Billed Cases', 'Combined Avg (₹)', 'HFrEF Avg (₹)', 'HFpEF Avg (₹)', 'Total Spend (₹)', 'Total Spend (Compact)', ''], COLOR_SLATE_HEADER);
  (hfFin?.costByNyhaAndPhenotype || []).forEach((t, idx) => {
    addDataRow(ws, [
      t.tier,
      t.count ?? 0,
      formatCurrency(t.avgCost ?? 0),
      formatCurrency(t.hfrefAvgCost ?? 0),
      formatCurrency(t.hfpefAvgCost ?? 0),
      formatCurrency(t.totalCost ?? 0),
      formatLakhOrCr(t.totalCost ?? 0),
      ''
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  // 4. ACS (STEMI & NSTEMI) PROCEDURAL & RISK-ADJUSTED COST DRIVERS
  addSectionHeader(ws, '4. ACS (STEMI & NSTEMI) PROCEDURAL & RISK-ADJUSTED COST DRIVERS', COLOR_NAVY_DARK);
  addTableHeader(ws, [
    'Cost Category Group',
    'Total Amount (₹)',
    'Total Amount (Compact)',
    'Avg / Billed Case (₹)',
    'Share of Billed Spend (%)',
    'Source Billing Columns',
    '', ''
  ], COLOR_SLATE_HEADER);

  const compTotal = compList.reduce((s, c) => s + (c.amount || 0), 0);
  compList.forEach((c, idx) => {
    addDataRow(ws, [
      c.name,
      formatCurrency(c.amount || 0),
      formatLakhOrCr(c.amount || 0),
      formatCurrency(c.avgAmount || 0),
      `${c.percent ?? 0}%`,
      c.name.includes('Cath') ? 'package_cost' : (c.name.includes('Labs') ? 'laboratory_cost + non_invasive_lab_cost' : (c.name.includes('Drugs') ? 'drugs_disposables_cost' : (c.name.includes('Beds') ? 'bed_charges' : 'consultation + radiology + misc'))),
      '', ''
    ], idx % 2 === 1, [1]);
  });
  addHighlightRow(ws, [
    'Total Component Composition',
    formatCurrency(compTotal),
    formatLakhOrCr(compTotal),
    formatCurrency(metrics.totalCostPerAdmission ?? 0),
    compTotal > 0 ? '100.0%' : '0.0%',
    `${costStats.billedAcsCount ?? 0} billed admissions`,
    '', ''
  ]);
  ws.addRow([]);

  addTableHeader(ws, ['Treatment / Reperfusion Strategy', 'STEMI Avg Cost (₹)', 'NSTEMI Avg Cost (₹)', 'Heart Failure Avg Cost (₹)', 'Economic Profile', '', '', ''], COLOR_SLATE_HEADER);
  const stratCost = metrics.averageCostData || [];
  const stemiC = stratCost.find(s => s.registry === 'STEMI') || { PAMI: 0, Thrombolysis: 0, Conservative: 0 };
  const nstemiC = stratCost.find(s => s.registry === 'NSTEMI') || { PAMI: 0, Thrombolysis: 0, Conservative: 0 };
  const hfC = stratCost.find(s => s.registry === 'HF') || { Conservative: 0 };

  addDataRow(ws, ['Primary PCI (PAMI)', formatCurrency(stemiC.PAMI ?? 0), formatCurrency(nstemiC.PAMI ?? 0), 'N/A', 'Cath lab interventional package + stent cost', '', '', ''], false, [1]);
  addDataRow(ws, ['Thrombolysis Therapy', formatCurrency(stemiC.Thrombolysis ?? 0), 'N/A', 'N/A', 'Lytic drug administration & ICU monitoring', '', '', ''], true, [1]);
  addDataRow(ws, ['Conservative Medical Care', formatCurrency(stemiC.Conservative ?? 0), formatCurrency(nstemiC.Conservative ?? 0), formatCurrency(hfC.Conservative ?? 0), 'In-patient medical stabilization & ward stay', '', '', ''], false, [1]);
  ws.addRow([]);

  addTableHeader(ws, [
    'Culprit Vessel / Pathway',
    'Billed Cases',
    'Overall Avg Cost (₹)',
    'Primary PCI (PAMI) Avg Cost (₹)',
    'Non-PAMI Avg Cost (₹)',
    'PAMI Share (%)',
    'Total Vessel Spend (₹)',
    'Total Vessel Spend (Compact)'
  ], COLOR_SLATE_HEADER);

  const vesselRows = metrics.costByCulpritVessel || [];
  vesselRows.forEach((v, idx) => {
    addDataRow(ws, [
      v.vessel,
      v.count ?? 0,
      formatCurrency(v.avgCost ?? 0),
      formatCurrency(v.pamiAvgCost ?? 0),
      formatCurrency(v.nonPamiAvgCost ?? 0),
      `${v.pamiPct ?? 0}%`,
      formatCurrency(v.totalCost ?? 0),
      formatLakhOrCr(v.totalCost ?? 0)
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  addTableHeader(ws, [
    'TIMI Risk Tier',
    'Total Billed Cases',
    'Overall Avg Cost (₹)',
    'STEMI Avg Cost (₹)',
    'STEMI Billed Count',
    'NSTEMI Avg Cost (₹)',
    'NSTEMI Billed Count',
    'Total Tier Spend (Compact)'
  ], COLOR_SLATE_HEADER);

  const timiCostRows = metrics.costByTimiTier || [];
  timiCostRows.forEach((t, idx) => {
    addDataRow(ws, [
      t.tier,
      t.count ?? 0,
      formatCurrency(t.avgCost ?? 0),
      formatCurrency(t.stemiAvgCost ?? 0),
      t.stemiCount ?? 0,
      formatCurrency(t.nstemiAvgCost ?? 0),
      t.nstemiCount ?? 0,
      formatLakhOrCr(t.totalCost ?? 0)
    ], idx % 2 === 1, [1]);
  });
  ws.addRow([]);

  // 5. DETAILED BILLING RECONCILIATION, STAY UTILIZATION & READMISSIONS
  addSectionHeader(ws, '5. DETAILED BILLING RECONCILIATION, STAY UTILIZATION & READMISSIONS', COLOR_AMBER_DARK);
  addTableHeader(ws, [
    'In-Hospital Cost Component (Combined)',
    'Average Cost / Billed Admission (₹)',
    'Realized Total Spend (₹)',
    'Total Spend (Compact)',
    'Proportion of Total Cost (%)',
    'Optimization Focus',
    '', ''
  ], COLOR_SLATE_HEADER);

  const costItems = metrics.costBreakdown || [];
  const totalCostSum = costItems.reduce((acc, it) => acc + (it.totalAmount || 0), 0);
  const hfFinComp = hfFin?.costBreakdown || [];
  const hfBilledTotal = hfSummary?.totalSpend || 0;
  costItems.forEach((c, idx) => {
    const pct = totalCostSum > 0 ? ((c.totalAmount / totalCostSum) * 100).toFixed(1) : '0.0';
    addDataRow(ws, [
      c.label,
      formatCurrency(c.amount ?? 0),
      formatCurrency(c.totalAmount ?? 0),
      formatLakhOrCr(c.totalAmount ?? 0),
      `${pct}%`,
      c.label.includes('Packages') ? 'Cath-Lab & procedure package standardization (HF + ACS)' : (c.label.includes('Drugs') ? 'Formulary antiplatelet, GDMT & inotrope protocol' : 'Unified HF + STEMI + NSTEMI component audit'),
      '', ''
    ], idx % 2 === 1, [1]);
  });
  if (hfFinComp.length > 0 && hfBilledTotal > 0) {
    addDataRow(ws, [
      'HF Subtotal Within Combined Spend',
      formatCurrency(hfSummary.avgCost ?? 0),
      formatCurrency(hfBilledTotal),
      formatLakhOrCr(hfBilledTotal),
      totalCostSum > 0 ? `${((hfBilledTotal / totalCostSum) * 100).toFixed(1)}%` : '0.0%',
      `${hfSummary.billedCount ?? 0} billed HF encounters reconciled above`,
      '', ''
    ], false, [1]);
  }
  addHighlightRow(ws, [
    'Total Combined Cost',
    formatCurrency(metrics.totalCostPerAdmission ?? 0),
    formatCurrency(totalCostSum),
    formatLakhOrCr(totalCostSum),
    totalCostSum > 0 ? '100.0%' : '0.0%',
    'Reconciled across billed HF, STEMI & NSTEMI admissions',
    '', ''
  ]);
  ws.addRow([]);

  addTableHeader(ws, ['Clinical Care Unit / Readmission Metric', 'Duration / Rate', 'Utilization & Continuity Role', '', '', '', '', ''], COLOR_SLATE_HEADER);
  addDataRow(ws, ['Total Hospital Stay (ALOS)', stay.totalStayDays || staySummary.combinedAvg || '0.0 days', 'Combined in-patient stay across ACS admissions', '', '', '', '', ''], false, [1]);
  addDataRow(ws, ['Intensive Coronary Care Unit (ICCU)', stay.iccuHours || '0 hrs', 'Acute post-infarct intensive hemodynamic monitoring', '', '', '', '', ''], true, [1]);
  addDataRow(ws, ['Stepdown ICU / HDU', stay.stepdownHours || '0 hrs', 'Intermediate telemetry cardiac care', '', '', '', '', ''], false, [1]);
  addDataRow(ws, ['General Floor / Ward', stay.floorDays || '0.0 days', 'Ambulation, counseling & discharge optimization', '', '', '', '', ''], true, [1]);
  addDataRow(ws, ['Overall 30-Day Readmissions', `${metrics.displayTotalReadmissions ?? 0} (${metrics.displayOverallReadmissionRate ?? '0.0'}%)`, 'All-registry 30-day readmission volume & rate', '', '', '', '', ''], false, [1]);
  addDataRow(ws, ['HF 30-Day Readmission Rate', `${metrics.displayHfReadmissionRate ?? '0.0'}%`, 'Heart Failure 30-day readmission continuity metric', '', '', '', '', ''], true, [1]);
}

/**
 * Populate ACS Clinical Patient Roster (STEMI or NSTEMI) with 30 columns (28 clinical + 2 financial)
 */
function populateAcsPatientSheet(patientSheet, targetCohort, registryType = 'STEMI') {
  patientSheet.views = [{ state: 'frozen', ySplit: 1 }];

  patientSheet.columns = [
    { header: 'SI No', key: 'siNo', width: 8 },
    { header: 'MR No', key: 'mrNo', width: 14 },
    { header: 'IP No', key: 'ipNo', width: 14 },
    { header: 'ACS No / Registry No', key: 'acsNo', width: 22 },
    { header: 'Patient ID', key: 'patientId', width: 18 },
    { header: 'Patient Name', key: 'patientName', width: 24 },
    { header: 'Primary Consultant', key: 'primaryConsultant', width: 28 },
    { header: 'Type', key: 'registryType', width: 12 },
    { header: 'Gender', key: 'gender', width: 10 },
    { header: 'Age', key: 'age', width: 8 },
    { header: 'Contact details: Phone', key: 'phone', width: 22 },
    { header: 'Date of Admission', key: 'admissionDate', width: 18 },
    { header: 'Date of Discharge', key: 'dischargeDate', width: 18 },
    { header: 'Presentation', key: 'presentation', width: 28 },
    { header: 'TIMI Score', key: 'timiScore', width: 12 },
    { header: 'TIMI Risk', key: 'timiRisk', width: 16 },
    { header: 'Strategy', key: 'strategy', width: 22 },
    { header: 'D2B (min)', key: 'doorToBalloonTime', width: 12 },
    { header: 'D2N (min)', key: 'doorToNeedleTime', width: 12 },
    { header: 'Comorbidities', key: 'comorbidities', width: 36 },
    { header: 'Medications', key: 'medications', width: 42 },
    { header: 'Thrombolytic Agents', key: 'thrombolysisAgent', width: 28 },
    { header: 'Culprit Vessel', key: 'culpritVessel', width: 22 },
    { header: 'TIMI Flow', key: 'postProcTimiFlow', width: 14 },
    { header: 'Mortality', key: 'mortality', width: 12 },
    { header: 'Target Vessel Re-MI', key: 'reMi', width: 20 },
    { header: 'Non-Fatal Stroke / CVA', key: 'stroke', width: 22 },
    { header: 'Major In-Hospital Bleeding', key: 'majorBleeding', width: 26 },
    { header: 'Payer / Insurance Mode', key: 'insuranceMode', width: 22 },
    { header: 'Total Billed Cost (₹)', key: 'billedCost', width: 18 }
  ];

  const headerRow = patientSheet.getRow(1);
  headerRow.height = 28;
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: COLOR_SLATE_HEADER }
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: COLOR_NAVY_DARK } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };
  });

  const isYes = (v) => v === true || v === 1 || v === '1' || v === 'Yes' || v === 'yes';

  const collectOptions = (flagDefs, ...textOrArraySources) => {
    const set = new Set();
    if (Array.isArray(flagDefs)) {
      for (const [flagVal, label] of flagDefs) {
        if (isYes(flagVal)) set.add(label);
      }
    }
    for (const src of textOrArraySources) {
      if (Array.isArray(src)) {
        src.forEach(item => {
          if (item != null) {
            const trimmed = String(item).trim();
            if (trimmed && trimmed !== 'N/A' && trimmed !== 'None' && trimmed !== 'undefined' && trimmed !== 'null') {
              set.add(trimmed);
            }
          }
        });
      } else if (typeof src === 'string') {
        src.split(',').forEach(item => {
          const trimmed = item.trim();
          if (trimmed && trimmed !== 'N/A' && trimmed !== 'None' && trimmed !== 'undefined' && trimmed !== 'null') {
            set.add(trimmed);
          }
        });
      }
    }
    return Array.from(set);
  };

  targetCohort.forEach((p, index) => {
    const mrNo = p.mrNo || p.mr_no || p.care_mr_no || (p.uhid ? p.uhid.replace('CARE-', 'MR-') : 'N/A');
    const ipNo = p.ipNo || p.ip_no || p.patient_ip_no || 'N/A';
    const typeStr = p.registryType || registryType || 'STEMI';

    const rawAcsNo = p.acsNo || p.acs_no || (p.stemiId ? `ACS.${String(p.stemiId).padStart(4, '0')}` : (p.nstemiId ? `ACS.${String(p.nstemiId).padStart(4, '0')}` : (p.id ? `ACS.${String(p.id).replace(/\D/g, '').padStart(4, '0')}` : 'N/A')));
    const acsNo = typeStr === 'STEMI'
      ? (/^STEMI-/i.test(rawAcsNo) ? rawAcsNo : `STEMI-${rawAcsNo}`)
      : (typeStr === 'NSTEMI'
        ? (/^NSTEMI-/i.test(rawAcsNo) ? rawAcsNo : `NSTEMI-${rawAcsNo}`)
        : rawAcsNo);

    const patientId = p.uhid || (p.regPatientId ? `PAT-${p.regPatientId}` : (p.reg_patient_id ? `PAT-${p.reg_patient_id}` : (p.id || 'N/A')));
    const patientName = p.patientName || p.patient_name || (p.stemiId ? `Patient ST-${p.stemiId}` : (p.nstemiId ? `Patient NS-${p.nstemiId}` : 'Patient'));
    const primaryConsultant = p.primaryConsultant || p.primary_consultant || 'Unassigned';
    const gender = p.gender || 'N/A';
    const age = p.age != null && p.age !== '' ? Number(p.age) : 'N/A';
    const phone = p.phone || p.phone_no || p.phoneNo || p.contact_phone || 'N/A';

    const formatDateVal = (v) => {
      if (!v) return 'N/A';
      try {
        const d = new Date(v);
        if (isNaN(d.getTime())) return String(v);
        return d.toISOString().slice(0, 10);
      } catch {
        return String(v);
      }
    };
    const admissionDate = formatDateVal(p.admissionDate || p.admission_date);
    const dischargeDate = formatDateVal(p.dischargeDate || p.discharge_date);

    const presList = collectOptions(
      [
        [isYes(p.typical_angina) || isYes(p.typicalAngina), 'Typical angina'],
        [isYes(p.atypical_chest_pain) || isYes(p.atypicalChestPain), 'Atypical chest pain'],
        [isYes(p.breathlessness), 'Breathlessness'],
        [isYes(p.syncope_presyncope) || isYes(p.syncopePresyncope), 'Syncope/ Pre-syncope']
      ],
      p.presentation,
      p.presentations
    );
    const presentationStr = presList.length > 0 ? presList.join(', ') : 'N/A';

    const timiScoreVal = p.timiScore != null ? p.timiScore : (p.timi_total_score != null ? p.timi_total_score : null);

    const timiRisksList = collectOptions(
      [
        [p.age_gt_75, 'Age > 75 years (+3)'],
        [p.age_65_to_74, 'Age 65 to 74 years (+2)'],
        [p.history_dm_htn_angina, 'H/o DM/ HTN/ Angina (+1)'],
        [p.sbp_lt_100, 'SBP < 100 mmHg (+3)'],
        [p.heart_rate_gt_100, 'Heart Rate > 100/ min (+2)'],
        [isYes(p.killip_class_ii_to_iv) || ['II', 'III', 'IV', 'Class II', 'Class III', 'Class IV'].includes(p.killipClass), 'Killip Class (+2)'],
        [p.anterior_mi_or_lbbb, 'Ant MI/ LBBB (+1)'],
        [p.weight_lt_67kg, 'Weight < 67 kg (+1)'],
        [p.reperfusion_gt_4hrs, 'Time to reperfusion > 4 hrs (+1)'],
        [p.chd_risk_factors_ge_3, 'Presence of at least 3 CHD risk factors (+1)'],
        [p.prior_coronary_stenosis_gt_50, 'Prior coronary stenosis of >50% (+1)'],
        [p.st_deviation_at_admission, 'Presence of ST deviation at admission (+1)'],
        [p.anginal_episodes_ge_2_last_24hrs, 'At least 2 anginal episodes < 24 hrs (+1)'],
        [p.elevated_serum_cardiac_markers, 'Elevated serum cardiac markers (+1)']
      ],
      p.timiRisk,
      p.timiRisks,
      p.timiRiskList,
      p.timi_risk_factors,
      p.timiRiskFactors
    );
    const timiRiskStr = timiRisksList.length > 0 ? timiRisksList.join(', ') : 'None';

    const stratList = collectOptions(
      [
        [p.pami, 'PAMI'],
        [p.thrombolysis, 'Thrombolysis'],
        [p.conservative, 'Conservative'],
        [isYes(p.earlyInvasive) || isYes(p.early_invasive), 'Early Invasive'],
        [isYes(p.selectiveInvasive) || isYes(p.selective_invasive), 'Selective Invasive']
      ],
      p.treatmentStrategy,
      p.strategy,
      p.strategies
    );
    if (stratList.length === 0) {
      stratList.push('Unspecified');
    }
    const strategyStr = stratList.join(', ');

    const doorToBalloonTime = p.doorToBalloonTime != null ? Number(p.doorToBalloonTime) : (p.door_to_balloon_time != null ? Number(p.door_to_balloon_time) : 'N/A');
    const doorToNeedleTime = p.doorToNeedleTime != null ? Number(p.doorToNeedleTime) : (p.door_to_needle_time != null ? Number(p.door_to_needle_time) : 'N/A');

    const comorbList = collectOptions(
      [
        [p.hypertension, 'Hypertension'],
        [p.diabetes, 'Diabetes'],
        [p.smoking, 'Smoking'],
        [isYes(p.renalFailure) || isYes(p.renal_failure), 'Renal Failure'],
        [p.copd, 'COPD'],
        [p.cva, 'CVA'],
        [isYes(p.priorAcs) || isYes(p.prior_acs), 'Prior ACS'],
        [isYes(p.priorPtca) || isYes(p.prior_ptca), 'Prior PTCA'],
        [isYes(p.priorCabg) || isYes(p.prior_cabg), 'Prior CABG']
      ],
      p.other_background,
      p.other_comorbidities,
      p.comorbidities,
      p.comorbidity
    );
    const comorbiditiesStr = comorbList.length > 0 ? comorbList.join(', ') : 'None';

    const medList = collectOptions(
      [
        [isYes(p.discharge_aspirin) || isYes(p.aspirin), 'Aspirin'],
        [isYes(p.discharge_statin) || isYes(p.statin), 'Statin'],
        [isYes(p.discharge_beta_blocker) || isYes(p.beta_blocker), 'Beta-blocker'],
        [isYes(p.discharge_clopidogrel) || isYes(p.clopidogrel), 'Clopidogrel'],
        [isYes(p.discharge_ticagrelor) || isYes(p.ticagrelor), 'Ticagrelor'],
        [isYes(p.discharge_prasugrel) || isYes(p.prasugrel), 'Prasugrel'],
        [isYes(p.discharge_nitrate) || isYes(p.nitrate), 'Nitrates'],
        [isYes(p.discharge_nicorandil) || isYes(p.nicorandil), 'Nicorandil'],
        [isYes(p.discharge_calcium_channel_blocker) || isYes(p.calcium_channel_blocker), 'CCB'],
        [isYes(p.discharge_ranolazine) || isYes(p.ranolazine), 'Ranolazine'],
        [isYes(p.discharge_trimetazidine) || isYes(p.trimetazidine), 'Trimetazidine'],
        [isYes(p.discharge_ivabradine) || isYes(p.ivabradine), 'Ivabradine']
      ],
      p.discharge_other_medication,
      p.other_medications,
      p.medications,
      p.medication
    );
    const medicationsStr = medList.length > 0 ? medList.join(', ') : 'None';

    const lyticList = collectOptions(
      [
        [isYes(p.drug_tenecteplase) || isYes(p.tenecteplase), 'Tenecteplase'],
        [isYes(p.drug_stk) || isYes(p.stk) || isYes(p.streptokinase), 'STK'],
        [isYes(p.drug_reteplase) || isYes(p.reteplase), 'Reteplase'],
        [isYes(p.drug_uk) || isYes(p.uk) || isYes(p.urokinase), 'UK']
      ],
      p.thrombolysisAgent,
      p.thrombolysis_agent,
      p.thrombolyticAgent,
      p.thrombolytic_agent,
      p.thrombolysisAgents,
      p.thrombolyticAgents,
      p.thrombolytic_agents
    );
    const lyticStr = lyticList.length > 0 ? lyticList.join(', ') : 'N/A';

    const vesselList = collectOptions(
      [
        [isYes(p.vessel_lad) || isYes(p.lad), 'LAD'],
        [isYes(p.vessel_rca) || isYes(p.rca), 'RCA'],
        [isYes(p.vessel_lcx) || isYes(p.lcx), 'LCX'],
        [isYes(p.vessel_diagonal) || isYes(p.diagonal), 'Diagonal'],
        [isYes(p.vessel_lmca) || isYes(p.lmca), 'LMCA'],
        [isYes(p.vessel_om) || isYes(p.om), 'OM'],
        [isYes(p.vessel_pda) || isYes(p.pda), 'PDA'],
        [isYes(p.vessel_ramus) || isYes(p.ramus), 'Ramus']
      ],
      p.culpritVessel,
      p.culprit_vessel,
      p.culpritVessels,
      p.culprit_vessels
    );
    const vesselStr = vesselList.length > 0 ? vesselList.join(', ') : 'N/A';

    let timiFlow = 'N/A';
    if (p.postProcTimiFlow !== null && p.postProcTimiFlow !== undefined) {
      timiFlow = String(p.postProcTimiFlow).startsWith('Grade') ? String(p.postProcTimiFlow) : `Grade ${p.postProcTimiFlow}`;
    } else if (p.timi_flow !== null && p.timi_flow !== undefined) {
      timiFlow = `Grade ${p.timi_flow}`;
    } else if (p.proceduralSuccess || isYes(p.procedural_success)) {
      timiFlow = 'Grade 3';
    }

    const mortality = (isYes(p.death) || isYes(p.isDeath)) ? 'Yes' : 'No';
    const targetVesselReMi = (isYes(p.reMi) || isYes(p.isReMi) || isYes(p.remi_for_stemi) || isYes(p.remi_for_nstemi) || isYes(p.targetVesselReMi)) ? 'Yes' : 'No';
    const nonFatalStroke = (isYes(p.stroke) || isYes(p.isStroke) || isYes(p.cva_thrombotic) || isYes(p.cva_hemorrhagic)) ? 'Yes' : 'No';
    const majorBleeding = (isYes(p.majorBleeding) || isYes(p.isMajorBleed) || isYes(p.major_bleeding)) ? 'Yes' : 'No';
    const insuranceMode = p.insuranceMode || p.insurance_mode || p.paymentMode || p.payment_mode || 'N/A';
    const billedCostNum = getAcsBilledCost(p);

    const row = patientSheet.addRow({
      siNo: index + 1,
      mrNo,
      ipNo,
      acsNo,
      patientId,
      patientName,
      primaryConsultant,
      registryType: typeStr,
      gender,
      age,
      phone,
      admissionDate,
      dischargeDate,
      presentation: presentationStr,
      timiScore: timiScoreVal != null ? Number(timiScoreVal) : 'N/A',
      timiRisk: timiRiskStr,
      strategy: strategyStr,
      doorToBalloonTime,
      doorToNeedleTime,
      comorbidities: comorbiditiesStr,
      medications: medicationsStr,
      thrombolysisAgent: lyticStr,
      culpritVessel: vesselStr,
      postProcTimiFlow: timiFlow,
      mortality,
      reMi: targetVesselReMi,
      stroke: nonFatalStroke,
      majorBleeding,
      insuranceMode,
      billedCost: billedCostNum > 0 ? billedCostNum : 0
    });

    row.height = 20;
    const isEven = (index % 2 === 0);
    row.eachCell((cell, colNum) => {
      cell.font = { name: 'Segoe UI', size: 9 };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      };
      if (isEven) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' }
        };
      }
      const leftCols = [6, 7, 14, 16, 17, 20, 21, 22, 23, 29];
      if (colNum === 30) {
        cell.numFmt = '₹#,##0';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (leftCols.includes(colNum)) {
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
    });
  });

  patientSheet.autoFilter = {
    from: 'A1',
    to: 'AD1'
  };
}

/**
 * Main Export Function: Builds the complete filtered 5-tab workbook and triggers download in browser
 */
export async function exportExecutiveDashboardExcel({
  hfCohort = [],
  stemiCohort = [],
  nstemiCohort = [],
  backendMetrics = null,
  filters = {},
  metrics = {},
  activeTab = 'overview',
  includeFinancial = true,
  skipDownload = false
}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CARE Hospitals Clinical Intelligence System';
  workbook.lastModifiedBy = 'Executive Management Dashboard';
  workbook.created = new Date();
  workbook.modified = new Date();

  const getUniqueCount = (cohort) => {
    if (!cohort || cohort.length === 0) return 0;
    const set = new Set();
    cohort.forEach(p => {
      const id = p.reg_patient_id || p.regPatientId || p.patient_id || p.uhid || p.mr_no || p.patientId || p.id || p.hf_id || p.stemi_id || p.nstemi_id;
      if (id) set.add(id);
    });
    return set.size > 0 ? set.size : cohort.length;
  };

  const totalRecords = hfCohort.length + stemiCohort.length + nstemiCohort.length;
  const cohortsSummary = {
    totalRecords,
    hfCount: hfCohort.length,
    stemiCount: stemiCohort.length,
    nstemiCount: nstemiCohort.length,
    hfUniqueCount: metrics.hfUniqueCount ?? getUniqueCount(hfCohort),
    stemiUniqueCount: metrics.stemiUniqueCount ?? getUniqueCount(stemiCohort),
    nstemiUniqueCount: metrics.nstemiUniqueCount ?? getUniqueCount(nstemiCohort)
  };

  const filterSummary = buildFilterSummary(filters);

  // Set default open tab matching the user's active tab ('overview' -> Tab 1, 'financial' -> Tab 2)
  workbook.views = [{
    x: 0,
    y: 0,
    width: 10000,
    height: 20000,
    firstSheet: 0,
    activeTab: (activeTab === 'financial' && includeFinancial) ? 1 : 0,
    visibility: 'visible'
  }];

  // TAB 1: "Executive Overview & KPIs"
  const wsExec = workbook.addWorksheet('Executive Overview & KPIs', {
    views: [{ showGridLines: true }]
  });
  buildExecutiveSummarySheet(wsExec, metrics, cohortsSummary, filterSummary, {
    hfCohort,
    stemiCohort,
    nstemiCohort
  });

  // TAB 2: "Financial Analysis & Billing" (Only if user has Financial Dashboard access)
  if (includeFinancial) {
    const wsFin = workbook.addWorksheet('Financial Analysis & Billing', {
      views: [{ showGridLines: true }]
    });
    buildFinancialAnalysisSheet(wsFin, metrics, cohortsSummary, filterSummary);
  }

  // TAB 3: "Heart Failure Registry" (Filtered strictly; skip API fetch when 0 filtered HF records)
  let sheet1Data = null;
  if (hfCohort.length > 0) {
    try {
      const hfIds = hfCohort
        .map(p => p.hfId || p.hf_id || p.id || p.hfRegistryId)
        .filter(Boolean);
      if (hfIds.length > 0) {
        sheet1Data = await fetchHfSheet1Export(hfIds);
      }
    } catch (err) {
      console.warn('Unable to fetch pre-mapped HF Sheet1 export from API, using patient fallback:', err);
    }
  }

  const wsHf = workbook.addWorksheet('Heart Failure Registry');
  buildSheet1(workbook, hfCohort, sheet1Data, wsHf);
  syncSheet1Calculations(wsHf, hfCohort, []);

  // Sanitize any remaining formulas referencing 'CI Flags' so no #REF! errors appear
  wsHf.eachRow((row, rowNumber) => {
    if (rowNumber > 1) {
      for (let c = 84; c <= 89; c++) {
        const cell = row.getCell(c);
        if (cell.value && typeof cell.value === 'object' && cell.value.formula && String(cell.value.formula).includes('CI Flags')) {
          cell.value = cell.value.result !== undefined ? cell.value.result : 0;
        }
      }
    }
  });

  // TAB 4: "STEMI Patient Cohort"
  const wsStemi = workbook.addWorksheet('STEMI Patient Cohort');
  populateAcsPatientSheet(wsStemi, stemiCohort, 'STEMI');

  // TAB 5: "NSTEMI Patient Cohort"
  const wsNstemi = workbook.addWorksheet('NSTEMI Patient Cohort');
  populateAcsPatientSheet(wsNstemi, nstemiCohort, 'NSTEMI');

  // TAB 6: "Follow-Up & Retention"
  const wsFollowup = workbook.addWorksheet('Follow-Up & Retention', {
    views: [{ showGridLines: true }]
  });
  buildFollowupRetentionSheet(wsFollowup, metrics, cohortsSummary, filterSummary);

  const buffer = await workbook.xlsx.writeBuffer();
  const now = new Date();
  const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const fileName = activeTab === 'financial'
    ? `CARE_Financial_Dashboard_Audit_${dateStr}.xlsx`
    : `CARE_Executive_Overview_Audit_${dateStr}.xlsx`;

  if (!skipDownload && typeof window !== 'undefined' && typeof document !== 'undefined') {
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  }

  return { workbook, buffer, fileName, filterSummary, cohortsSummary };
}
