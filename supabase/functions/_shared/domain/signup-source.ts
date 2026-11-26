/** Public campaign slug syntax shared by the browser and the authenticated command boundary. */
export function validSignupSourceCode(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 40) return false;
  return /^[a-z0-9]+(?:-[a-z0-9]+)*/.exec(value)?.[0] === value;
}
