/**
 * M04/F2: client-side preview of a tender original. "View in original" must land on the same block / CSV line as
 * the extraction engines number them, the DOCX HTML is whitelisted, and the vendored pdf.js worker stays the
 * installed version (M04-D31).
 */
import { createHash } from "crypto";
import { readFileSync } from "fs";
import path from "path";

import mammoth from "mammoth";
import { describe, expect, it } from "vitest";

import { htmlBlocks } from "@/lib/tenders/extract/docx";
import { parseCsv, detectSeparator, decodeText } from "@/lib/tenders/extract/csv";
import { parseCsvRecords, sanitizeOriginalHtml, sheetColumnName } from "@/lib/tenders/original-preview";

type TestNode = { nodeType: number; nodeName: string; textContent: string | null; childNodes: TestNode[]; attributes?: Array<{ name: string; value: string }> };

const VOID = new Set(["br", "img", "hr", "meta", "link", "input"]);

/** Tiny HTML tree builder for well-formed HTML (mammoth's output and the hand-written cases below). */
function parseHtml(html: string): TestNode {
  const root: TestNode = { nodeType: 1, nodeName: "BODY", textContent: "", childNodes: [] };
  const stack: TestNode[] = [root];
  const pattern = /<(\/?)([a-zA-Z0-9]+)([^>]*?)(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const parent = stack[stack.length - 1];
    if (match[5] !== undefined) {
      const text = match[5].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
      parent.childNodes.push({ nodeType: 3, nodeName: "#text", textContent: text, childNodes: [] });
      continue;
    }
    const tag = match[2].toLowerCase();
    if (match[1]) {
      while (stack.length > 1 && stack.pop()!.nodeName.toLowerCase() !== tag) {
        /* close up to the matching tag */
      }
      continue;
    }
    const attributes = [...match[3].matchAll(/([a-zA-Z-]+)="([^"]*)"/g)].map((attribute) => ({ name: attribute[1], value: attribute[2] }));
    const node: TestNode = { nodeType: 1, nodeName: tag.toUpperCase(), textContent: "", childNodes: [], attributes };
    parent.childNodes.push(node);
    if (!match[4] && !VOID.has(tag)) stack.push(node);
  }
  const fill = (node: TestNode): string => {
    if (node.nodeType === 3) return node.textContent ?? "";
    node.textContent = node.childNodes.map(fill).join("");
    return node.textContent;
  };
  fill(root);
  return root;
}

const lines = (html: string) => [...html.matchAll(/data-line="(\d+)"/g)].map((match) => Number(match[1]));

describe("sanitizeOriginalHtml", () => {
  it("keeps formatting and tables, drops scripts, links, images and attributes", () => {
    const html = sanitizeOriginalHtml(
      '<h1 onclick="x()">Lot 1</h1><p>Texte <strong>gras</strong> <a href="javascript:alert(1)">lien</a><img src="x" onerror="y"></p><script>alert(1)</script><table><tr><td colspan="2" style="color:red">A</td></tr></table>',
      parseHtml
    );
    expect(html).toBe('<h1 data-line="1">Lot 1</h1><p data-line="2">Texte <strong>gras</strong> lien</p><table><tr data-line="3"><td colspan="2">A</td></tr></table>');
  });

  it("escapes text and refuses odd attribute values", () => {
    expect(sanitizeOriginalHtml('<p>a &lt;b&gt; &amp; c</p><table><tr><td rowspan="x">1</td></tr></table>', parseHtml)).toBe(
      '<p data-line="1">a &lt;b&gt; &amp; c</p><table><tr data-line="2"><td>1</td></tr></table>'
    );
  });

  it("does not count empty paragraphs nor blocks nested in a counted block", () => {
    const html = sanitizeOriginalHtml("<p> </p><ul><li><p>one</p></li><li>two</li></ul><p>three</p>", parseHtml);
    expect(lines(html)).toEqual([1, 2, 3]);
    expect(html).toContain('<li data-line="1"><p>one</p></li>');
  });

  it("numbers the blocks of the DOCX fixture exactly like the DOCX engine", async () => {
    const bytes = readFileSync(path.join(process.cwd(), "tests/fixtures/tenders/bordereau.docx"));
    const { value } = await mammoth.convertToHtml({ buffer: bytes });
    const engineLines = htmlBlocks(value).reduce((count, block) => count + (block.kind === "text" ? 1 : block.rows.length), 0);
    const numbered = lines(sanitizeOriginalHtml(value, parseHtml));
    expect(engineLines).toBeGreaterThan(5);
    expect(numbered).toEqual(Array.from({ length: engineLines }, (_, index) => index + 1));
  });
});

describe("CSV preview", () => {
  it("uses the CSV engine's separator detection and 1-based start lines (quoted line breaks included)", () => {
    const text = 'N°;Désignation;U;Qté\n1;"Béton\nde propreté";m3;2,5\n2;Coffrage;m2;10\n';
    const records = parseCsvRecords(new TextEncoder().encode(text));
    expect(records.map((record) => record.line)).toEqual([1, 2, 4]);
    expect(records[1].cells).toEqual(["1", "Béton\nde propreté", "m3", "2,5"]);
    expect(records).toEqual(parseCsv(decodeText(new TextEncoder().encode(text)), detectSeparator(text)));
  });

  it("reads Windows-1252 files like the engine (latin1 fallback)", () => {
    const latin1 = Uint8Array.from([0x31, 0x3b, 0x44, 0xe9, 0x6d, 0x6f, 0x6c, 0x69, 0x74, 0x69, 0x6f, 0x6e]);
    expect(parseCsvRecords(latin1)[0].cells).toEqual(["1", "Démolition"]);
  });
});

it.each([
  [0, "A"],
  [25, "Z"],
  [26, "AA"],
  [701, "ZZ"],
  [702, "AAA"],
])("column %i is %s", (index, name) => {
  expect(sheetColumnName(index)).toBe(name);
});

it("the vendored pdf.js worker is the installed pdfjs-dist worker (M04-D31)", () => {
  const hash = (file: string) => createHash("sha256").update(readFileSync(path.join(process.cwd(), file))).digest("hex");
  expect(hash("public/vendor/pdf.worker.min.mjs")).toBe(hash("node_modules/pdfjs-dist/build/pdf.worker.min.mjs"));
});
