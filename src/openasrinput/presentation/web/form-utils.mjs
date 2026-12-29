// Non-secret local record IDs also work on remote HTTP settings pages.
export function recordId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

export function origin(url) {
  try {
    const address = new URL(url);
    if (/^https?:$/.test(address.protocol) && !address.username && !address.password)
      return address.origin;
  } catch { /* An address may be incomplete while typing. */ }
  return '';
}
