export const PASSWORD_RULES = [
  {
    key: 'minLength',
    label: 'At least 8 characters',
    test: (pwd) => pwd.length >= 8
  },
  {
    key: 'uppercase',
    label: 'At least 1 uppercase letter (A–Z)',
    test: (pwd) => /[A-Z]/.test(pwd)
  },
  {
    key: 'lowercase',
    label: 'At least 1 lowercase letter (a–z)',
    test: (pwd) => /[a-z]/.test(pwd)
  },
  {
    key: 'number',
    label: 'At least 1 numeric digit (0–9)',
    test: (pwd) => /[0-9]/.test(pwd)
  },
  {
    key: 'symbol',
    label: 'At least 1 symbol (e.g. @, #, $, !, %)',
    test: (pwd) => /[^A-Za-z0-9\s]/.test(pwd)
  }
];

export const PASSWORD_POLICY_MESSAGE =
  'Password must be at least 8 characters long and include at least one uppercase letter, one lowercase letter, one number, and one symbol.';

/**
 * Evaluates a password against all complexity rules.
 *
 * @param {string} password
 * @returns {{ isValid: boolean, checks: Record<string, boolean>, missing: string[], message: string }}
 */
export function validatePasswordStrength(password) {
  const value = typeof password === 'string' ? password : String(password || '');
  const checks = {};
  const missing = [];

  for (const rule of PASSWORD_RULES) {
    const passed = rule.test(value);
    checks[rule.key] = passed;
    if (!passed) {
      missing.push(rule.label);
    }
  }

  return {
    isValid: missing.length === 0,
    checks,
    missing,
    message: PASSWORD_POLICY_MESSAGE
  };
}
