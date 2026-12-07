/**
 * Single source of truth for the account password policy.
 *
 * Rules (identical for every role — admin, dealer, user, sub-user):
 *   - 6 to 15 characters
 *   - at least 1 uppercase letter
 *   - at least 1 digit
 *   - at least 1 symbol (any non-alphanumeric character)
 *
 * The backend validator is authoritative — every endpoint that sets or
 * changes a password MUST call validatePassword() before hashing. The
 * cloud-frontend mirrors these rules in src/utils/passwordPolicy.ts for
 * instant UX feedback; keep both in sync if the policy ever changes.
 */

export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 15;

export const PASSWORD_POLICY_TEXT =
  `Password must be ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters and include at least one uppercase letter, one number, and one symbol.`;

const HAS_UPPER = /[A-Z]/;
const HAS_DIGIT = /\d/;
// Symbol = anything that is not a letter or digit (covers !@#$%^&*()_+-=[]{}|;':",./<>?`~ etc.)
const HAS_SYMBOL = /[^A-Za-z0-9]/;

/**
 * Validate a plaintext password against the policy.
 * @returns null when valid, otherwise a human-readable error message.
 */
export const validatePassword = (password: unknown): string | null => {
  if (typeof password !== 'string' || password.length === 0) {
    return 'Password is required';
  }
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return `Password must be between ${PASSWORD_MIN_LENGTH} and ${PASSWORD_MAX_LENGTH} characters`;
  }
  if (!HAS_UPPER.test(password)) {
    return 'Password must include at least one uppercase letter';
  }
  if (!HAS_DIGIT.test(password)) {
    return 'Password must include at least one number';
  }
  if (!HAS_SYMBOL.test(password)) {
    return 'Password must include at least one symbol (e.g. ! @ # $ %)';
  }
  return null;
};
