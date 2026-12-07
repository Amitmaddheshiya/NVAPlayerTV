/**
 * Mirror of cloud-backend/src/utils/passwordPolicy.ts — keep in sync.
 * The backend validator is authoritative; this copy gives instant UX
 * feedback before the API call. Policy: 6-15 chars, 1 uppercase,
 * 1 number, 1 symbol — same for every role.
 */

export const PASSWORD_MIN_LENGTH = 6;
export const PASSWORD_MAX_LENGTH = 15;

export const PASSWORD_REQUIREMENTS =
  `Min ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} chars, 1 uppercase, 1 number, 1 symbol`;

const HAS_UPPER = /[A-Z]/;
const HAS_DIGIT = /\d/;
const HAS_SYMBOL = /[^A-Za-z0-9]/;

/** @returns null when valid, otherwise a human-readable error message. */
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
