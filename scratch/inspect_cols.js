const ExcelJS = require('../backend/node_modules/exceljs');

async function inspectColumns() {
  const filePath = 'C:/Users/ADMIN/Downloads/TrioTree_HIS_Integration_Data_Mapping.xlsx';
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  workbook.worksheets.forEach((sheet, idx) => {
    if (sheet.rowCount === 0) return;
    console.log(`\n======================================================`);
    console.log(`SHEET [${idx + 1}]: "${sheet.name}"`);
    
    // Look for header row (usually row 1 to 5)
    for (let r = 1; r <= 7; r++) {
      const row = sheet.getRow(r);
      const cells = [];
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        let val = cell.value;
        if (val && typeof val === 'object') {
          if (val.text) val = val.text;
          else if (val.result) val = val.result;
          else if (val.richText) val = val.richText.map(t => t.text).join('');
        }
        cells.push(`C${colNumber}: "${val}"`);
      });
      if (cells.length > 0) {
        console.log(`  Row ${r} (${cells.length} cells): ${cells.slice(0, 8).join(' | ')}`);
      }
    }
  });
}

inspectColumns().catch(err => console.error(err));
