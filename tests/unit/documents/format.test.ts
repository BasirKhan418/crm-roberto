/** M03/F5: document display helpers + the client-safe MIME fallback. */
import { describe, expect, it } from "vitest";

import { guessDocumentMimeType } from "@/lib/documents/constants";
import { fileKind, formatFileSize } from "@/lib/documents/format";

describe("formatFileSize", () => {
  it("uses localized units and one decimal", () => {
    expect(formatFileSize("en", 512)).toBe("512 B");
    expect(formatFileSize("en", 1536)).toBe("1.5 KB");
    expect(formatFileSize("fr", 1536)).toBe("1,5 Ko");
    expect(formatFileSize("en", 25 * 1024 * 1024)).toBe("25 MB");
    expect(formatFileSize("en", null)).toBe("");
    expect(formatFileSize("en", -1)).toBe("");
  });
});

describe("fileKind / guessDocumentMimeType", () => {
  it("maps MIME types and extensions to an icon family", () => {
    expect(fileKind("application/pdf")).toBe("pdf");
    expect(fileKind("image/png")).toBe("image");
    expect(fileKind("", "plan.DWG")).toBe("drawing");
    expect(fileKind("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe("sheet");
    expect(fileKind("application/zip")).toBe("archive");
    expect(fileKind("application/msword")).toBe("text");
    expect(fileKind(null)).toBe("other");
  });

  it("guesses missing browser types from the extension (DWG/DXF included)", () => {
    expect(guessDocumentMimeType("site.dwg")).toBe("image/vnd.dwg");
    expect(guessDocumentMimeType("site.DXF")).toBe("application/dxf");
    expect(guessDocumentMimeType("offer.pdf")).toBe("application/pdf");
    expect(guessDocumentMimeType("noext")).toBeNull();
  });
});
