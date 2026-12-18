// Share codes are the share id (sid). They are generated and stored lowercase
// and shown uppercase; the alphabet leaves out o/0, i/l/1 and u, so the
// uppercase form has no look-alike characters.
export const SID_ALPHABET = 'abcdefghjkmnpqrstvwxyz23456789';
export const SID_LENGTH = 7;

// Pulls a share code out of pasted text: a bare code, or a full share link
// (the last path segment, without query, hash or trailing slash).
export function extractCode(text) {
  const segment = String(text || '').trim()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .split('/')
    .pop();
  return segment.replace(/[^a-z0-9]/gi, '');
}
