export const sourceBytes = 256 * 1024 * 1024;
export const documentBytes = 384 * 1024 * 1024; // Base64 plus JSON and runtime snapshots.

export function validBase64(value) {
  if (typeof value !== 'string' || value.length % 4) return false;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const invalid = value.search(/[^A-Za-z0-9+/]/);
  return padding ? invalid === value.length-padding : invalid === -1;
}

export function encodeResource(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  const parts = [];
  for (let i=0;i<bytes.length;i+=24576)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))));
  return parts.join('');
}

export function decodeResource(value) {
  if (!validBase64(value)) throw Object.assign(new Error('INVALID_RESOURCE_ENCODING'),{code:'INVALID_RESOURCE_ENCODING'});
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(value);
  const bytes = new Uint8Array(value.length/4*3-(value.endsWith('==')?2:value.endsWith('=')?1:0));
  for (let i=0;i<value.length;i+=32768) {
    const chunk=atob(value.slice(i,i+32768));
    for(let j=0;j<chunk.length;j++) bytes[i/4*3+j]=chunk.charCodeAt(j);
  }
  return bytes;
}
