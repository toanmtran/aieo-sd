/**
 * Utility helpers for encoding/decoding Yjs binary updates
 * as base64 strings so they can travel over Supabase Realtime Broadcast
 * (which uses JSON payloads) and be stored in Postgres TEXT columns.
 */

/** Encode a Yjs Uint8Array update to a base64 string. */
export function encodeUpdate(update: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < update.length; i++) binary += String.fromCharCode(update[i])
  return btoa(binary)
}

/** Decode a base64 string back to a Yjs Uint8Array update. */
export function decodeUpdate(b64: string): Uint8Array {
  const binary = atob(b64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}
