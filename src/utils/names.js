// Splits "Mark Anthony Cruz" into first name "Mark Anthony" and last name "Cruz".
export function splitName(full = '') {
  const parts = String(full).trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return { firstName: parts[0] || '', lastName: '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}

export function joinName(firstName, lastName) {
  return `${firstName} ${lastName}`.trim().replace(/\s+/g, ' ');
}
