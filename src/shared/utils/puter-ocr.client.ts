import axios from "axios";
import * as fs from "fs";
import * as path from "path";
import { Document } from "@langchain/core/documents";
import { config, logger } from "../config";

const normalizeOcrText = (value: unknown): string => {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) {
    return value
      .map((item) => normalizeOcrText(item))
      .filter(Boolean)
      .join("\n\n")
      .trim();
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return normalizeOcrText(
      record.text ||
      record.content ||
      record.markdown ||
      record.result ||
      record.data ||
      record.pages
    );
  }
  return "";
};

export const extractTextWithPuterOcr = async (
  filePath: string,
  mimeType: string
): Promise<Document[] | null> => {
  if (!config.ocr.enabled || config.ocr.provider !== "puter") {
    return null;
  }

  if (!config.ocr.puterEndpoint) {
    logger.warn(
      `Puter OCR endpoint is not configured. Browser SDK URL is ${ config.ocr.puterJsUrl }; ` +
      "set PUTER_OCR_ENDPOINT to a server-callable OCR endpoint."
    );
    return null;
  }

  if (config.ocr.puterEndpoint.includes("js.puter.com")) {
    logger.warn(
      "PUTER_OCR_ENDPOINT points to the Puter browser SDK script, not a server-callable OCR endpoint."
    );
    return null;
  }

  const fileBuffer = fs.readFileSync(filePath);
  const response = await axios.post(
    config.ocr.puterEndpoint,
    {
      fileName: path.basename(filePath),
      mimeType,
      puterJsUrl: config.ocr.puterJsUrl,
      dataBase64: fileBuffer.toString("base64"),
    },
    {
      timeout: config.ocr.timeoutMs,
      headers: {
        "Content-Type": "application/json",
      },
    }
  );

  const text = normalizeOcrText(response.data);
  if (!text) {
    logger.warn(`Puter OCR returned no text for ${ path.basename(filePath) }`);
    return null;
  }

  return [
    new Document({
      pageContent: text,
      metadata: {
        source: filePath,
        page: 1,
        extractionProvider: "puter",
        puterJsUrl: config.ocr.puterJsUrl,
      },
    }),
  ];
};
