function toNumericOrEmpty(val) {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (s === '') return '';
  const num = Number(s);
  return !isNaN(num) ? num : s;
}
/**
 * Clinical Intelligence & GDMT Multi-Sheet Excel Workbook Generator
 * Replicates the exact 6-sheet structure of HF_GDMT_160926_updated_as_per_calculations.xlsx:
 * 1. Sheet1 (96-column Master Cohort Clinical Dataset)
 * 2. Notes (Methodology & Clinical Observations)
 * 3. GDMT Summary (Pillar Coverage, Drug Counts, Deviations, Adherence Distribution)
 * 4. Contraindications (Guideline Criteria, Source Columns, Rules & Thresholds)
 * 5. CI Flags (Patient-by-Patient Evaluated Contraindication Matrix)
 * 6. Key Points (Executive Audit, Demographics, Phenotypes, Outcomes & Adherence)
 */

import ExcelJS from 'exceljs';
import { fetchHfSheet1Export } from '../api/gdmtApi';

// Header styles
const HEADER_FILL_TEAL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0D9488' } // Teal 600
};

const HEADER_FILL_NAVY = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E293B' } // Slate 800
};

const HEADER_FONT = {
  name: 'Calibri',
  size: 11,
  bold: true,
  color: { argb: 'FFFFFFFF' }
};

const SECTION_FONT = {
  name: 'Calibri',
  size: 11,
  bold: true,
  color: { argb: 'FF0F172A' }
};

const BORDER_THIN = {
  top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
};

const HEADER_FILL_REF_BLUE = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFD9E1F2' }
};

const REF_FONT_BOLD = {
  name: 'Calibri',
  size: 11,
  bold: true,
  color: { argb: 'FF000000' }
};

const REF_FONT_REGULAR = {
  name: 'Calibri',
  size: 11,
  color: { argb: 'FF000000' }
};

/**
 * Auto-adjust column widths based on content
 */
function autoFitColumns(worksheet, minWidth = 10, maxWidth = 45) {
  worksheet.columns.forEach(column => {
    let maxLen = 0;
    column.eachCell({ includeEmpty: true }, (cell, rowNumber) => {
      // Don't size based on title rows spanning wide strings
      if (rowNumber === 1 && String(cell.value || '').length > 50) return;
      const len = cell.value ? String(cell.value).length : 0;
      if (len > maxLen) maxLen = len;
    });
    column.width = Math.max(minWidth, Math.min(maxLen + 3, maxWidth));
  });
}

/**
 * Build Sheet1: Scoped exactly up to "Current device therapy" following mapping.xlsx rules
 */
export function buildSheet1(workbook, patients, sheet1Data = null, wsSheet1 = null) {
  const ws = wsSheet1 || workbook.addWorksheet('Sheet1');
  const finalExportRows = [];

  // If backend provided pre-processed sheet1Data adhering to literal column name mapping rules
  if (sheet1Data && Array.isArray(sheet1Data.headers) && Array.isArray(sheet1Data.rows)) {
    const allowedHfIds = new Set(
      (patients || [])
        .map(p => {
          const raw = p.hfId || p.hf_id || p.id || p.hfRegistryId;
          const num = raw != null ? parseInt(String(raw).replace(/\D/g, ''), 10) : null;
          return !isNaN(num) && num > 0 ? num : null;
        })
        .filter(Boolean)
    );
    const allowedUhids = new Set(
      (patients || [])
        .flatMap(p => [p.uhid, p.mr_no, p.patient_id, p.patientId, p.reg_patient_id, p.regPatientId])
        .filter(Boolean)
        .map(u => String(u).trim().toUpperCase())
    );
    const filterActive = Array.isArray(patients);

    // If a patient array is provided (even when filtered to 0 rows), match strictly against it
    const filteredRows = sheet1Data.rows.filter(rowVals => {
      if (!filterActive) return true;
      if (allowedHfIds.size === 0 && allowedUhids.size === 0) return false;

      // Check HF ID (column index 4, e.g. "HF00154" or "154")
      const rawHf = String(rowVals[4] || '').replace(/\D/g, '');
      const parsedHfId = rawHf ? parseInt(rawHf, 10) : null;
      if (parsedHfId && allowedHfIds.has(parsedHfId)) return true;

      // Check UHID / Identifier (column index 1)
      const rowUhid = String(rowVals[1] || '').trim().toUpperCase();
      if (rowUhid && (allowedUhids.has(rowUhid) || [...allowedUhids].some(u => rowUhid.includes(u) || u.includes(rowUhid)))) return true;

      return false;
    });

    // Prepare headers: remove Reasons for Admission2 and rename Reasons for admission3 to admission type
    const headers = [...sheet1Data.headers];
    const admission2Idx = headers.findIndex(h => /reasons for admission\s*2/i.test(h));
    const admission3Idx = headers.findIndex(h => /reasons for admission\s*3/i.test(h));
    if (admission3Idx !== -1) {
      headers[admission3Idx] = 'admission type';
    }
    if (admission2Idx !== -1) {
      headers.splice(admission2Idx, 1);
    }

    const col2Idx = headers.findIndex(h => /^column\s*2$/i.test(h.trim()));
    if (col2Idx !== -1) {
      headers[col2Idx] = 'O₂ Saturation (%)';
    }

    const headerRow = ws.addRow(headers);
    headerRow.eachCell(cell => {
      cell.fill = HEADER_FILL_TEAL;
      cell.font = HEADER_FONT;
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = BORDER_THIN;
    });
    headerRow.height = 28;

    filteredRows.forEach((rawRowVals, idx) => {
      const rowVals = [...rawRowVals];
      if (admission2Idx !== -1) {
        rowVals.splice(admission2Idx, 1);
      }

      // Re-number SL No continuously (column 0)
      rowVals[0] = idx + 1;

      // User requirement: what is in IP No(Prosoft) (index 3) have same in IP No(T3) (index 2)
      rowVals[2] = rowVals[3] || rowVals[2] || '';
      finalExportRows.push(rowVals);

      const dataRow = ws.addRow(rowVals);
      const r = idx + 2;

      // Known Contraindications (cells 84 to 89)
      dataRow.getCell(84).value = { formula: `IF(OR('CI Flags'!H${r}=1,'CI Flags'!I${r}=1,'CI Flags'!K${r}=1,'CI Flags'!L${r}=1,'CI Flags'!P${r}=1),1,0)`, result: rowVals[83] };
      dataRow.getCell(85).value = { formula: `IF(OR('CI Flags'!I${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: rowVals[84] };
      dataRow.getCell(86).value = { formula: `IF(OR('CI Flags'!I${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: rowVals[85] };
      dataRow.getCell(87).value = { formula: `IF(OR('CI Flags'!J${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: rowVals[86] };
      dataRow.getCell(88).value = { formula: `IF(OR('CI Flags'!N${r}=1,'CI Flags'!O${r}=1),1,0)`, result: rowVals[87] };
      dataRow.getCell(89).value = { formula: `IF(OR('CI Flags'!Q${r}=1,'CI Flags'!R${r}=1,'CI Flags'!S${r}=1),1,0)`, result: rowVals[88] };

      // Guideline Deviations (cells 90 to 95)
      dataRow.getCell(90).value = { formula: `IF(BY${r}=CF${r},1,0)`, result: rowVals[89] };
      dataRow.getCell(91).value = { formula: `IF(BZ${r}=CG${r},1,0)`, result: rowVals[90] };
      dataRow.getCell(92).value = { formula: `IF(CA${r}=CH${r},1,0)`, result: rowVals[91] };
      dataRow.getCell(93).value = { formula: `IF(CB${r}=CI${r},1,0)`, result: rowVals[92] };
      dataRow.getCell(94).value = { formula: `IF(CC${r}=CJ${r},1,0)`, result: rowVals[93] };
      dataRow.getCell(95).value = { formula: `IF(CD${r}=CK${r},1,0)`, result: rowVals[94] };

      // Total Deviations, Variables & Adherence (cells 96 to 98)
      dataRow.getCell(96).value = { formula: `SUM(CL${r}:CQ${r})`, result: rowVals[95] };
      dataRow.getCell(97).value = 6;
      dataRow.getCell(98).value = { formula: `(CS${r}-CR${r})/CS${r}`, result: rowVals[97] };

      dataRow.eachCell((cell, colNum) => {
        cell.border = BORDER_THIN;
        cell.font = { name: 'Calibri', size: 10 };
        if (colNum === headers.length) {
          cell.numFmt = '0.0%';
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
        }
      });

      if (idx % 2 === 1) {
        dataRow.eachCell(cell => {
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFF8FAFC' }
          };
        });
      }
    });

    autoFitColumns(ws, 10, 45);
    return finalExportRows;
  }

  // Fallback: Default headers up to Current device therapy + GDMT columns 73-97
  const headers = [
    'SL No',
    'UHID(T3)',
    'IP No(T3)',
    'IP No(Prosoft)',
    'HF ID',
    'PINCODE',
    'Patient name',
    'Age',
    'Gender',
    'Contact no 1',
    'Contact no 2',
    'Payment',
    'Caregiver Name&Relationship to patient',
    'Consultant\'s Name',
    'Treating Cardiologist',
    'Date of visit/hospitalization',
    'Discharge Date',
    'Present diagnosis',
    'Reasons for Admission1',
    'admission type',
    'Reasons other than HF',
    'reasons for admissions',
    'Previous Diagnosis',
    'Medical History',
    'Recent hospitalization date',
    'Reason for hospitalization',
    'VT/VF risk assessment',
    'Weight',
    'Height',
    'Heart rate',
    'Heart rate variability',
    'Respiratory rate',
    'O₂ Saturation (%)',
    'Blood pressure sitting',
    'Blood pressure standing',
    'Mental status',
    'Symptoms1',
    'Symptoms2',
    'Symptoms3',
    'Clinical signs of volume overload1',
    'Clinical signs of volume overload2',
    'Type of Heart failure',
    'Comorbidities1',
    'Comorbidities2',
    'Comorbidities3',
    'Comorbidities4',
    'Risk factors1',
    'Stage of HF',
    'Functional Status',
    'AF status',
    'Major adverse cardiac events (Y/N)',
    'Major adverse cardiac events ( unstructured )',
    'Major procedures(if any specify)',
    'Death',
    'Death Date',
    'Location of Death',
    'ECG Q waves',
    'Q waves Leads',
    'Any blockages',
    'QT',
    'QTC',
    'ECHO(RWMI)',
    'EF%',
    'Holter/Event Recorder',
    'Lab tests Potassium',
    'Creatinine',
    'Hb',
    'BNP',
    'Sodium',
    'Uric acid',
    'Total Cholesterol',
    'NT-proBNP',
    'Current device therapy',
    'Drugs',
    'Generic Names',
    'Drug Category',
    'Beta blocker',
    'ACE inhibitor',
    'ARB',
    'ARNI',
    'MRA',
    'SGLT2 inhibitor',
    'Number of GDMT Drugs Taken',
    'Known Contraindication for Beta blocker',
    'Known Contraindication for ACE inhibitor',
    'Known Contraindication for ARB',
    'Known Contraindication for ARNI',
    'Known Contraindication for MRA',
    'Known Contraindication for SGLT2 inhibitor',
    'Deviation for Beta blocker2',
    'Deviation for ACE inhibitor3',
    'Deviation for ARB4',
    'Deviation for ARNI5',
    'Deviation for MRA6',
    'Deviation for SGLT2 inhibitor7',
    'Total Deviations present',
    'Total Variables',
    '% of GDMT adhered to'
  ];

  const headerRow = ws.addRow(headers);
  headerRow.eachCell(cell => {
    cell.fill = HEADER_FILL_TEAL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = BORDER_THIN;
  });
  const uhidPatients = patients || [];

  uhidPatients.forEach((p, idx) => {
    const ipVal = p.visitId || p.ipNo || '';
    const rowValues = [
      idx + 1,
      p.uhid || (p.regPatientId ? `PAT-${p.regPatientId}` : ''),
      ipVal,
      ipVal,
      p.hfRegistryNo || ((p.hfId || p.hf_id) ? `HF${String(p.hfId || p.hf_id).padStart(5, '0')}` : ''),
      p.pincode || '',
      p.name || '',
      p.age ?? '',
      p.gender || '',
      p.phoneNo || '',
      p.secondaryContactPhone || p.secondary_contact_phone || p.caregiverPhone || '',
      p.insuranceMode || '',
      p.caregiverName || '',
      p.consultantName || p.primaryConsultant || p.primary_consultant || p.treatingCardiologist || '',
      p.treatingCardiologist || '',
      p.admissionDate || p.visitDate || '',
      p.dischargeDate || '',
      p.presentDiagnosis || '',
      p.admissionReason || '',
      '',
      '',
      p.admissionReason || '',
      p.previousDiagnosis || '',
      '',
      '',
      '',
      '',
      '',
      '',
      p.heartRate || '',
      '',
      p.respiratoryRate || '',
      p.oxygenSaturation || '',
      p.bloodPressureSitting || '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      p.hfType || '',
      p.comorbidities?.[0] || (p.diabetes ? 'Diabetes mellitus' : ''),
      p.comorbidities?.[1] || (p.hypertension ? 'Hypertension' : ''),
      p.comorbidities?.[2] || (p.renalFailure ? 'Renal failure / CKD' : ''),
      p.comorbidities?.[3] || '',
      '',
      '',
      p.functionalStatus || '',
      '',
      p.death ? 'Yes' : 'No',
      '',
      '',
      p.death ? 'Yes' : 'No',
      p.deathDate || '',
      p.deathLocation || '',
      '',
      '',
      '',
      '',
      '',
      '',
      p.efPercent != null ? p.efPercent : '',
      '',
      toNumericOrEmpty(p.potassium),
      toNumericOrEmpty(p.creatinine),
      p.hemoglobin || '',
      '',
      '',
      '',
      '',
      '',
      p.currentDeviceTherapy || '',
      p.prescribedDrugsSummary || '',
      p.prescribedDrugsSummary || '',
      p.prescribedDrugsSummary || '',
      p.betaBlocker ? 1 : (p.pillarEvaluations?.betaBlocker?.prescribed ? 1 : 0),
      p.aceInhibitor ? 1 : 0,
      p.arb ? 1 : 0,
      p.arni ? 1 : 0,
      p.mra ? 1 : (p.pillarEvaluations?.mra?.prescribed ? 1 : 0),
      p.sglt2Inhibitor ? 1 : (p.pillarEvaluations?.sglt2Inhibitor?.prescribed ? 1 : 0),
      p.prescribedDrugsCount != null ? p.prescribedDrugsCount : 0,
      p.contraBetaBlocker ? 1 : (p.pillarEvaluations?.betaBlocker?.contraindication ? 1 : 0),
      p.contraAceInhibitor ? 1 : 0,
      p.contraArb ? 1 : 0,
      p.contraArni ? 1 : 0,
      p.contraMra ? 1 : (p.pillarEvaluations?.mra?.contraindication ? 1 : 0),
      p.contraSglt2Inhibitor ? 1 : (p.pillarEvaluations?.sglt2Inhibitor?.contraindication ? 1 : 0),
      p.pillarEvaluations?.betaBlocker?.isDeviation ? 1 : 0,
      0,
      0,
      0,
      p.pillarEvaluations?.mra?.isDeviation ? 1 : 0,
      p.pillarEvaluations?.sglt2Inhibitor?.isDeviation ? 1 : 0,
      p.deviationsCount != null ? p.deviationsCount : 0,
      4,
      p.adherencePercent != null ? p.adherencePercent / 100 : 0
    ];

    finalExportRows.push(rowValues);
    const dataRow = ws.addRow(rowValues);
    const r = idx + 2;

    dataRow.getCell(84).value = { formula: `IF(OR('CI Flags'!H${r}=1,'CI Flags'!I${r}=1,'CI Flags'!K${r}=1,'CI Flags'!L${r}=1,'CI Flags'!P${r}=1),1,0)`, result: rowValues[83] };
    dataRow.getCell(85).value = { formula: `IF(OR('CI Flags'!I${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: rowValues[84] };
    dataRow.getCell(86).value = { formula: `IF(OR('CI Flags'!I${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: rowValues[85] };
    dataRow.getCell(87).value = { formula: `IF(OR('CI Flags'!J${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: rowValues[86] };
    dataRow.getCell(88).value = { formula: `IF(OR('CI Flags'!N${r}=1,'CI Flags'!O${r}=1),1,0)`, result: rowValues[87] };
    dataRow.getCell(89).value = { formula: `IF(OR('CI Flags'!Q${r}=1,'CI Flags'!R${r}=1,'CI Flags'!S${r}=1),1,0)`, result: rowValues[88] };

    dataRow.getCell(90).value = { formula: `IF(BY${r}=CF${r},1,0)`, result: rowValues[89] };
    dataRow.getCell(91).value = { formula: `IF(BZ${r}=CG${r},1,0)`, result: rowValues[90] };
    dataRow.getCell(92).value = { formula: `IF(CA${r}=CH${r},1,0)`, result: rowValues[91] };
    dataRow.getCell(93).value = { formula: `IF(CB${r}=CI${r},1,0)`, result: rowValues[92] };
    dataRow.getCell(94).value = { formula: `IF(CC${r}=CJ${r},1,0)`, result: rowValues[93] };
    dataRow.getCell(95).value = { formula: `IF(CD${r}=CK${r},1,0)`, result: rowValues[94] };

    dataRow.getCell(83).value = { formula: `BY${r}+IF(OR(BZ${r}=1,CA${r}=1,CB${r}=1),1,0)+CC${r}+CD${r}`, result: rowValues[82] };
    dataRow.getCell(96).value = {
      formula: `CL${r}+CP${r}+CQ${r}+IF(OR(BZ${r}=1,CA${r}=1,CB${r}=1)=OR(AND(BZ${r}=1,CG${r}=1),AND(CA${r}=1,CH${r}=1),AND(CB${r}=1,CI${r}=1),AND(BZ${r}=0,CA${r}=0,CB${r}=0,CG${r}=1,CH${r}=1,CI${r}=1)),1,0)`,
      result: rowValues[95]
    };
    dataRow.getCell(97).value = 4;
    dataRow.getCell(98).value = { formula: `IF(CS${r}>0,(CS${r}-CR${r})/CS${r},0)`, result: rowValues[97] };

    dataRow.eachCell((cell, colNum) => {
      cell.border = BORDER_THIN;
      cell.font = { name: 'Calibri', size: 10 };
      if (colNum === 98) {
        cell.numFmt = '0.0%';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      }
    });

    if (idx % 2 === 1) {
      dataRow.eachCell(cell => {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' }
        };
      });
    }
  });

  autoFitColumns(ws, 10, 40);
  return finalExportRows;
}

/**
 * Build GDMT Summary Sheet matching HF_GDMT_160926_updated_as_per_calculations.xlsx format
 */
function buildGdmtSummarySheet(workbook, analytics, patients, wsSummary = null) {
  const ws = wsSummary || workbook.addWorksheet('GDMT Summary');
  const totalCount = patients.length || 1;

  const categories = [
    { name: 'Beta blocker', key: 'betaBlocker' },
    { name: 'RAASi (ACEi / ARB / ARNI)', key: 'raasi' },
    { name: 'MRA', key: 'mra' },
    { name: 'SGLT2 inhibitor', key: 'sglt2Inhibitor' }
  ];

  // Table 1 (Rows 1-5): 4-Pillar GDMT Category
  const r1 = ws.getRow(1);
  r1.values = [
    'GDMT Pillar',
    'Number of Patients Received',
    'Total Patients',
    'Proportional Decimal Value',
    'Percentage Value'
  ];
  r1.eachCell(cell => {
    cell.font = REF_FONT_BOLD;
    cell.alignment = { vertical: 'middle', wrapText: true };
    cell.border = BORDER_THIN;
  });

  categories.forEach((cat, idx) => {
    const rowNum = idx + 2;
    const count = patients.filter(p => p.pillarEvaluations?.[cat.key]?.prescribed).length;
    const ratio = totalCount > 0 ? count / totalCount : 0;
    const pct = ratio * 100;
    const row = ws.getRow(rowNum);
    row.values = [cat.name, count, totalCount, ratio, pct];
    row.getCell(4).numFmt = '0.0000000000000000';
    row.getCell(5).numFmt = '0.00';
    row.eachCell(cell => {
      cell.font = REF_FONT_REGULAR;
      cell.border = BORDER_THIN;
    });
  });

  // Table 2 (Rows 10-15): Number of GDMT Pillars Taken (0 to 4)
  const r10 = ws.getRow(10);
  r10.values = ['Number of GDMT Pillars Taken', 'Number of Patients'];
  r10.eachCell(cell => {
    cell.font = REF_FONT_BOLD;
    cell.border = BORDER_THIN;
  });

  for (let drugs = 0; drugs <= 4; drugs++) {
    const rowNum = 11 + drugs;
    const count = patients.filter(p => (p.prescribedDrugsCount || 0) === drugs).length;
    const row = ws.getRow(rowNum);
    row.values = [drugs, count];
    row.eachCell(cell => {
      cell.font = REF_FONT_REGULAR;
      cell.border = BORDER_THIN;
    });
  }

  // Table 3 (Rows 21-26): Drugs given irrespective of present or absence of contra indication
  const r21 = ws.getRow(21);
  r21.getCell(1).value = 'Drugs given irrsepective of present or absence of contra indication';
  r21.getCell(1).font = REF_FONT_BOLD;

  const r22 = ws.getRow(22);
  r22.getCell(4).value = 'Beta blocker'; r22.getCell(5).value = 1;
  r22.getCell(7).value = 'RAASi (ACEi/ARB/ARNI)'; r22.getCell(8).value = 1;
  r22.getCell(10).value = 'MRA'; r22.getCell(11).value = 1;
  r22.getCell(13).value = 'SGLT2 inhibitor'; r22.getCell(14).value = 1;
  [4, 7, 10, 13].forEach(col => {
    r22.getCell(col).font = REF_FONT_BOLD;
    r22.getCell(col + 1).font = REF_FONT_REGULAR;
  });

  const r24 = ws.getRow(24);
  r24.getCell(1).value = 'Count of UHID(T3)';
  [4, 7, 10, 13].forEach(col => {
    r24.getCell(col).value = 'Count of UHID(T3)';
  });

  const r25 = ws.getRow(25);
  r25.getCell(1).value = totalCount;
  r25.getCell(4).value = patients.filter(p => p.pillarEvaluations?.betaBlocker?.prescribed).length;
  r25.getCell(7).value = patients.filter(p => p.pillarEvaluations?.raasi?.prescribed).length;
  r25.getCell(10).value = patients.filter(p => p.pillarEvaluations?.mra?.prescribed).length;
  r25.getCell(13).value = patients.filter(p => p.pillarEvaluations?.sglt2Inhibitor?.prescribed).length;

  const r26 = ws.getRow(26);
  r26.getCell(1).value = 'Percentage';
  r26.getCell(1).font = REF_FONT_BOLD;
  [
    { col: 4, letter: 'D' },
    { col: 7, letter: 'G' },
    { col: 10, letter: 'J' },
    { col: 13, letter: 'M' }
  ].forEach(item => {
    const cell = r26.getCell(item.col);
    const countVal = r25.getCell(item.col).value || 0;
    cell.value = {
      formula: `IF($A$25>0,${item.letter}25/$A$25,0)`,
      result: totalCount > 0 ? countVal / totalCount : 0
    };
    cell.numFmt = '0.0%';
  });

  // Table 4 (Rows 30-35): Deviations
  const r30 = ws.getRow(30);
  r30.getCell(1).value = 'Deviations - conditions where Contraindication absent - drug absent OR Contraindication present - drug present';
  r30.getCell(1).font = REF_FONT_BOLD;

  const r31 = ws.getRow(31);
  r31.getCell(4).value = 'Deviation for Beta blocker'; r31.getCell(5).value = 1;
  r31.getCell(7).value = 'Deviation for RAASi'; r31.getCell(8).value = 1;
  r31.getCell(10).value = 'Deviation for MRA'; r31.getCell(11).value = 1;
  r31.getCell(13).value = 'Deviation for SGLT2 inhibitor'; r31.getCell(14).value = 1;
  [4, 7, 10, 13].forEach(col => {
    r31.getCell(col).font = REF_FONT_BOLD;
    r31.getCell(col + 1).font = REF_FONT_REGULAR;
  });

  const r33 = ws.getRow(33);
  r33.getCell(1).value = 'Count of UHID(T3)';
  [4, 7, 10, 13].forEach(col => {
    r33.getCell(col).value = 'Count of UHID(T3)';
  });

  const r34 = ws.getRow(34);
  r34.getCell(1).value = totalCount;
  r34.getCell(4).value = patients.filter(p => p.pillarEvaluations?.betaBlocker?.isDeviation).length;
  r34.getCell(7).value = patients.filter(p => p.pillarEvaluations?.raasi?.isDeviation).length;
  r34.getCell(10).value = patients.filter(p => p.pillarEvaluations?.mra?.isDeviation).length;
  r34.getCell(13).value = patients.filter(p => p.pillarEvaluations?.sglt2Inhibitor?.isDeviation).length;

  const r35 = ws.getRow(35);
  r35.getCell(1).value = 'Percentage';
  r35.getCell(1).font = REF_FONT_BOLD;
  [
    { col: 4, letter: 'D' },
    { col: 7, letter: 'G' },
    { col: 10, letter: 'J' },
    { col: 13, letter: 'M' }
  ].forEach(item => {
    const cell = r35.getCell(item.col);
    const devVal = r34.getCell(item.col).value || 0;
    cell.value = {
      formula: `IF($A$34>0,${item.letter}34/$A$34,0)`,
      result: totalCount > 0 ? devVal / totalCount : 0
    };
    cell.numFmt = '0.0%';
  });

  // Table 5 (Rows 37-44): % adherence to GDMT distribution (4 pillars)
  const r37 = ws.getRow(37);
  r37.getCell(1).value = '% adherence to GDMT distribution';
  r37.getCell(1).font = REF_FONT_BOLD;

  const r38 = ws.getRow(38);
  r38.getCell(1).value = '% of GDMT adhered to';
  r38.getCell(2).value = 'Number of deviations';
  r38.getCell(3).value = 'UHID count';
  [1, 2, 3].forEach(c => {
    const cell = r38.getCell(c);
    cell.fill = HEADER_FILL_REF_BLUE;
    cell.font = REF_FONT_BOLD;
    cell.border = BORDER_THIN;
  });

  const adhRows = [
    { dev: 4, formula: '1-4/4', pct: 0 },
    { dev: 3, formula: '1-3/4', pct: 0.25 },
    { dev: 2, formula: '1-2/4', pct: 0.5 },
    { dev: 1, formula: '1-1/4', pct: 0.75 },
    { dev: 0, formula: '1-0/4', pct: 1 }
  ];

  adhRows.forEach((item, idx) => {
    const rowNum = 39 + idx;
    const count = patients.filter(p => (p.deviationsCount || 0) === item.dev).length;
    const row = ws.getRow(rowNum);
    row.getCell(1).value = { formula: item.formula, result: item.pct };
    row.getCell(1).numFmt = '0.0%';
    row.getCell(2).value = item.dev;
    row.getCell(3).value = count;
    [1, 2, 3].forEach(c => {
      row.getCell(c).font = REF_FONT_REGULAR;
      row.getCell(c).border = BORDER_THIN;
    });
  });

  const r44 = ws.getRow(44);
  r44.getCell(1).value = 'Total';
  r44.getCell(1).font = REF_FONT_BOLD;
  r44.getCell(1).border = BORDER_THIN;
  r44.getCell(2).border = BORDER_THIN;
  r44.getCell(3).value = { formula: 'SUM(C39:C43)', result: totalCount };
  r44.getCell(3).font = REF_FONT_BOLD;
  r44.getCell(3).border = BORDER_THIN;

  // Table 6 (Rows 60-64): Number of GDMT Pillars Taken (0 to 4 pillars, pivot format)
  const r60 = ws.getRow(60);
  r60.getCell(4).value = 'Number of GDMT Pillars Taken'; r60.getCell(5).value = 0;
  r60.getCell(7).value = 'Number of GDMT Pillars Taken'; r60.getCell(8).value = 1;
  r60.getCell(10).value = 'Number of GDMT Pillars Taken'; r60.getCell(11).value = 2;
  r60.getCell(13).value = 'Number of GDMT Pillars Taken'; r60.getCell(14).value = 3;
  r60.getCell(16).value = 'Number of GDMT Pillars Taken'; r60.getCell(17).value = 4;
  [4, 7, 10, 13, 16].forEach(col => {
    r60.getCell(col).font = REF_FONT_BOLD;
    r60.getCell(col + 1).font = REF_FONT_REGULAR;
  });

  const r62 = ws.getRow(62);
  r62.getCell(1).value = 'Count of UHID(T3)';
  [4, 7, 10, 13, 16].forEach(col => {
    r62.getCell(col).value = 'Count of UHID(T3)';
  });

  const r63 = ws.getRow(63);
  r63.getCell(1).value = totalCount;
  r63.getCell(4).value = patients.filter(p => (p.prescribedDrugsCount || 0) === 0).length;
  r63.getCell(7).value = patients.filter(p => (p.prescribedDrugsCount || 0) === 1).length;
  r63.getCell(10).value = patients.filter(p => (p.prescribedDrugsCount || 0) === 2).length;
  r63.getCell(13).value = patients.filter(p => (p.prescribedDrugsCount || 0) === 3).length;
  r63.getCell(16).value = patients.filter(p => (p.prescribedDrugsCount || 0) >= 4).length;

  const r64 = ws.getRow(64);
  r64.getCell(1).value = 'Percentage';
  r64.getCell(1).font = REF_FONT_BOLD;
  [
    { col: 4, letter: 'D' },
    { col: 7, letter: 'G' },
    { col: 10, letter: 'J' },
    { col: 13, letter: 'M' },
    { col: 16, letter: 'P' }
  ].forEach(item => {
    const cell = r64.getCell(item.col);
    const countVal = r63.getCell(item.col).value || 0;
    cell.value = {
      formula: `${item.letter}63/$A$63`,
      result: totalCount > 0 ? countVal / totalCount : 0
    };
    cell.numFmt = '0.0%';
  });

  ws.columns = [
    { width: 28 }, { width: 14 }, { width: 14 }, { width: 28 }, { width: 8 },
    { width: 4 }, { width: 28 }, { width: 8 }, { width: 4 }, { width: 28 },
    { width: 8 }, { width: 4 }, { width: 28 }, { width: 8 }, { width: 4 },
    { width: 28 }, { width: 8 }, { width: 4 }, { width: 28 }, { width: 8 },
    { width: 4 }, { width: 28 }, { width: 8 }
  ];
}

/**
 * Build Contraindications Reference Sheet
 */
function buildContraindicationsSheet(workbook, wsContra = null) {
  const ws = wsContra || workbook.addWorksheet('Contraindications');

  const titleRow = ws.addRow(['GDMT contraindication criteria identifiable from Sheet1']);
  titleRow.getCell(1).font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF0D9488' } };
  ws.addRow([]);

  const headers = [
    'Drug class',
    'Contraindication',
    'Sheet1 source column(s)',
    'Rule / keywords searched',
    'Threshold (editable)',
    'Type',
    'Sheet1 output column'
  ];

  const headerRow = ws.addRow(headers);
  headerRow.eachCell(cell => {
    cell.fill = HEADER_FILL_TEAL;
    cell.font = HEADER_FONT;
    cell.border = BORDER_THIN;
  });

  const criteria = [
    ['Beta blocker', 'Bradycardia', 'AB Heart rate', 'Heart rate < threshold', 50, 'Absolute', 'CD'],
    ['Beta blocker', 'Hypotension', 'AF Blood pressure sitting (systolic)', 'Systolic BP < threshold', 90, 'Absolute', 'CD'],
    ['Beta blocker', 'Cardiogenic shock / inotrope support', 'P, T, U diagnosis; BT drugs', 'Keywords: SHOCK (diagnosis); DOBUTAMINE, DOBU, NORAD (drugs)', null, 'Absolute', 'CD'],
    ['Beta blocker', 'Asthma / COPD / bronchospastic disease', 'P, U, AO', 'Keywords: ASTHMA, COPD, BRONCH', null, 'Relative (COPD) / Absolute (asthma)', 'CD'],
    ['Beta blocker', 'High-grade AV block / sick sinus (without pacemaker)', 'P, U', 'Keywords: AV BLOCK, HEART BLOCK, CHB, SICK SINUS', null, 'Absolute', 'CD'],
    ['ACE inhibitor', 'Hypotension', 'AF (systolic)', 'Systolic BP < threshold', 90, 'Absolute', 'CE'],
    ['ACE inhibitor', 'Hyperkalaemia', 'BK Potassium; U', 'Potassium > threshold, or keyword HYPERKAL', 5.5, 'Absolute', 'CE'],
    ['ACE inhibitor', 'Significant renal impairment (creatinine-based)', 'BL Creatinine', 'Creatinine > threshold', 2.5, 'Absolute', 'CE'],
    ['ACE inhibitor', 'History of angioedema', 'P, U, V', 'Keyword: ANGIOEDEMA', null, 'Absolute', 'CE'],
    ['ARB', 'Hypotension', 'AF (systolic)', 'Systolic BP < threshold', 90, 'Absolute', 'CF'],
    ['ARB', 'Hyperkalaemia', 'BK Potassium; U', 'Potassium > threshold, or keyword HYPERKAL', 5.5, 'Absolute', 'CF'],
    ['ARB', 'Significant renal impairment', 'BL Creatinine', 'Creatinine > threshold', 2.5, 'Absolute', 'CF'],
    ['ARNI', 'Hypotension (stricter)', 'AF (systolic)', 'Systolic BP < threshold', 100, 'Absolute', 'CG'],
    ['ARNI', 'Hyperkalaemia', 'BK Potassium', 'Potassium > threshold', 5.5, 'Absolute', 'CG'],
    ['ARNI', 'Significant renal impairment', 'BL Creatinine', 'Creatinine > threshold', 2.5, 'Absolute', 'CG'],
    ['MRA', 'Hyperkalaemia', 'BK Potassium', 'Potassium > threshold', 5.0, 'Absolute', 'CH'],
    ['MRA', 'Significant renal impairment', 'BL Creatinine', 'Creatinine > threshold', 2.5, 'Absolute', 'CH'],
    ['SGLT2 inhibitor', 'Severe renal impairment', 'BL Creatinine', 'Creatinine > threshold', 3.0, 'Absolute', 'CI'],
    ['SGLT2 inhibitor', 'DKA / Ketoacidosis', 'P, U diagnosis', 'Keywords: DKA, KETOACID', null, 'Absolute', 'CI'],
    ['SGLT2 inhibitor', 'UTI / Urosepsis', 'P, U diagnosis', 'Keywords: UTI, UROSEPSIS', null, 'Absolute', 'CI']
  ];

  criteria.forEach(c => {
    const r = ws.addRow(c);
    r.eachCell(cell => (cell.border = BORDER_THIN));
  });

  autoFitColumns(ws, 12, 50);
}

/**
 * Build CI Flags Sheet (Patient-Level Evaluated Matrix)
 */
function buildCiFlagsSheet(workbook, patients, wsFlags = null, sheet1Rows = null) {
  const ws = wsFlags || workbook.addWorksheet('CI Flags');

  const headers = [
    'UHID',
    'Systolic BP',
    'Heart rate',
    'Potassium',
    'Creatinine',
    'Clinical text (Q,U,V,AP,AQ,AR,AS)',
    'Drug text (BU,BV)',
    'Bradycardia',
    'SBP < BB/ACEi/ARB threshold',
    'SBP < ARNI threshold',
    'Shock / inotropes',
    'Asthma / COPD',
    'Hyperkalaemia (ACEi/ARB/ARNI)',
    'Hyperkalaemia (MRA)',
    'Renal impairment (creatinine)',
    'AV block / sick sinus',
    'DKA',
    'UTI / urosepsis',
    'Severe renal (SGLT2)'
  ];

  const headerRow = ws.addRow(headers);
  headerRow.eachCell(cell => {
    cell.fill = HEADER_FILL_NAVY;
    cell.font = HEADER_FONT;
    cell.border = BORDER_THIN;
  });

  const finalCiRows = [];
  const count = (sheet1Rows && sheet1Rows.length > 0) ? sheet1Rows.length : (patients || []).length;

  for (let idx = 0; idx < count; idx++) {
    const p = (patients && patients[idx]) || {};
    const s1 = (sheet1Rows && sheet1Rows[idx]) ? sheet1Rows[idx] : null;
    const r = idx + 2;

    const sbp = (s1 && s1[33] && String(s1[33]).includes('/'))
      ? (parseInt(String(s1[33]).split('/')[0], 10) || null)
      : (p.systolicBp || null);

    const hr = (s1 && s1[29] !== '' && !isNaN(Number(s1[29])))
      ? Number(s1[29])
      : (p.heartRate || null);

    const k = (s1 && s1[64] !== '' && !isNaN(Number(s1[64])))
      ? Number(s1[64])
      : (p.potassium || null);

    const creat = (s1 && s1[65] !== '' && !isNaN(Number(s1[65])))
      ? Number(s1[65])
      : (p.creatinine || null);

    // Clinical text: Present diagnosis (R), reasons for admissions (V), Previous Diagnosis (W), Comorbidities1-4 (AQ, AR, AS, AT)
    const clinCols = s1
      ? [s1[17], s1[21], s1[22], s1[42], s1[43], s1[44], s1[45]]
      : [p.presentDiagnosis, p.admissionReason, p.otherAdmissionReason, p.previousDiagnosis, ...(p.comorbidities || [])];
    const clinicalText = clinCols.filter(Boolean).join(' | ').toUpperCase();

    // Drug text: BV & BW
    const drugCols = s1
      ? [s1[73], s1[74]]
      : [p.prescribedDrugsSummary || ''];
    const drugText = drugCols.filter(Boolean).join(' | ').toUpperCase();

    // Evaluated flags matching live formulas exactly:
    const flagBrady = (hr != null && hr < 50) ? 1 : 0;
    const flagSbp90 = (sbp != null && sbp < 90) ? 1 : 0;
    const flagSbp100 = (sbp != null && sbp < 100) ? 1 : 0;
    const flagShock = (clinicalText.includes('SHOCK') || drugText.includes('DOBUTAMINE') || drugText.includes('DOBU') || drugText.includes('NORAD')) ? 1 : 0;
    const flagAsthma = (clinicalText.includes('ASTHMA') || clinicalText.includes('COPD') || clinicalText.includes('BRONCH')) ? 1 : 0;
    const flagK55 = ((k != null && k > 5.5) || clinicalText.includes('HYPERKAL')) ? 1 : 0;
    const flagK50 = ((k != null && k > 5.0) || clinicalText.includes('HYPERKAL')) ? 1 : 0;
    const flagRenal = ((creat != null && creat > 2.5) || clinicalText.includes('RENAL') || clinicalText.includes('CKD')) ? 1 : 0;
    const flagAvBlock = (clinicalText.includes('AV BLOCK') || clinicalText.includes('HEART BLOCK') || clinicalText.includes('CHB') || clinicalText.includes('SICK SINUS') || clinicalText.includes('BRADY')) ? 1 : 0;
    const flagDka = (clinicalText.includes('DKA') || clinicalText.includes('KETOACID')) ? 1 : 0;
    const flagUti = (clinicalText.includes('UTI') || clinicalText.includes('UROSEPSIS')) ? 1 : 0;
    const flagCreat30 = (creat != null && creat > 3.0) ? 1 : 0;

    const uhidVal = (s1 ? s1[1] : p.uhid) || '';

    const row = [
      uhidVal,
      sbp ?? '',
      hr ?? '',
      k ?? '',
      creat ?? '',
      clinicalText,
      drugText,
      flagBrady,
      flagSbp90,
      flagSbp100,
      flagShock,
      flagAsthma,
      flagK55,
      flagK50,
      flagRenal,
      flagAvBlock,
      flagDka,
      flagUti,
      flagCreat30
    ];

    finalCiRows.push(row);
    const dataRow = ws.addRow(row);

    // Live Excel formulas extracting directly from Sheet1 & Contraindications
    dataRow.getCell(1).value = uhidVal;
    dataRow.getCell(2).value = { formula: `IFERROR(VALUE(LEFT(Sheet1!AH${r},FIND("/",Sheet1!AH${r})-1)),"")`, result: sbp ?? '' };
    dataRow.getCell(3).value = { formula: `IFERROR(IF(ISNUMBER(Sheet1!AD${r}),Sheet1!AD${r},VALUE(Sheet1!AD${r})),"")`, result: hr ?? '' };
    dataRow.getCell(4).value = { formula: `IFERROR(IF(ISNUMBER(Sheet1!BM${r}),Sheet1!BM${r},VALUE(Sheet1!BM${r})),"")`, result: k ?? '' };
    dataRow.getCell(5).value = { formula: `IFERROR(IF(ISNUMBER(Sheet1!BN${r}),Sheet1!BN${r},VALUE(Sheet1!BN${r})),"")`, result: creat ?? '' };
    dataRow.getCell(6).value = { formula: `UPPER(Sheet1!R${r}&" | "&Sheet1!V${r}&" | "&Sheet1!W${r}&" | "&Sheet1!AQ${r}&" | "&Sheet1!AR${r}&" | "&Sheet1!AS${r}&" | "&Sheet1!AT${r})`, result: clinicalText };
    dataRow.getCell(7).value = { formula: `UPPER(Sheet1!BV${r}&" | "&Sheet1!BW${r})`, result: drugText };
    dataRow.getCell(8).value = { formula: `IF(AND(ISNUMBER(C${r}),C${r}<Contraindications!$E$4),1,0)`, result: flagBrady };
    dataRow.getCell(9).value = { formula: `IF(AND(ISNUMBER(B${r}),B${r}<Contraindications!$E$5),1,0)`, result: flagSbp90 };
    dataRow.getCell(10).value = { formula: `IF(AND(ISNUMBER(B${r}),B${r}<Contraindications!$E$16),1,0)`, result: flagSbp100 };
    dataRow.getCell(11).value = { formula: `IF(OR(ISNUMBER(SEARCH("SHOCK",F${r})),ISNUMBER(SEARCH("DOBUTAMINE",G${r})),ISNUMBER(SEARCH("DOBU",G${r})),ISNUMBER(SEARCH("NORAD",G${r}))),1,0)`, result: flagShock };
    dataRow.getCell(12).value = { formula: `IF(OR(ISNUMBER(SEARCH("ASTHMA",F${r})),ISNUMBER(SEARCH("COPD",F${r})),ISNUMBER(SEARCH("BRONCH",F${r}))),1,0)`, result: flagAsthma };
    dataRow.getCell(13).value = { formula: `IF(OR(AND(ISNUMBER(D${r}),D${r}>Contraindications!$E$10),ISNUMBER(SEARCH("HYPERKAL",F${r}))),1,0)`, result: flagK55 };
    dataRow.getCell(14).value = { formula: `IF(OR(AND(ISNUMBER(D${r}),D${r}>Contraindications!$E$19),ISNUMBER(SEARCH("HYPERKAL",F${r}))),1,0)`, result: flagK50 };
    dataRow.getCell(15).value = { formula: `IF(OR(AND(ISNUMBER(E${r}),E${r}>Contraindications!$E$11),ISNUMBER(SEARCH("RENAL",F${r})),ISNUMBER(SEARCH("CKD",F${r}))),1,0)`, result: flagRenal };
    dataRow.getCell(16).value = { formula: `IF(OR(ISNUMBER(SEARCH("AV BLOCK",F${r})),ISNUMBER(SEARCH("HEART BLOCK",F${r})),ISNUMBER(SEARCH("CHB",F${r})),ISNUMBER(SEARCH("SICK SINUS",F${r})),ISNUMBER(SEARCH("BRADY",F${r}))),1,0)`, result: flagAvBlock };
    dataRow.getCell(17).value = { formula: `IF(OR(ISNUMBER(SEARCH("DKA",F${r})),ISNUMBER(SEARCH("KETOACID",F${r}))),1,0)`, result: flagDka };
    dataRow.getCell(18).value = { formula: `IF(OR(ISNUMBER(SEARCH("UTI",F${r})),ISNUMBER(SEARCH("UROSEPSIS",F${r}))),1,0)`, result: flagUti };
    dataRow.getCell(19).value = { formula: `IF(AND(ISNUMBER(E${r}),E${r}>Contraindications!$E$21),1,0)`, result: flagCreat30 };

    dataRow.eachCell(cell => (cell.border = BORDER_THIN));

    if (idx % 2 === 1) {
      dataRow.eachCell(cell => {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' }
        };
      });
    }
  }

  autoFitColumns(ws, 10, 45);
  return finalCiRows;
}

/**
 * Synchronize Sheet1 Contraindications, Deviations and Adherence columns with exact CI Flags matrix
 */
export function syncSheet1Calculations(wsSheet1, sheet1Rows, ciFlagsRows) {
  if (!wsSheet1 || !sheet1Rows || !ciFlagsRows) return;

  sheet1Rows.forEach((s1, idx) => {
    const r = idx + 2;
    const ci = ciFlagsRows[idx];
    if (!ci) return;

    // CI flags: [uhid, sbp, hr, k, creat, clinText, drugText, brady, sbp90, sbp100, shock, asthma, k55, k50, renal, avBlock, dka, uti, creat30]
    const ciBB = (ci[7] || ci[8] || ci[10] || ci[11] || ci[15]) ? 1 : 0;
    const ciAce = (ci[8] || ci[12] || ci[14]) ? 1 : 0;
    const ciArb = (ci[8] || ci[12] || ci[14]) ? 1 : 0;
    const ciArni = (ci[9] || ci[12] || ci[14]) ? 1 : 0;
    const ciMra = (ci[13] || ci[14]) ? 1 : 0;
    const ciSglt2 = (ci[16] || ci[17] || ci[18]) ? 1 : 0;

    const rxBB = Number(s1[76]) || 0;
    const rxAce = Number(s1[77]) || 0;
    const rxArb = Number(s1[78]) || 0;
    const rxArni = Number(s1[79]) || 0;
    const rxMra = Number(s1[80]) || 0;
    const rxSglt2 = Number(s1[81]) || 0;
    const rxRaasi = (rxAce || rxArb || rxArni) ? 1 : 0;
    const ciRaasi = (
      (rxAce && ciAce) ||
      (rxArb && ciArb) ||
      (rxArni && ciArni) ||
      (!rxRaasi && ciAce && ciArb && ciArni)
    ) ? 1 : 0;

    const devBB = (rxBB === ciBB) ? 1 : 0;
    const devAce = (rxAce === ciAce) ? 1 : 0;
    const devArb = (rxArb === ciArb) ? 1 : 0;
    const devArni = (rxArni === ciArni) ? 1 : 0;
    const devRaasi = (rxRaasi === ciRaasi) ? 1 : 0;
    const devMra = (rxMra === ciMra) ? 1 : 0;
    const devSglt2 = (rxSglt2 === ciSglt2) ? 1 : 0;

    const prescribed4Pillar = rxBB + rxRaasi + rxMra + rxSglt2;
    const totalDev = devBB + devRaasi + devMra + devSglt2;
    const adherence = (4 - totalDev) / 4;

    // Update in-memory array
    s1[82] = prescribed4Pillar;
    s1[83] = ciBB;
    s1[84] = ciAce;
    s1[85] = ciArb;
    s1[86] = ciArni;
    s1[87] = ciMra;
    s1[88] = ciSglt2;
    s1[89] = devBB;
    s1[90] = devAce;
    s1[91] = devArb;
    s1[92] = devArni;
    s1[93] = devMra;
    s1[94] = devSglt2;
    s1[95] = totalDev;
    s1[96] = 4;
    s1[97] = adherence;

    // Update Sheet1 worksheet cells
    const s1Row = wsSheet1.getRow(r);
    s1Row.getCell(83).value = { formula: `BY${r}+IF(OR(BZ${r}=1,CA${r}=1,CB${r}=1),1,0)+CC${r}+CD${r}`, result: prescribed4Pillar };
    s1Row.getCell(84).value = { formula: `IF(OR('CI Flags'!H${r}=1,'CI Flags'!I${r}=1,'CI Flags'!K${r}=1,'CI Flags'!L${r}=1,'CI Flags'!P${r}=1),1,0)`, result: ciBB };
    s1Row.getCell(85).value = { formula: `IF(OR('CI Flags'!I${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: ciAce };
    s1Row.getCell(86).value = { formula: `IF(OR('CI Flags'!I${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: ciArb };
    s1Row.getCell(87).value = { formula: `IF(OR('CI Flags'!J${r}=1,'CI Flags'!M${r}=1,'CI Flags'!O${r}=1),1,0)`, result: ciArni };
    s1Row.getCell(88).value = { formula: `IF(OR('CI Flags'!N${r}=1,'CI Flags'!O${r}=1),1,0)`, result: ciMra };
    s1Row.getCell(89).value = { formula: `IF(OR('CI Flags'!Q${r}=1,'CI Flags'!R${r}=1,'CI Flags'!S${r}=1),1,0)`, result: ciSglt2 };

    s1Row.getCell(90).value = { formula: `IF(BY${r}=CF${r},1,0)`, result: devBB };
    s1Row.getCell(91).value = { formula: `IF(BZ${r}=CG${r},1,0)`, result: devAce };
    s1Row.getCell(92).value = { formula: `IF(CA${r}=CH${r},1,0)`, result: devArb };
    s1Row.getCell(93).value = { formula: `IF(CB${r}=CI${r},1,0)`, result: devArni };
    s1Row.getCell(94).value = { formula: `IF(CC${r}=CJ${r},1,0)`, result: devMra };
    s1Row.getCell(95).value = { formula: `IF(CD${r}=CK${r},1,0)`, result: devSglt2 };

    s1Row.getCell(96).value = {
      formula: `CL${r}+CP${r}+CQ${r}+IF(OR(BZ${r}=1,CA${r}=1,CB${r}=1)=OR(AND(BZ${r}=1,CG${r}=1),AND(CA${r}=1,CH${r}=1),AND(CB${r}=1,CI${r}=1),AND(BZ${r}=0,CA${r}=0,CB${r}=0,CG${r}=1,CH${r}=1,CI${r}=1)),1,0)`,
      result: totalDev
    };
    s1Row.getCell(97).value = 4;
    s1Row.getCell(98).value = { formula: `(CS${r}-CR${r})/CS${r}`, result: adherence };
  });
}

/**
 * Build Key Points Sheet matching HF_GDMT_160926_updated_as_per_calculations.xlsx format
 */
function buildKeyPointsSheet(workbook, analytics, patients, wsKeyPoints = null, sheet1Rows = null, ciFlagsRows = null) {
  const ws = wsKeyPoints || workbook.addWorksheet('Key Points');
  const total = (sheet1Rows && sheet1Rows.length > 0) ? sheet1Rows.length : (patients.length || 0);

  // Row 1: Title
  const r1 = ws.getRow(1);
  r1.getCell(1).value = 'HF GDMT audit – summary of key points';
  r1.getCell(1).font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF000000' } };

  // Row 2: Subtitle
  const r2 = ws.getRow(2);
  r2.getCell(1).value = 'All figures are live formulas linked to Sheet1 and GDMT Summary; they update when the data changes.';
  r2.getCell(1).font = { name: 'Calibri', size: 11, italic: true, color: { argb: 'FF000000' } };

  // Row 4: Header
  const r4 = ws.getRow(4);
  r4.values = ['Cohort metrics', 'Value', 'Source'];
  [1, 2, 3].forEach(c => {
    const cell = r4.getCell(c);
    cell.fill = HEADER_FILL_REF_BLUE;
    cell.font = REF_FONT_BOLD;
    cell.border = BORDER_THIN;
  });

  // Calculate cohort values derived synchronously from the exact Sheet1 and CI Flags data
  // Sheet1 Column indices: Col B (1): UHID, Col H (7): Age, Col I (8): Gender, Col AO (40): HF Type,
  // Col AP:AS (41-44): Comorbidities 1-4, Col AV (47): Functional Status,
  // Col BA (52): Death, Col BJ (61): EF%, Col CD (81): Drugs Count, Col CS (96): Adherence %
  // Unique Patients Demographics (strictly deduplicated to unique humans, matching the Dashboard)
  const uniquePatientsMap = new Map();
  (patients || []).forEach(p => {
    const key = p.regPatientId || p.uhid || p.mrNo;
    if (key && !uniquePatientsMap.has(key)) {
      uniquePatientsMap.set(key, p);
    }
  });
  const uniquePatients = Array.from(uniquePatientsMap.values());
  const uniqueTotal = uniquePatients.length > 0 ? uniquePatients.length : (analytics?.kpi?.uniquePatients || analytics?.kpi?.totalPatients || total);

  // Unique Gender counts (strictly matching Dashboard's unique counts, e.g. 23 Male, 8 Female)
  const males = uniquePatients.length > 0
    ? uniquePatients.filter(p => String(p.gender || '').trim().toLowerCase() === 'male').length
    : (analytics?.kpi?.males != null ? analytics.kpi.males : 0);

  const females = uniquePatients.length > 0
    ? uniquePatients.filter(p => String(p.gender || '').trim().toLowerCase() === 'female').length
    : (analytics?.kpi?.females != null ? analytics.kpi.females : 0);

  // Unique Mean Age (strictly matching Dashboard's unique patient mean age, e.g. 52.6 yrs)
  let meanAge = 0;
  if (uniquePatients.length > 0) {
    const uniqueAges = uniquePatients.map(p => Number(p.age)).filter(a => !isNaN(a) && a > 0);
    meanAge = uniqueAges.length > 0 ? (Math.round((uniqueAges.reduce((a, b) => a + b, 0) / uniqueAges.length) * 10) / 10) : (analytics?.meanAge || 0);
  } else if (analytics?.meanAge != null) {
    meanAge = Number(analytics.meanAge);
  } else {
    const ages = patients.map(p => Number(p.age)).filter(a => !isNaN(a) && a > 0);
    meanAge = ages.length > 0 ? (ages.reduce((a, b) => a + b, 0) / ages.length) : (analytics?.meanAge || 0);
  }

  const hfref = (sheet1Rows && sheet1Rows.length > 0)
    ? sheet1Rows.filter(r => String(r[41] || '').toUpperCase().includes('HFREF')).length
    : patients.filter(p => String(p.hfType).toUpperCase() === 'HFREF').length;

  const hfpef = (sheet1Rows && sheet1Rows.length > 0)
    ? sheet1Rows.filter(r => String(r[41] || '').toUpperCase().includes('HFPEF')).length
    : patients.filter(p => String(p.hfType).toUpperCase() === 'HFPEF').length;

  // Mean EF %: Must strictly match live Excel formula =AVERAGE('Sheet1'!BK2:BK...) which averages only non-blank numbers
  let meanEf = 0;
  if (sheet1Rows && sheet1Rows.length > 0) {
    const sheet1Efs = sheet1Rows
      .map(r => r[62])
      .filter(val => val !== null && val !== undefined && val !== '' && !isNaN(Number(val)))
      .map(val => Number(val));
    meanEf = sheet1Efs.length > 0
      ? Math.round((sheet1Efs.reduce((a, b) => a + b, 0) / sheet1Efs.length) * 10) / 10
      : (analytics?.meanEf != null ? Number(analytics.meanEf) : 0);
  } else if (analytics?.meanEf != null) {
    meanEf = Number(analytics.meanEf);
  } else {
    const efs = patients.map(p => Number(p.efPercent)).filter(e => !isNaN(e) && e > 0);
    meanEf = efs.length > 0 ? Math.round((efs.reduce((a, b) => a + b, 0) / efs.length) * 10) / 10 : 0;
  }

  // NYHA Functional Class: Must strictly match live Excel formulas =COUNTIF('Sheet1'!AW2:AW..., "*III*") and "*IV*"
  const nyha3 = (sheet1Rows && sheet1Rows.length > 0)
    ? sheet1Rows.filter(r => String(r[48] || '').toUpperCase().includes('III')).length
    : (analytics?.nyha3Count != null ? analytics.nyha3Count : patients.filter(p => String(p.functionalStatus || '').includes('III')).length);

  const nyha4 = (sheet1Rows && sheet1Rows.length > 0)
    ? sheet1Rows.filter(r => String(r[48] || '').toUpperCase().includes('IV')).length
    : (analytics?.nyha4Count != null ? analytics.nyha4Count : patients.filter(p => String(p.functionalStatus || '').includes('IV')).length);

  // Diabetes & Hypertension (Sheet1 Columns AQ:AT)
  const dm = (sheet1Rows && sheet1Rows.length > 0)
    ? sheet1Rows.filter(r => [r[42], r[43], r[44], r[45]].some(c => String(c || '').toLowerCase().includes('diabet'))).length
    : patients.filter(p => p.diabetes || (p.comorbidities || []).some(c => c.toLowerCase().includes('diabet'))).length;

  const htn = (sheet1Rows && sheet1Rows.length > 0)
    ? sheet1Rows.filter(r => [r[42], r[43], r[44], r[45]].some(c => String(c || '').toLowerCase().includes('hyperten'))).length
    : patients.filter(p => p.hypertension || (p.comorbidities || []).some(c => c.toLowerCase().includes('hyperten'))).length;

  // Renal failure / CKD: Must strictly match live Excel formula =COUNTIF('CI Flags'!O2:O..., 1)
  const ckd = (ciFlagsRows && ciFlagsRows.length > 0)
    ? ciFlagsRows.filter(r => r[14] === 1).length
    : patients.filter(p => p.renalFailure || (p.comorbidities || []).some(c => c.toLowerCase().includes('renal') || c.toLowerCase().includes('ckd'))).length;

  // Deaths (Sheet1 Column BB)
  const deaths = (sheet1Rows && sheet1Rows.length > 0)
    ? sheet1Rows.filter(r => String(r[53] || '').trim().toLowerCase() === 'yes').length
    : patients.filter(p => p.death).length;

  // Mean GDMT drugs per patient (Sheet1 Column CE)
  let meanDrugs = 0;
  if (sheet1Rows && sheet1Rows.length > 0) {
    const drugsCounts = sheet1Rows.map(r => Number(r[82])).filter(d => !isNaN(d));
    meanDrugs = drugsCounts.length > 0 ? (drugsCounts.reduce((a, b) => a + b, 0) / drugsCounts.length) : (analytics?.meanGdmtDrugs || 0);
  } else {
    const drugsCounts = patients.map(p => p.prescribedDrugsCount || 0);
    meanDrugs = drugsCounts.length > 0 ? (drugsCounts.reduce((a, b) => a + b, 0) / drugsCounts.length) : 0;
  }

  // Mean % GDMT adherence (Sheet1 Column CT)
  let meanAdh = 0;
  if (sheet1Rows && sheet1Rows.length > 0) {
    const adherences = sheet1Rows.map(r => Number(r[97])).filter(a => !isNaN(a));
    meanAdh = adherences.length > 0 ? (adherences.reduce((a, b) => a + b, 0) / adherences.length) : (analytics?.meanAdherencePercent != null ? analytics.meanAdherencePercent / 100 : 0);
  } else {
    const adherences = patients.map(p => Number(p.adherencePercent) != null ? Number(p.adherencePercent) / 100 : 0);
    meanAdh = adherences.length > 0 ? (adherences.reduce((a, b) => a + b, 0) / adherences.length) : 0;
  }

  // Rows 5 to 19: Cohort metrics
  const metricSpecs = [
    { r: 5, label: 'HF records (UHIDs) in dataset', formula: `COUNTA('Sheet1'!B2:B${total + 1})`, result: total, src: 'Sheet1 col B', numFmt: undefined },
    { r: 6, label: 'Male', formula: undefined, result: males, src: 'Unique Patients', numFmt: undefined },
    { r: 7, label: 'Female', formula: undefined, result: females, src: 'Unique Patients', numFmt: undefined },
    { r: 8, label: 'Mean age (years)', formula: undefined, result: meanAge, src: 'Unique Patients', numFmt: '0.0' },
    { r: 9, label: 'HFrEF', formula: `COUNTIF('Sheet1'!AP2:AP${total + 1},"*HFrEF*")`, result: hfref, src: 'Sheet1 col AP', numFmt: undefined },
    { r: 10, label: 'HFpEF', formula: `COUNTIF('Sheet1'!AP2:AP${total + 1},"*HFpEF*")`, result: hfpef, src: 'Sheet1 col AP', numFmt: undefined },
    { r: 11, label: 'Mean EF %', formula: `AVERAGE('Sheet1'!BK2:BK${total + 1})`, result: meanEf, src: 'Sheet1 col BK', numFmt: '0.0' },
    { r: 12, label: 'NYHA class III', formula: `COUNTIF('Sheet1'!AW2:AW${total + 1},"*III*")`, result: nyha3, src: 'Sheet1 col AW', numFmt: undefined },
    { r: 13, label: 'NYHA class IV', formula: `COUNTIF('Sheet1'!AW2:AW${total + 1},"*IV*")`, result: nyha4, src: 'Sheet1 col AW', numFmt: undefined },
    { r: 14, label: 'Diabetes mellitus (any comorbidity column)', formula: `COUNTIF('Sheet1'!AQ2:AT${total + 1},"*Diabet*")`, result: dm, src: 'Sheet1 col AQ:AT', numFmt: undefined },
    { r: 15, label: 'Hypertension', formula: `COUNTIF('Sheet1'!AQ2:AT${total + 1},"*Hyperten*")`, result: htn, src: 'Sheet1 col AQ:AT', numFmt: undefined },
    { r: 16, label: 'Renal failure / CKD flagged (renal contraindication)', formula: `COUNTIF('CI Flags'!O2:O${total + 1},1)`, result: ckd, src: 'CI Flags col O', numFmt: undefined },
    { r: 17, label: 'Deaths recorded', formula: `COUNTIF('Sheet1'!BB2:BB${total + 1},"Yes")`, result: deaths, src: 'Sheet1 col BB', numFmt: undefined },
    { r: 18, label: 'Mean number of GDMT drugs per patient', formula: `AVERAGE('Sheet1'!CE2:CE${total + 1})`, result: meanDrugs, src: 'Sheet1 col CE', numFmt: '0.0' },
    { r: 19, label: 'Mean % GDMT adherence (no deviation)', formula: `AVERAGE('Sheet1'!CT2:CT${total + 1})`, result: meanAdh, src: 'Sheet1 col CT', numFmt: '0.0%' }
  ];

  metricSpecs.forEach(m => {
    const row = ws.getRow(m.r);
    row.getCell(1).value = m.label;
    if (m.formula && total > 0) {
      row.getCell(2).value = { formula: m.formula, result: m.result };
    } else {
      row.getCell(2).value = m.result;
    }
    if (m.numFmt) row.getCell(2).numFmt = m.numFmt;
    row.getCell(3).value = m.src;
    [1, 2, 3].forEach(c => {
      row.getCell(c).font = REF_FONT_REGULAR;
      row.getCell(c).border = BORDER_THIN;
    });
  });

  // Table 2 (Rows 21-27): GDMT Class Uptake & Contraindications
  const r21 = ws.getRow(21);
  r21.values = ['GDMT class', 'Patients on drug', '% of cohort', 'Contraindication present', '% with contraindication'];
  [1, 2, 3, 4, 5].forEach(c => {
    const cell = r21.getCell(c);
    cell.fill = HEADER_FILL_REF_BLUE;
    cell.font = REF_FONT_BOLD;
    cell.border = BORDER_THIN;
  });

  const categories = [
    { name: 'Beta blocker', key: 'betaBlocker', row: 22, ciCol: 'CF', rxCol: 'BY', s1RxIdx: 76, s1CiIdx: 83 },
    { name: 'RAASi (ACEi / ARB / ARNI)', key: 'raasi', row: 23, ciCol: null, rxCol: null },
    { name: 'MRA', key: 'mra', row: 24, ciCol: 'CJ', rxCol: 'CC', s1RxIdx: 80, s1CiIdx: 87 },
    { name: 'SGLT2 inhibitor', key: 'sglt2Inhibitor', row: 25, ciCol: 'CK', rxCol: 'CD', s1RxIdx: 81, s1CiIdx: 88 }
  ];

  const hasSheet1Rows = sheet1Rows && sheet1Rows.length > 0;
  const evalRowRaasi = (r) => {
    const rxAce = Number(r[77]) || 0;
    const rxArb = Number(r[78]) || 0;
    const rxArni = Number(r[79]) || 0;
    const ciAce = Number(r[84]) || 0;
    const ciArb = Number(r[85]) || 0;
    const ciArni = Number(r[86]) || 0;
    const rx = (rxAce || rxArb || rxArni) ? 1 : 0;
    const ci = ((rxAce && ciAce) || (rxArb && ciArb) || (rxArni && ciArni) || (!rx && ciAce && ciArb && ciArni)) ? 1 : 0;
    return { rx, ci };
  };

  categories.forEach((cat, idx) => {
    const row = ws.getRow(cat.row);
    const onDrug = hasSheet1Rows
      ? sheet1Rows.filter(r => (cat.key === 'raasi' ? evalRowRaasi(r).rx === 1 : Number(r[cat.s1RxIdx]) === 1)).length
      : patients.filter(p => p.pillarEvaluations?.[cat.key]?.prescribed).length;
    const withCi = hasSheet1Rows
      ? sheet1Rows.filter(r => (cat.key === 'raasi' ? evalRowRaasi(r).ci === 1 : Number(r[cat.s1CiIdx]) === 1)).length
      : patients.filter(p => p.pillarEvaluations?.[cat.key]?.contraindication).length;
    row.getCell(1).value = cat.name;
    row.getCell(2).value = total > 0 ? { formula: `'GDMT Summary'!B${idx + 2}`, result: onDrug } : onDrug;
    row.getCell(3).value = { formula: `B${cat.row}/$B$5`, result: total > 0 ? onDrug / total : 0 };
    row.getCell(3).numFmt = '0.0%';
    row.getCell(4).value = (total > 0 && cat.ciCol)
      ? { formula: `SUM('Sheet1'!${cat.ciCol}2:${cat.ciCol}${total + 1})`, result: withCi }
      : withCi;
    row.getCell(5).value = { formula: `D${cat.row}/$B$5`, result: total > 0 ? withCi / total : 0 };
    row.getCell(5).numFmt = '0.0%';
    [1, 2, 3, 4, 5].forEach(c => {
      row.getCell(c).font = REF_FONT_REGULAR;
      row.getCell(c).border = BORDER_THIN;
    });
  });

  // Table 3 (Rows 29-33): 4-Pillar GDMT Deviations & Appropriateness
  const r29 = ws.getRow(29);
  r29.values = ['GDMT pillar', 'Drug given despite contraindication', 'Drug withheld with no contraindication', 'Total deviations', '% deviation', '% appropriate'];
  [1, 2, 3, 4, 5, 6].forEach(c => {
    const cell = r29.getCell(c);
    cell.fill = HEADER_FILL_REF_BLUE;
    cell.font = REF_FONT_BOLD;
    cell.border = BORDER_THIN;
  });

  const pillarSummaries = categories.map((cat, idx) => {
    const rNum = 30 + idx;
    const row = ws.getRow(rNum);
    const givenWithCi = hasSheet1Rows
      ? sheet1Rows.filter(r => (cat.key === 'raasi' ? (evalRowRaasi(r).rx === 1 && evalRowRaasi(r).ci === 1) : (Number(r[cat.s1RxIdx]) === 1 && Number(r[cat.s1CiIdx]) === 1))).length
      : patients.filter(p => p.pillarEvaluations?.[cat.key]?.prescribed === 1 && p.pillarEvaluations?.[cat.key]?.contraindication === 1).length;
    const withheldNoCi = hasSheet1Rows
      ? sheet1Rows.filter(r => (cat.key === 'raasi' ? (evalRowRaasi(r).rx === 0 && evalRowRaasi(r).ci === 0) : (Number(r[cat.s1RxIdx]) === 0 && Number(r[cat.s1CiIdx]) === 0))).length
      : patients.filter(p => p.pillarEvaluations?.[cat.key]?.prescribed === 0 && p.pillarEvaluations?.[cat.key]?.contraindication === 0).length;
    const onDrug = hasSheet1Rows
      ? sheet1Rows.filter(r => (cat.key === 'raasi' ? evalRowRaasi(r).rx === 1 : Number(r[cat.s1RxIdx]) === 1)).length
      : patients.filter(p => p.pillarEvaluations?.[cat.key]?.prescribed).length;
    const withCi = hasSheet1Rows
      ? sheet1Rows.filter(r => (cat.key === 'raasi' ? evalRowRaasi(r).ci === 1 : Number(r[cat.s1CiIdx]) === 1)).length
      : patients.filter(p => p.pillarEvaluations?.[cat.key]?.contraindication).length;
    const totalDev = givenWithCi + withheldNoCi;
    const devPct = total > 0 ? totalDev / total : 0;
    const appPct = 1 - devPct;

    row.getCell(1).value = cat.name;
    row.getCell(2).value = (total > 0 && cat.rxCol)
      ? { formula: `COUNTIFS('Sheet1'!${cat.rxCol}2:${cat.rxCol}${total + 1},1,'Sheet1'!${cat.ciCol}2:${cat.ciCol}${total + 1},1)`, result: givenWithCi }
      : givenWithCi;
    row.getCell(3).value = (total > 0 && cat.rxCol)
      ? { formula: `COUNTIFS('Sheet1'!${cat.rxCol}2:${cat.rxCol}${total + 1},0,'Sheet1'!${cat.ciCol}2:${cat.ciCol}${total + 1},0)`, result: withheldNoCi }
      : withheldNoCi;
    row.getCell(4).value = { formula: `B${rNum}+C${rNum}`, result: totalDev };
    row.getCell(5).value = { formula: `D${rNum}/$B$5`, result: devPct };
    row.getCell(5).numFmt = '0.0%';
    row.getCell(6).value = { formula: `1-E${rNum}`, result: appPct };
    row.getCell(6).numFmt = '0.0%';
    [1, 2, 3, 4, 5, 6].forEach(c => {
      row.getCell(c).font = REF_FONT_REGULAR;
      row.getCell(c).border = BORDER_THIN;
    });

    return { ...cat, onDrug, withCi, givenWithCi, withheldNoCi, totalDev, devPct, row2Num: cat.row, row3Num: rNum };
  });

  // Table 4 (Rows 37-42): % GDMT adhered to distribution (4 pillars)
  const r37 = ws.getRow(37);
  r37.values = ['% GDMT adhered to', 'UHID count', '% of cohort'];
  [1, 2, 3].forEach(c => {
    const cell = r37.getCell(c);
    cell.fill = HEADER_FILL_REF_BLUE;
    cell.font = REF_FONT_BOLD;
    cell.border = BORDER_THIN;
  });

  const adhDistrib = [
    { dev: 4, refSummaryRow: 39, label: '0.0%', pct: 0 },
    { dev: 3, refSummaryRow: 40, label: '25.0%', pct: 0.25 },
    { dev: 2, refSummaryRow: 41, label: '50.0%', pct: 0.5 },
    { dev: 1, refSummaryRow: 42, label: '75.0%', pct: 0.75 },
    { dev: 0, refSummaryRow: 43, label: '100.0%', pct: 1 }
  ];

  adhDistrib.forEach((item, idx) => {
    const rNum = 38 + idx;
    const row = ws.getRow(rNum);
    const count = hasSheet1Rows
      ? sheet1Rows.filter(r => (Number(r[95]) || 0) === item.dev).length
      : patients.filter(p => (p.deviationsCount || 0) === item.dev).length;
    row.getCell(1).value = { formula: `'GDMT Summary'!A${item.refSummaryRow}`, result: item.pct };
    row.getCell(1).numFmt = '0.0%';
    row.getCell(2).value = { formula: `'GDMT Summary'!C${item.refSummaryRow}`, result: count };
    row.getCell(3).value = { formula: `B${rNum}/$B$5`, result: total > 0 ? count / total : 0 };
    row.getCell(3).numFmt = '0.0%';
    [1, 2, 3].forEach(c => {
      row.getCell(c).font = REF_FONT_REGULAR;
      row.getCell(c).border = BORDER_THIN;
    });
  });

  // Section 5: Key Points Narrative (Rows 46-54)
  const r46 = ws.getRow(46);
  r46.getCell(1).value = 'Key points';
  r46.getCell(1).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF000000' } };

  const toPctStr = n => total > 0 ? Math.round((n / total) * 100) + '%' : '0%';
  const byUptakeDesc = [...pillarSummaries].sort((a, b) => b.onDrug - a.onDrug);
  const byDevDesc = [...pillarSummaries].sort((a, b) => b.totalDev - a.totalDev);
  const byGivenCiDesc = [...pillarSummaries].sort((a, b) => b.givenWithCi - a.givenWithCi);
  const mraStat = pillarSummaries.find(s => s.key === 'mra');

  const fullAdhCount = hasSheet1Rows
    ? sheet1Rows.filter(r => (Number(r[95]) || 0) === 0).length
    : patients.filter(p => (p.deviationsCount || 0) === 0).length;
  const zeroAdhCount = hasSheet1Rows
    ? sheet1Rows.filter(r => (Number(r[95]) || 0) === 4).length
    : patients.filter(p => (p.deviationsCount || 0) === 4).length;

  const p47Res = `1. Cohort: ${total} HF records across ${uniqueTotal} unique patients (${males} male, ${females} female), mean age ${Math.round(meanAge)} years; ${hfref} HFrEF and ${hfpef} HFpEF, mean EF ${Math.round(meanEf)}%. NYHA class III: ${nyha3}, class IV: ${nyha4}.`;
  const p48Res = `2. Comorbidity burden is high: diabetes in ${dm} (${toPctStr(dm)}), hypertension in ${htn} (${toPctStr(htn)}), and a renal impairment / AKI flag in ${ckd} (${toPctStr(ckd)}). ${deaths} deaths were recorded.`;
  const p49Res = `3. GDMT uptake: patients take on average ${meanDrugs.toFixed(1)} of 4 GDMT pillars. Ranked by uptake: ${byUptakeDesc.map(s => `${s.name} (${toPctStr(s.onDrug)})`).join(', ')}.`;
  const p50Res = `4. Contraindications identified from the data: ${pillarSummaries.map(s => `${s.name} (${toPctStr(s.withCi)})`).join('; ')}.`;
  const p51Res = `5. Under-treatment (withheld without documented contraindication): ${pillarSummaries.map(s => `${s.withheldNoCi} (${s.name})`).join(', ')}. Note: ACEi, ARB and ARNI are combined under the single RAASi pillar so prescribing any one satisfies RAASi.`;
  const p52Res = `6. Prescribing despite a flagged contraindication was most notable in ${byGivenCiDesc[0].name} (${byGivenCiDesc[0].givenWithCi} given with CI vs ${byGivenCiDesc[0].withheldNoCi} withheld without CI${mraStat && byGivenCiDesc[0].key !== 'mra' ? `; MRA: ${mraStat.givenWithCi} given with CI vs ${mraStat.withheldNoCi} withheld without CI` : ''}).`;
  const p53Res = `7. Overall adherence across the 4 GDMT pillars averages ${Math.round(meanAdh * 100)}%. ${fullAdhCount} records (${toPctStr(fullAdhCount)}) achieved 100% adherence (0 deviations) and ${zeroAdhCount} (${toPctStr(zeroAdhCount)}) had 0% adherence (4 deviations).`;
  const p54Res = `8. Deviation rates by pillar (highest to lowest): ${byDevDesc.map(s => `${s.name} ${toPctStr(s.totalDev)}`).join(', ')}.`;
  const p55Res = `9. Limitations: contraindications are inferred from keyword search of free-text diagnosis/history fields and single lab values (creatinine, potassium) with editable thresholds on the Contraindications sheet; eGFR, pregnancy, prior intolerance and drug-titration history are not captured.`;

  const uptakeFormulaParts = byUptakeDesc.map(s => `${s.name} ("&TEXT(C${s.row2Num},"0%")&")`).join(', ');
  const ciFormulaParts = pillarSummaries.map(s => `${s.name} ("&TEXT(E${s.row2Num},"0%")&")`).join('; ');
  const withheldFormulaParts = pillarSummaries.map(s => `"&C${s.row3Num}&" (${s.name})`).join(', ');
  const devFormulaParts = byDevDesc.map(s => `${s.name} "&TEXT(E${s.row3Num},"0%")&"`).join(', ');
  const topGivenCi = byGivenCiDesc[0];

  const narrativeRows = [
    { r: 47, formula: `"1. Cohort: "&B5&" HF records ("&B6&" male, "&B7&" female), mean age "&TEXT(B8,"0")&" years; "&B9&" HFrEF and "&B10&" HFpEF, mean EF "&TEXT(B11,"0")&"%. NYHA class III: "&B12&", class IV: "&B13&"."`, res: p47Res },
    { r: 48, formula: `"2. Comorbidity burden is high: diabetes in "&B14&" ("&TEXT(B14/B5,"0%")&"), hypertension in "&B15&" ("&TEXT(B15/B5,"0%")&"), and a renal impairment / AKI flag in "&B16&" ("&TEXT(B16/B5,"0%")&"). "&B17&" deaths were recorded."`, res: p48Res },
    { r: 49, formula: `"3. GDMT uptake: patients take on average "&TEXT(B18,"0.0")&" of 4 GDMT pillars. Ranked by uptake: ${uptakeFormulaParts}."`, res: p49Res },
    { r: 50, formula: `"4. Contraindications identified from the data: ${ciFormulaParts}."`, res: p50Res },
    { r: 51, formula: `"5. Under-treatment (withheld without documented contraindication): ${withheldFormulaParts}. Note: ACEi, ARB and ARNI are combined under the single RAASi pillar so prescribing any one satisfies RAASi."`, res: p51Res },
    { r: 52, formula: `"6. Prescribing despite a flagged contraindication was most notable in ${topGivenCi.name} ("&B${topGivenCi.row3Num}&" given with CI vs "&C${topGivenCi.row3Num}&" withheld without CI)."`, res: p52Res },
    { r: 53, formula: `"7. Overall adherence across the 4 GDMT pillars averages "&TEXT(B19,"0%")&". "&B42&" records ("&TEXT(C42,"0%")&") achieved 100% adherence and "&B38&" ("&TEXT(C38,"0%")&") had 0% adherence."`, res: p53Res },
    { r: 54, formula: `"8. Deviation rates by pillar (highest to lowest): ${devFormulaParts}."`, res: p54Res },
    { r: 55, formula: undefined, res: p55Res }
  ];

  narrativeRows.forEach(n => {
    ws.mergeCells(`A${n.r}:F${n.r}`);
    const cell = ws.getCell(`A${n.r}`);
    if (n.formula && total > 0) {
      cell.value = { formula: n.formula, result: n.res };
    } else {
      cell.value = n.res;
    }
    cell.font = REF_FONT_REGULAR;
    cell.alignment = { vertical: 'top', wrapText: true };
    ws.getRow(n.r).height = 28;
  });

  ws.columns = [
    { width: 45 },
    { width: 20 },
    { width: 20 },
    { width: 20 },
    { width: 20 },
    { width: 20 }
  ];
}

/**
 * Main Export Function: Creates and triggers download of multi-sheet .xlsx
 */
export async function exportCohortExcel(patients, analytics = {}) {
  // Fetch dedicated mapped Sheet1 data based strictly on mapping.xlsx rules and active filters
  const hfIds = (patients || []).map(p => p.hfId || p.hf_id || p.id).filter(Boolean);
  let sheet1Data = null;
  try {
    sheet1Data = await fetchHfSheet1Export(hfIds.length > 0 ? hfIds.join(',') : undefined);
  } catch (err) {
    console.warn('Could not fetch dedicated Sheet1 backend export data, using local cohort data:', err.message);
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Cardio Registry GDMT Clinical Intelligence Engine';
  workbook.lastModifiedBy = 'Cardio Registry System';
  workbook.created = new Date();
  workbook.modified = new Date();

  // Create worksheets in exact visual order to keep Tab #1 as Key Points (6-sheet structure)
  const wsKeyPoints = workbook.addWorksheet('Key Points');
  const wsGdmtSummary = workbook.addWorksheet('GDMT Summary');
  const wsSheet1 = workbook.addWorksheet('Sheet1');
  const wsNotes = workbook.addWorksheet('Notes');
  const wsContraindications = workbook.addWorksheet('Contraindications');
  const wsCiFlags = workbook.addWorksheet('CI Flags');

  // 1. Build Sheet1 first to obtain exact rendered rows and columns
  const sheet1Rows = buildSheet1(workbook, patients, sheet1Data, wsSheet1);

  // 2. Build Notes (Methodology & Clinical Observations)
  wsNotes.columns = [
    { header: 'Section', key: 'section', width: 28 },
    { header: 'Clinical / Calculation Methodology Note', key: 'note', width: 92 }
  ];
  wsNotes.getRow(1).eachCell(c => {
    c.font = HEADER_FONT_WHITE;
    c.fill = HEADER_FILL_TEAL;
    c.border = BORDER_THIN;
  });
  [
    ['4-Pillar GDMT Framework', 'Adherence is evaluated across 4 guideline-directed pillars: Beta-Blocker, RAASi (ACEi/ARB/ARNI), MRA, and SGLT2 Inhibitor.'],
    ['Contraindication Parity', 'Contraindication flags (CI Flags tab) inspect vitals (SBP < 90, HR < 60), labs (K+ > 5.5, Creatinine > 2.5), clinical diagnosis text, and documented reason flags.'],
    ['Deviation Logic', 'A deviation occurs when a non-contraindicated pillar is omitted OR a contraindicated pillar is prescribed without clinical clearance.'],
    ['Cohort Filtering', 'All active exports exclude soft-deleted and draft records.']
  ].forEach(([section, note]) => {
    const r = wsNotes.addRow([section, note]);
    r.eachCell(c => { c.font = REF_FONT_REGULAR; c.border = BORDER_THIN; });
  });

  // 2. Build Contraindications reference rules
  buildContraindicationsSheet(workbook, wsContraindications);

  // 3. Build CI Flags using exact Sheet1 rows and obtain exact flag matrix
  const ciFlagsRows = buildCiFlagsSheet(workbook, patients, wsCiFlags, sheet1Rows);

  // 4. Synchronize Sheet1 contraindications, deviations and adherence with exact CI Flags
  syncSheet1Calculations(wsSheet1, sheet1Rows, ciFlagsRows);

  // 5. Build GDMT Summary
  buildGdmtSummarySheet(workbook, analytics, patients, wsGdmtSummary);

  // 6. Build Key Points using exact Sheet1 and CI Flags data so formula results match 100%
  buildKeyPointsSheet(workbook, analytics, patients, wsKeyPoints, sheet1Rows, ciFlagsRows);

  // Generate buffer and trigger browser download
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const now = new Date();
  const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  link.download = `HF_GDMT_Adherence_Audit_${dateStr}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
