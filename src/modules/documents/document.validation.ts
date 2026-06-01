import { z } from "zod";

export const DocumentTypeEnum = z.enum([
  "circular",
  "tariff",
  "case-law",
  "classification",
  "regulation",
  "notification",
  "other",
]);

export const UploadDocumentSchema = z.object({
  documentType: DocumentTypeEnum,
  tags: z.string().optional(),
  description: z.string().optional(),
  previousVersionId: z.string().optional(),
  sourceOwner: z.string().optional(),
  jurisdiction: z.string().optional(),
  documentDate: z.string().optional(),
  effectiveFrom: z.string().optional(),
  hsnCodes: z.string().optional(),
  confidentiality: z.enum(["public", "internal", "confidential", "restricted"]).optional(),
  reviewStatus: z.enum(["pending", "approved", "rejected", "needs-review"]).optional(),
  trustScore: z.string().optional(),
  metadata: z.string().optional(),
});

export const ListDocumentsQuerySchema = z.object({
  status: z.string().optional(),
  documentType: z.string().optional(),
  tags: z.string().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().default(20),
});

export type UploadDocumentRequest = z.infer<typeof UploadDocumentSchema>;
export type ListDocumentsQuery = z.infer<typeof ListDocumentsQuerySchema>;
