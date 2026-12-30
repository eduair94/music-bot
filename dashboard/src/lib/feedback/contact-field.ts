/**
 * The "Reply to" field of the feedback dialog: it starts with the email of the
 * signed-in account. `filled` is what we put there ourselves, and only that is
 * ever replaced: what the person typed stays, a field cleared by hand stays
 * empty, and the address of an account that signed out goes away.
 */
export interface ContactField {
  value: string;
  filled: string;
}

export const EMPTY_CONTACT: ContactField = { value: "", filled: "" };

export function withAccountEmail(field: ContactField, email: string | null | undefined): ContactField {
  const address = email ?? "";
  if (field.value !== field.filled || field.filled === address) return field;
  return { value: address, filled: address };
}
