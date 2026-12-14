/**
 * Android names a picked file by a document URI whose folder and name are one encoded id
 * (`…/document/primary%3ADCIM%2FPICT0260.MP4`). The library store and the core read a video's name
 * and folder from its path (LIB-04, LNK-01), so the store holds the id decoded
 * (`…/document/primary:DCIM/PICT0260.MP4`) and the adapters encode it again for Android. An id with
 * no file name in it (`video:1234`, from the media list) gets the display name after NAMED.
 */
const DOCUMENT = "/document/";
const NAMED = "#fpvnoise-name=/";

function splitDocument(uri: string): { head: string; id: string } | null {
  const at = uri.indexOf(DOCUMENT);
  if (!uri.startsWith("content://") || at < 0) return null;
  return { head: uri.slice(0, at + DOCUMENT.length), id: uri.slice(at + DOCUMENT.length) };
}

export function toLibraryPath(uri: string, displayName?: string): string {
  const doc = splitDocument(uri);
  if (!doc) return uri;
  const id = decodeURIComponent(doc.id);
  return doc.head + id + (!id.includes("/") && displayName ? NAMED + displayName : "");
}

export function fromLibraryPath(path: string): string {
  const doc = splitDocument(path);
  if (!doc) return path;
  const named = doc.id.lastIndexOf(NAMED);
  // Android's Uri.encode and encodeURIComponent leave the same characters unencoded
  return doc.head + encodeURIComponent(named < 0 ? doc.id : doc.id.slice(0, named));
}
