/**
 * M04/F2: client-side preview helpers of a tender original (review screen). They locate a line in the original
 * with the SAME numbering as the extraction engines, so "View in original" highlights the right place:
 *  - CSV: records with the 1-based physical line where they start (lib/tenders/extract/csv.ts);
 *  - DOCX: mammoth's HTML, sanitized, with `data-line` on every block the DOCX engine counts (paragraphs, headings
 *    and list items with text, then every table row), in document order (lib/tenders/extract/docx.ts).
 */
import { decodeText, detectSeparator, parseCsv } from "@/lib/tenders/extract/csv";

export function parseCsvRecords(bytes: ArrayBuffer | Uint8Array): Array<{ line: number; cells: string[] }> {
  const text = decodeText(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  return parseCsv(text, detectSeparator(text));
}

/** 0 → A, 25 → Z, 26 → AA (spreadsheet column names). */
export function sheetColumnName(index: number): string {
  let name = "";
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

const ALLOWED_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "td", "th",
  "strong", "b", "em", "i", "u", "s", "sub", "sup", "br", "span", "blockquote",
]);
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "embed", "svg", "math", "template", "noscript", "link", "meta"]);
const ALLOWED_ATTRIBUTES = new Set(["colspan", "rowspan"]);
const TEXT_BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "li"]);

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Minimal DOM view (works with the browser DOMParser and in tests). */
type NodeLike = { nodeType: number; nodeName: string; textContent: string | null; childNodes: ArrayLike<NodeLike>; getAttribute?: (name: string) => string | null; attributes?: ArrayLike<{ name: string; value: string }> };

/**
 * Whitelist sanitizer: keeps text formatting and tables, drops every other element (scripts, links, images…) and
 * every attribute but colspan/rowspan. Numbers the blocks like the DOCX engine: a paragraph/heading/list item with
 * text is one line (its inner blocks are not counted again), a table counts one line per row.
 */
export function sanitizeOriginalHtml(html: string, parse: (html: string) => NodeLike = browserParse): string {
  const root = parse(html);
  let line = 0;

  function walk(node: NodeLike, insideBlock: boolean): string {
    if (node.nodeType === 3) return escapeText(node.textContent ?? "");
    if (node.nodeType !== 1) return "";
    const tag = node.nodeName.toLowerCase();
    if (DROP_WITH_CONTENT.has(tag)) return "";
    let lineAttribute = "";
    let childInside = insideBlock;
    if (!insideBlock && TEXT_BLOCKS.has(tag) && (node.textContent ?? "").replace(/\s+/g, " ").trim()) {
      line += 1;
      lineAttribute = ` data-line="${line}"`;
      childInside = true;
    } else if (tag === "tr" && !insideBlock) {
      line += 1;
      lineAttribute = ` data-line="${line}"`;
      childInside = true;
    } else if (tag === "table") {
      // Rows of a table are lines even inside nothing else; a table nested in a counted block is not re-counted.
      childInside = insideBlock;
    }
    const children = Array.from(node.childNodes).map((child) => walk(child, childInside)).join("");
    if (!ALLOWED_TAGS.has(tag)) return children;
    if (tag === "br") return "<br>";
    const attributes = Array.from(node.attributes ?? [])
      .filter((attribute) => ALLOWED_ATTRIBUTES.has(attribute.name.toLowerCase()) && /^\d{1,3}$/.test(attribute.value))
      .map((attribute) => ` ${attribute.name.toLowerCase()}="${attribute.value}"`)
      .join("");
    return `<${tag}${attributes}${lineAttribute}>${children}</${tag}>`;
  }

  return Array.from(root.childNodes).map((child) => walk(child, false)).join("");
}

function browserParse(html: string): NodeLike {
  return new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body as unknown as NodeLike;
}
