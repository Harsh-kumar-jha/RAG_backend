import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { PDFLoader } from "@langchain/community/document_loaders/fs/pdf";
import { Document } from "@langchain/core/documents";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import mammoth from "mammoth";
import XLSX from "xlsx";
import { execFile } from "child_process";
import { promisify } from "util";
import { config } from "../config/config";
import { logger } from "../config";
import { extractTextWithPuterOcr } from "./puter-ocr.client";

const execFileAsync = promisify(execFile);

const normalizeExtractedText = (text: string): string => {
  return text
    .replace(/\u00ad/g, "")
    .replace(/([A-Za-z])-\s*\n\s*([A-Za-z])/g, "$1$2")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

export interface ChunkedDocument {
  content: string;
  pageNumber?: number;
  sheetName?: string;
  rowNumber?: number;
  chunkIndex: number;
  totalChunks: number;
  metadata?: Record<string, any>;
}

const convertDocToDocx = async (filePath: string): Promise<string> => {
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "customs-doc-"));

  try {
    await execFileAsync("soffice", [
      "--headless",
      "--convert-to",
      "docx",
      "--outdir",
      outputDir,
      filePath,
    ], { timeout: 60000 });
  } catch (error: any) {
    throw new Error(
      `DOC conversion requires LibreOffice/soffice in PATH. Conversion failed: ${ error.message }`
    );
  }

  const converted = path.join(outputDir, `${ path.basename(filePath, path.extname(filePath)) }.docx`);
  if (!fs.existsSync(converted)) {
    throw new Error("DOC conversion did not produce a DOCX file");
  }

  return converted;
};

const spreadsheetToDocuments = (filePath: string): Document[] => {
  const workbook = XLSX.readFile(filePath, { cellDates: true });
  const docs: Document[] = [];

  for (const sheetName of workbook.SheetNames) {
    const worksheet = workbook.Sheets[sheetName];
    if (!worksheet) continue;

    const rows = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, {
      defval: "",
      raw: false,
    });

    rows.forEach((row, index) => {
      const rowText = Object.entries(row)
        .filter(([, value]) => String(value).trim())
        .map(([key, value]) => `${ key }: ${ String(value).trim() }`)
        .join(" | ");

      if (!rowText) return;

      docs.push(new Document({
        pageContent: rowText,
        metadata: {
          source: filePath,
          page: 1,
          sheetName,
          rowNumber: index + 2,
        },
      }));
    });
  }

  return docs.length
    ? docs
    : [new Document({ pageContent: "", metadata: { source: filePath, page: 1 } })];
};

// ─── Extract Raw Text ─────────────────────────────────────────────────────────

export const extractTextFromFile = async (
  filePath: string,
  mimeType: string
): Promise<Document[]> => {
  const ext = path.extname(filePath).toLowerCase();

  try {
    const ocrDocuments = await extractTextWithPuterOcr(filePath, mimeType);
    if (ocrDocuments?.length) {
      logger.debug(`Puter OCR extracted ${ ocrDocuments.length } document(s) from ${ path.basename(filePath) }`);
      return ocrDocuments;
    }

    if (config.ocr.enabled && !config.ocr.fallbackToLocalExtraction) {
      throw new Error("OCR did not return text and OCR_FALLBACK_TO_LOCAL is disabled");
    }

    if (ext === ".pdf" || mimeType === "application/pdf") {
      const loader = new PDFLoader(filePath, { splitPages: true });
      return await loader.load();
    }

    if (ext === ".docx" || mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
      const result = await mammoth.extractRawText({ path: filePath });
      return [new Document({ pageContent: normalizeExtractedText(result.value), metadata: { source: filePath, page: 1 } })];
    }

    if (ext === ".doc" || mimeType === "application/msword") {
      const convertedPath = await convertDocToDocx(filePath);
      const result = await mammoth.extractRawText({ path: convertedPath });
      return [new Document({ pageContent: normalizeExtractedText(result.value), metadata: { source: filePath, page: 1 } })];
    }

    if (
      ext === ".csv" ||
      ext === ".xls" ||
      ext === ".xlsx" ||
      mimeType === "text/csv" ||
      mimeType === "application/vnd.ms-excel" ||
      mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ) {
      return spreadsheetToDocuments(filePath);
    }

    if (ext === ".txt" || ext === ".md" || mimeType?.startsWith("text/")) {
      const text = normalizeExtractedText(fs.readFileSync(filePath, "utf-8"));
      return [new Document({ pageContent: text, metadata: { source: filePath, page: 1 } })];
    }

    throw new Error(`Unsupported file type: ${ ext }`);
  } catch (error: any) {
    logger.error(`Text extraction failed for ${ filePath }:`, error.message);
    throw error;
  }
};

// ─── Chunk Documents ──────────────────────────────────────────────────────────

export const chunkDocuments = async (
  docs: Document[]
): Promise<ChunkedDocument[]> => {
  const splitter = new RecursiveCharacterTextSplitter({
    chunkSize: config.rag.chunkSize,
    chunkOverlap: config.rag.chunkOverlap,
    separators: ["\n\n", "\n", ". ", " ", ""],
  });

  const normalizedDocs = docs
    .map((doc) => new Document({
      pageContent: normalizeExtractedText(doc.pageContent || ""),
      metadata: doc.metadata,
    }))
    .filter((doc) => doc.pageContent.length > 0);

  const splitDocs = await splitter.splitDocuments(normalizedDocs);

  return splitDocs.map((doc, index) => ({
    content: doc.pageContent.trim(),
    pageNumber: doc.metadata?.loc?.pageNumber ?? doc.metadata?.page ?? undefined,
    sheetName: doc.metadata?.sheetName,
    rowNumber: doc.metadata?.rowNumber,
    chunkIndex: index,
    totalChunks: splitDocs.length,
    metadata: doc.metadata,
  }));
};

// ─── Single Convenience Function ──────────────────────────────────────────────

export const extractAndChunk = async (
  filePath: string,
  mimeType: string
): Promise<ChunkedDocument[]> => {
  const docs = await extractTextFromFile(filePath, mimeType);
  const chunks = await chunkDocuments(docs);
  logger.debug(`Extracted ${ docs.length } pages, produced ${ chunks.length } chunks from ${ path.basename(filePath) }`);
  return chunks;
};
