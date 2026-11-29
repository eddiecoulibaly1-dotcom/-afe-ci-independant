export const MAX_LOCAL_EVIDENCE_MANIFEST_BYTES = 64 * 1024;
export const MAX_LOCAL_EVIDENCE_EXPORT_BYTES = 10 * 1024 * 1024;
export function validateLocalCooVerifierFileBounds(manifestBytes: number, dataBytes: number): string[] {
  const errors:string[]=[];
  const maxManifest=64*1024,maxExport=10*1024*1024;
  if(!Number.isSafeInteger(manifestBytes)||manifestBytes<1)errors.push("Le manifeste doit être un fichier non vide.");
  else if(manifestBytes>maxManifest)errors.push("Le manifeste dépasse la limite de 64 KiB.");
  if(!Number.isSafeInteger(dataBytes)||dataBytes<1)errors.push("L’export doit être un fichier non vide.");
  else if(dataBytes>maxExport)errors.push("L’export dépasse la limite de 10 MiB.");
  return errors;
}
