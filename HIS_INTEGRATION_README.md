# Hospital Information System (HIS) Integration & Data Mapping Guide
### Master Specification for Cardiovascular Disease Registries (Heart Failure, STEMI & NSTEMI)
**Document Version:** 1.0  
**Companion File:** `TrioTree_HIS_Integration_Data_Mapping.xlsx`  
**Target Audience:** Hospital IT Teams, HIS/EHR Integration Engineers, EMR Vendors, Clinical Informatics & Registry Coordinators

---

## 1. Executive Summary & Purpose

This document serves as the implementation and onboarding guide for partner hospitals integrating their **Hospital Information System (HIS / EMR / EHR)** with the **Cardiovascular Disease Registry Platform**.

The companion workbook, **`TrioTree_HIS_Integration_Data_Mapping.xlsx`**, defines the exact data dictionary, entity linkages, validation rules, mandatory constraints, and accepted values across all inpatient admissions, acute procedural workflows, and post-discharge longitudinal follow-ups.

By following this specification, participating hospitals can:
1. **Automate data extraction** directly from hospital databases (SQL, HL7, FHIR, REST APIs, or batch pipelines).
2. **Prevent submission errors** by strictly adhering to the schema's accepted values, formats, and ranges.
3. **Establish seamless patient linkage** across multiple encounters using standardized identifiers (`UHID`, `MR Number`, `IP Number`, `ABHA`, and `Aadhaar`).
4. **Participate in benchmarking analytics**, Guideline-Directed Medical Therapy (GDMT) adherence scoring, door-to-balloon quality metrics, and clinical audits.

---

## 2. Workbook Architecture & Sheet Breakdown

The Excel mapping specification consists of **7 operational sheets** organized into three clinical tiers:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   TIER 1: MASTER PATIENT IDENTITY                     │
│                  Sheet 1: [patient registration]                       │
│  (Demographics, National IDs: ABHA/Aadhaar, Contact, Baseline Comorbidities) │
└────────────────────────────────────┬───────────────────────────────────┘
                                     │ Linked by UHID / MR Number / Patient ID
                                     ▼
┌────────────────────────────────────────────────────────────────────────┐
│                   TIER 2: ACUTE & INPATIENT REGISTRIES                 │
├─────────────────────┬──────────────────────────┬───────────────────────┤
│    Sheet 2: [hf]    │    Sheet 3: [stemi]      │   Sheet 4: [nstemi]   │
│   (Heart Failure)   │ (Transmural STEMI ACS)   │ (Non-Transmural ACS)  │
│  - Presentation     │ - D2B / D2N Reperfusion  │ - Early Invasive Eval │
│  - Echo / Lab Tests │ - Angiography & Culprit  │ - TIMI Risk Scores    │
│  - 4 GDMT Pillars   │ - Stents & Procedural    │ - Medical Management  │
│  - Contraindications│ - ACS Discharge Meds     │ - Discharge Meds      │
│  - In-Hospital Cost │ - Inpatient Billing Cost │ - Inpatient Billing   │
└─────────────────────┴────────────┬─────────────┴───────────┬───────────┘
                                   │                         │
                                   │ Linked by IP Number / ACS Number / Visit ID
                                   ▼                         ▼
┌────────────────────────────────────────────────────────────────────────┐
│               TIER 3: LONGITUDINAL POST-DISCHARGE AUDIT                │
├─────────────────────────┬─────────────────────────┬────────────────────┤
│ Sheet 5: [hf follow up] │ Sheet 6: [stemi followup]│ Sheet 7: [nstemi]  │
│ (1M, 3M, 6M, 12M Calls) │ (1M, 6M, 12M Outpatient)│ (Post-ACS Followup)│
│ - Survival & Vitality   │ - MACE & Re-MI Events   │ - Angina Recurrence│
│ - Re-Hospitalizations   │ - Stent Thrombosis / CVA│ - Secondary Prev.  │
│ - Drug Compliance       │ - Secondary Prevention  │ - Safety Endpoints │
└─────────────────────────┴─────────────────────────┴────────────────────┘
```

### Detailed Sheet Directory

| Sheet # | Sheet Name | Scope & Purpose | Total Rows | Primary Link Keys |
| :---: | :--- | :--- | :---: | :--- |
| **1** | `patient registration` | Master demographic index, national identifiers, residential address, baseline comorbidities, and global vitality status. | 36 | `MR Number`, `UHID`, `Aadhaar`, `ABHA` |
| **2** | `hf` | Inpatient and outpatient Heart Failure admissions, NYHA class, echocardiography, lab panels, GDMT drug regimens, contraindication reasons, and clinical endpoints. | 523 | `Visit ID`, `HF ID`, `MR Number`, `UHID` |
| **3** | `stemi` | STEMI encounters, symptom onset, Door-to-Balloon/Door-to-Needle times, PAMI vs Thrombolysis, culprit vessel, TIMI flow, inpatient cost, and discharge meds. | 288 | `IP Number`, `ACS Number` |
| **4** | `nstemi` | NSTEMI encounters, anginal episodes, ST deviation, biomarkers, TIMI risk stratification, PCI/CABG details, and discharge regimens. | 292 | `IP Number`, `ACS Number` |
| **5** | `hf follow up form ` | Post-discharge telephone & OPD follow-up protocols (1-Month, 3-Month, 6-Month, 12-Month) monitoring symptoms, functional class, and readmissions. | 101 | `Reg Patient ID`, `UHID`, `Care MR Number` |
| **6** | `stemi followup form`| Longitudinal follow-up assessments post-STEMI tracking mortality, recurrent MI, stroke, stent patency, and antiplatelet adherence. | 72 | `IP Number`, `ACS Number`, `Followup Date` |
| **7** | `nstemi followup` | Longitudinal follow-up assessments post-NSTEMI tracking secondary prevention medications, angina status, and re-hospitalizations. | 72 | `IP Number`, `ACS Number`, `Followup Date` |

---

## 3. How to Read and Interpret the 3 Mapping Columns

Every sheet in the workbook is standardized into **3 functional columns**:

| Column | Header | What Hospital IT Needs to Know |
| :---: | :--- | :--- |
| **Col 1** | **`Field Display Name / Description`** | The human-readable clinical label as seen in registry UI forms and clinician entry screens. |
| **Col 2** | **`Mandatory / Classification`** | The business rule, constraint level, and data dependency governing the field. |
| **Col 3** | **`Accepted Values / Format / Units`** | The exact allowable values, data type, numeric range, regex format, or pipe-separated enumeration (`A \| B \| C`). |

---

## 4. Classification & Constraint Rules (Column 2)

Each field in Column 2 is categorized under a strict data governance classification. Hospital integration pipelines must enforce these constraints:

### 1. `Mandatory (Required)`
* **Rule:** Non-nullable. The payload **must** contain a valid, non-empty value.
* **Examples:** `Patient Full Name`, `Date of Birth`, `Gender`, `MR Number`, `Admission Date`, `Master Patient Vital Status`.
* **Action:** Submissions without these fields will trigger HTTP 400 rejection.

### 2. `Mandatory (Encounter Link Key)` / `Mandatory (Patient FK Link)`
* **Rule:** Identifier keys used by the integration engine to match visits and follow-ups to the correct master patient.
* **Examples:** `UHID`, `Care MR Number`, `IP Number`, `Visit ID`, `ACS Number`.
* **Action:** Must match the hospital's primary EMR encounter/visit identifier.

### 3. `Conditional (...)`
* **Rule:** Required only when a prerequisite condition or parent checkbox/field is met.
* **Examples:**
  * `Date of Death`: Required only if `Master Patient Vital Status = 'DECEASED'`.
  * `Diabetes Control Mode`: Required only if `Diabetes Mellitus = 'Yes'`.
  * `Active Dialysis Status`: Required only if `Renal Failure / CKD = 'Yes'`.
  * `Discharge Date`: Required upon formal inpatient discharge (must be $\ge$ `Admission Date`).
  * `Door to Balloon Time`: Required if reperfusion strategy is `PAMI` or `PCI`.
  * `GDMT Non-Prescription Reason`: Required if a GDMT drug class is omitted.

### 4. `Optional / Clinical Entry`
* **Rule:** Clinical observation or diagnostic finding. If performed or available in the HIS, it must be provided; if not performed, leave as `null` or `'Unknown'`.
* **Examples:** `Caregiver Name`, `Ejection Fraction (EF %)`, `Serum Creatinine`, `BNP / NT-proBNP`, `Culprit Vessel Segment`.

### 5. `Auto-Generated / System Key` or `Derived / Score (Auto-Calculated)`
* **Rule:** System-maintained keys or mathematical scores calculated automatically by the registry engine.
* **Examples:** `ACS Number` (`ACS.xxxx`), `TIMI Total Score` (0–16 for STEMI, 0–21 for NSTEMI), `Age` (derived from DOB), `Length of Stay` (discharge date minus admission date).
* **Action:** External systems can supply these if already computed, or the registry engine will derive them dynamically.

---

## 5. Standardized Data Formats & Accepted Values (Column 3)

Hospital ETL and integration engines must conform strictly to the following formatting standards:

### A. Temporal & Date Formats
* **Standard:** ISO-8601 Calendar Date: `YYYY-MM-DD` (e.g., `2026-05-14`).
* **Time Format (where applicable):** 24-hour military format `HH:MM` or ISO timestamp `YYYY-MM-DDTHH:MM:SS`.
* **Chronological Validation:**
  $$\text{Date of Birth} \le \text{Admission Date} \le \text{Discharge Date} \le \text{Follow-up Date}$$
  $$\text{Admission Date} \le \text{Date of Death}$$

### B. Standardized Enums & Code Sets
When Column 3 lists pipe-separated values (`Option A | Option B | Option C`), the incoming HIS value must match one of the exact string options (case-insensitive mapping is performed, but exact string matching is preferred):

* **Gender:** `Male | Female | Other`
* **Blood Group:** `A+ | A- | B+ | B- | AB+ | AB- | O+ | O- | Unknown`
* **Binary Clinical Flags:** `Yes | No | Unknown` (or integer `1` / `0`)
* **Patient Vital Status:** `ACTIVE | INACTIVE | DECEASED`
* **Visit Type:** `Inpatient | Outpatient | Home`
* **Admission Type:** `Admission | Readmission`
* **Insurance / Payer Mode:** `Direct Cash / Self-Pay | Private Insurance | Government Reimbursement | Arogyasree Scheme | Unknown`
* **Diabetes Control Mode:** `None (Uncontrolled) | Dietary Control Only | Oral Hypoglycemics (OHA) | Insulin Therapy | Unknown`
* **Dialysis Status:** `Under Dialysis | No Dialysis | Unknown`
* **Reperfusion Strategy:** `PAMI | Thrombolysis | Conservative | None`
* **TIMI Flow Grades:** `Grade 0 | Grade 1 | Grade 2 | Grade 3`
* **Follow-up Modality:** `Telephonic follow-up | Physical Visit | OPD Visit`

### C. Patient Identifiers & National IDs
* **Hospital MR Number:** Standard hospital record string (e.g. `DDH.12345` or hospital-specific alphanumeric).
* **UHID (Unique Hospital Identifier):** Enterprise patient identifier (e.g. `DDCH.12345`).
* **Aadhaar Number:** Exactly **12 numeric digits** (masked or encrypted in transit; no spaces or hyphens).
* **ABHA Number:** Exactly **14 numeric digits**, formatted as `XX-XXXX-XXXX-XXXX`.
* **ABHA Address (PHR Handle):** `username@consent_manager` (e.g., `patient123@abdm`), with 8–18 character username.
* **Phone Numbers:** **10 numeric digits** (standard Indian mobile format without `+91` prefix).

### D. Clinical Measurements & Unit Standards
* **Systolic & Diastolic Blood Pressure:** Integer in `mmHg` (Range: SBP 40–280, DBP 20–160).
* **Heart Rate / Pulse:** Integer in `beats per minute (bpm)` (Range: 20–250).
* **Left Ventricular Ejection Fraction (LVEF):** Percentage integer `10% – 80%`.
* **Serum Creatinine:** Decimal in `mg/dL` (e.g. `1.2`).
* **Serum Potassium ($K^+$):** Decimal in `mEq/L` or `mmol/L` (e.g. `4.5`).
* **Hemoglobin ($Hb$):** Decimal in `g/dL` (e.g. `12.4`).
* **Door-to-Balloon / Door-to-Needle Times:** Integer duration in `minutes` (Clinical Benchmark: D2B $\le 90$ min, D2N $\le 30$ min).
* **Inpatient Billed Amounts / Healthcare Costs:** Currency in Indian Rupees (`INR`), non-negative numeric (e.g. `185000.00`).

---

## 6. Entity Relationship & Linking Logic

To ensure patient records merge accurately across departments and longitudinal encounters without orphan records, partner hospitals must map foreign keys according to this hierarchy:

```
[Master Patient Demographics]
    │  PK: reg_patient_id / MR Number / UHID
    │
    ├───► [Heart Failure Admission]
    │         PK: hf_id
    │         FK: reg_patient_id (Links to Demographics)
    │         Key: Visit ID (Encounter Identifier)
    │         └───► [HF Follow-Up Records]
    │                   FK: reg_patient_id, UHID, Care MR Number
    │                   Interval: 1M, 3M, 6M, 12M
    │
    ├───► [STEMI Registry Encounter]
    │         PK: stemi_id
    │         FK: reg_patient_id (Links to Demographics)
    │         Key: IP Number + ACS Number (Encounter Identifiers)
    │         └───► [STEMI Follow-Up Records]
    │                   FK: IP Number + ACS Number
    │                   Interval: 1st, 2nd, 3rd, 4th Follow-up
    │
    └───► [NSTEMI Registry Encounter]
              PK: nstemi_id
              FK: reg_patient_id (Links to Demographics)
              Key: IP Number + ACS Number (Encounter Identifiers)
              └───► [NSTEMI Follow-Up Records]
                        FK: IP Number + ACS Number
                        Interval: 1st, 2nd, 3rd, 4th Follow-up
```

### De-Duplication & Master Patient Index (MPI) Matching
When an admission is received, the registry engine runs an automated Identity Resolution Engine matching:
1. **Tier 1:** Exact Match on `Aadhaar` OR `ABHA Number`.
2. **Tier 2:** Exact Match on `UHID` OR `MR Number`.
3. **Tier 3:** Probabilistic Match on `Patient Full Name` + `Phone Number` + `Date of Birth / Gender`.

---

## 7. Data Quality & Pre-Integration Checklist

Before pushing data from your hospital HIS into the registry staging tables or API endpoints, verify the following:

- [ ] **No Artificial Default Values:** Do not send pre-selected default values (e.g. defaulting all patients to `Non-Smoker`, `No Comorbidities`, or `BP 120/80`). Missing observations must be transmitted as `null` or `'Unknown'`.
- [ ] **Strict Linkage Keys:** Ensure every inpatient clinical record (`hf`, `stemi`, `nstemi`) contains either an `MR Number`, `UHID`, or `IP Number` that resolves to a registered patient in Sheet 1.
- [ ] **GDMT Regimen Audit:** For Heart Failure patients with reduced EF ($LVEF < 40\%$), if any of the 4 GDMT pillars (Beta-blocker, ACEi/ARB/ARNI, MRA, SGLT2i) are omitted, provide the documented clinical contraindication (e.g. `Hypotension`, `Hyperkalemia`, `Renal Impairment`, `Bradycardia`).
- [ ] **Follow-up Protocol Timing:** Scheduled follow-up calls should trigger at protocol intervals:
  * **1st Follow-up:** 30 Days post-discharge ($\pm 7$ days).
  * **2nd Follow-up:** 90 Days post-discharge ($\pm 14$ days).
  * **3rd Follow-up:** 180 Days post-discharge ($\pm 21$ days).
  * **4th Follow-up:** 365 Days post-discharge ($\pm 30$ days).
- [ ] **Mortality Endpoints:** If a patient passes away in the hospital, set `Master Patient Vital Status = 'DECEASED'`, provide `Date of Death`, and flag `In-Hospital Death = 'Yes'`.

---

## 8. Integration Technical Support & Contact

For technical questions regarding schema interpretation, custom HIS field mapping, API endpoints, or SFTP batch file submissions, please contact the Central Registry Clinical Informatics & Integration Team:

* **Registry Technical Team:** InOrder Disease Registry Project
* **Integration Support:** `varshitha.appam@inorder.in`
* **Platform Documentation:** [Cardiovascular Disease Registry Architecture & User Guide](file:///c:/Users/ADMIN/Desktop/projects/cardio-registry/)

---
*© Cardio Disease Registry Platform. All rights reserved. Confidential & Proprietary for Partner Hospitals.*
