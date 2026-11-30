const http = require('http');

// Simple unit check of the date validation logic
function validateDeathDate(death, rawDeathDate) {
  let deathDate = null;
  if (death === 'Yes') {
    if (rawDeathDate) {
      const dDate = new Date(rawDeathDate);
      if (isNaN(dDate.getTime())) {
        return { valid: false, error: 'Invalid Date of Death provided.' };
      }
      const today = new Date();
      today.setHours(23, 59, 59, 999);
      if (dDate > today) {
        return { valid: false, error: 'Date of Death cannot be in the future.' };
      }
      deathDate = rawDeathDate;
    }
  }
  return { valid: true, deathDate };
}

console.log('--- Testing death_date validation logic ---');

// Future date: tomorrow
const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 1);
const tomorrowStr = tomorrow.toISOString().split('T')[0];

const futureRes = validateDeathDate('Yes', tomorrowStr);
console.log(`Future date (${tomorrowStr}) result:`, futureRes);
if (!futureRes.valid && futureRes.error.includes('future')) {
  console.log('✅ Future date correctly rejected!');
} else {
  console.error('❌ Future date was NOT rejected!');
  process.exit(1);
}

// Today date
const todayStr = new Date().toISOString().split('T')[0];
const todayRes = validateDeathDate('Yes', todayStr);
console.log(`Today date (${todayStr}) result:`, todayRes);
if (todayRes.valid && todayRes.deathDate === todayStr) {
  console.log('✅ Today date accepted!');
} else {
  console.error('❌ Today date was rejected!');
  process.exit(1);
}

// Past date
const pastRes = validateDeathDate('Yes', '2026-01-15');
console.log(`Past date (2026-01-15) result:`, pastRes);
if (pastRes.valid && pastRes.deathDate === '2026-01-15') {
  console.log('✅ Past date accepted!');
} else {
  console.error('❌ Past date was rejected!');
  process.exit(1);
}

// Death No -> clears date
const deathNoRes = validateDeathDate('No', '2026-01-15');
console.log(`Death No result:`, deathNoRes);
if (deathNoRes.valid && deathNoRes.deathDate === null) {
  console.log('✅ Death No ignores/clears death_date!');
} else {
  console.error('❌ Death No did not clear date!');
  process.exit(1);
}

console.log('All validation checks passed!');
process.exit(0);
