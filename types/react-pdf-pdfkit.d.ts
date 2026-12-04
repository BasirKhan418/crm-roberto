// KI-004 (M09): @react-pdf/pdfkit (a dependency of @react-pdf/renderer) ships no types. Only what
// lib/pdf/pdfkit-sync-deflate.ts uses: a document and its ref() (an instance of pdfkit's PDFReference).
declare module "@react-pdf/pdfkit" {
  export default class PDFDocument {
    constructor(options?: { autoFirstPage?: boolean; compress?: boolean });
    ref(data?: Record<string, unknown>): object;
  }
}
