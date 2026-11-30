const { getPool } = require('../backend/config/db');

(async () => {
  try {
    const pool = await getPool();
    const stemiCols = await pool.request().query(`
      SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_NAME = 'stemi_outcomes' AND COLUMN_NAME = 'death_date'
    `);
    console.log('stemi_outcomes death_date:', stemiCols.recordset);

    const nstemiCols = await pool.request().query(`
      SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_NAME = 'nstemi_outcomes' AND COLUMN_NAME = 'death_date'
    `);
    console.log('nstemi_outcomes death_date:', nstemiCols.recordset);
    process.exit(0);
  } catch (err) {
    console.error('DB Error:', err);
    process.exit(1);
  }
})();
