/**
 * Decode local COO evidence files as strict UTF-8.
 * Invalid byte sequences are rejected instead of silently replaced, so the text
 * parsed for structural validation is a faithful decoding of the bytes hashed.
 */
export function decodeCooEvidenceUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Fichier UTF-8 invalide ou encodage non pris en charge.");
  }
}
