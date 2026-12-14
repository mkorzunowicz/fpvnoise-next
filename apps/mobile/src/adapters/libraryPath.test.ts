import { describe, expect, it } from "vitest";
import { fromLibraryPath, toLibraryPath } from "./libraryPath";

const tree = "content://com.android.externalstorage.documents/tree/primary%3ADCIM";
const uri = `${tree}/document/primary%3ADCIM%2FPICT0260.MP4`;

describe("library paths for Android document URIs", () => {
  it("LIB-04: a picked video is named by its file name, in its folder", () => {
    const path = toLibraryPath(uri);
    expect(path.slice(path.lastIndexOf("/") + 1)).toBe("PICT0260.MP4");
    expect(path.slice(0, path.lastIndexOf("/"))).toBe(toLibraryPath(`${tree}/document/primary%3ADCIM%2FPICT0261.MP4`).replace(/\/PICT0261\.MP4$/, ""));
  });

  it("LIB-04: turns back into the URI Android gave", () => {
    expect(fromLibraryPath(toLibraryPath(uri))).toBe(uri);
  });

  it("LIB-04: leaves file URIs and names with spaces as they are", () => {
    const file = "file:///data/user/0/com.fpvnoise.app/files/18-08-10%2021_58_25.mp4";
    expect(fromLibraryPath(toLibraryPath(file))).toBe(file);
    const spaced = `${tree}/document/primary%3ADCIM%2F18-08-10%2021_58_25.mp4`;
    expect(toLibraryPath(spaced).endsWith("/18-08-10 21_58_25.mp4")).toBe(true);
    expect(fromLibraryPath(toLibraryPath(spaced))).toBe(spaced);
  });

  it("LIB-04: a video picked from the media list, whose id has no file name, is named by its display name", () => {
    const media = "content://com.android.providers.media.documents/document/video%3A1234";
    const path = toLibraryPath(media, "18-08-10 21_58_25.mp4");
    expect(path.slice(path.lastIndexOf("/") + 1)).toBe("18-08-10 21_58_25.mp4");
    expect(fromLibraryPath(path)).toBe(media);
  });
});
