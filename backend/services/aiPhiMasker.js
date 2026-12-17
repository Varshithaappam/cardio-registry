/**
 * Zero-PHI Masking & Unmasking utility for AI Clinical Assistant.
 * Ensures patient names, MR numbers, UHIDs, and phone numbers are never sent raw to Gemini.
 */

function createMasker() {
  const valueToToken = new Map();
  const tokenToValue = new Map();
  const counters = { PATIENT: 0, MR: 0, UHID: 0, PHONE: 0 };

  function register(type, rawVal) {
    if (rawVal === null || rawVal === undefined) return rawVal;
    const str = String(rawVal).trim();
    if (!str) return rawVal;
    const key = `${type}:${str.toLowerCase()}`;
    if (valueToToken.has(key)) return valueToToken.get(key);
    counters[type] = (counters[type] || 0) + 1;
    const token = `{{${type}_${counters[type]}}}`;
    valueToToken.set(key, token);
    tokenToValue.set(token, str);
    return token;
  }

  function maskPrompt(text, activePatient = null) {
    let out = String(text || '');
    if (activePatient?.patient_name) {
      const tok = register('PATIENT', activePatient.patient_name);
      const esc = activePatient.patient_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(esc, 'gi'), tok);
    }
    if (activePatient?.mr_no) {
      const tok = register('MR', activePatient.mr_no);
      const esc = String(activePatient.mr_no).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(esc, 'gi'), tok);
    }
    // Mask MR numbers (e.g. MR00011, MR-1234)
    out = out.replace(/\bMR[-_]?\d{3,10}\b/gi, (m) => register('MR', m));
    // Mask UHIDs (e.g. UHID12345)
    out = out.replace(/\bUHID[-_]?\d{3,12}\b/gi, (m) => register('UHID', m));
    // Mask 10-digit phone numbers
    out = out.replace(/\b[6-9]\d{9}\b/g, (m) => register('PHONE', m));
    return out;
  }

  function maskRows(rows = []) {
    if (!Array.isArray(rows)) return [];
    const phiCols = {
      patient_name: 'PATIENT',
      name: 'PATIENT',
      mr_no: 'MR',
      uhid: 'UHID',
      mobile_no: 'PHONE',
      phone: 'PHONE',
      contact_phone: 'PHONE'
    };
    return rows.map((row) => {
      const copy = { ...row };
      for (const [col, val] of Object.entries(copy)) {
        const lower = col.toLowerCase();
        if (phiCols[lower] && val !== null && val !== undefined && String(val).trim() !== '') {
          copy[col] = register(phiCols[lower], val);
        }
      }
      return copy;
    });
  }

  function unmaskText(text) {
    let out = String(text || '');
    for (const [token, val] of tokenToValue.entries()) {
      out = out.split(token).join(val);
    }
    if (tokenToValue.has('{{PATIENT_1}}')) {
      out = out.split('{{PATIENT_X}}').join(tokenToValue.get('{{PATIENT_1}}'));
    }
    if (tokenToValue.has('{{MR_1}}')) {
      out = out.split('{{MR_X}}').join(tokenToValue.get('{{MR_1}}'));
    }
    if (tokenToValue.has('{{PHONE_1}}')) {
      out = out.split('{{PHONE_X}}').join(tokenToValue.get('{{PHONE_1}}'));
    }
    return out;
  }

  return { register, maskPrompt, maskRows, unmaskText };
}

module.exports = { createMasker };
