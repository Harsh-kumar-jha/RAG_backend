import { logger } from "../../shared/config";
import { qdrantClientProvider } from "./client";

type PayloadIndexSchema = "keyword" | "text" | "integer" | "datetime";

interface PayloadIndexDefinition {
  fieldName: string;
  fieldSchema: PayloadIndexSchema;
  required: boolean;
}

const PAYLOAD_INDEXES: PayloadIndexDefinition[] = [
  { fieldName: "documentId", fieldSchema: "keyword", required: true },
  { fieldName: "chunkId", fieldSchema: "keyword", required: true },
  { fieldName: "parentChunkId", fieldSchema: "keyword", required: false },
  { fieldName: "sourceFile", fieldSchema: "keyword", required: false },
  { fieldName: "pageNumber", fieldSchema: "integer", required: false },
  { fieldName: "sectionTitle", fieldSchema: "text", required: false },
  { fieldName: "documentType", fieldSchema: "keyword", required: true },
  { fieldName: "tags", fieldSchema: "keyword", required: true },
  { fieldName: "createdAt", fieldSchema: "datetime", required: false },
  { fieldName: "updatedAt", fieldSchema: "datetime", required: false },
  { fieldName: "content", fieldSchema: "text", required: false },
];

export class QdrantPayloadIndexManager {
  async ensureIndexes(collectionName: string): Promise<void> {
    for (const index of PAYLOAD_INDEXES) {
      await this.ensurePayloadIndex(collectionName, index);
    }
  }

  private async ensurePayloadIndex(collectionName: string, index: PayloadIndexDefinition): Promise<void> {
    try {
      await qdrantClientProvider.execute("create_payload_index", (client) =>
        client.createPayloadIndex(collectionName, {
          field_name: index.fieldName,
          field_schema: index.fieldSchema,
        } as any)
      );
    } catch (error: any) {
      const message = String(error?.message || error);
      if (/already exists|Conflict|409/i.test(message)) return;

      if (!index.required) {
        logger.warn(`Optional Qdrant payload index "${ index.fieldName }" was not created: ${ message }`);
        return;
      }

      throw error;
    }
  }
}

export const qdrantPayloadIndexManager = new QdrantPayloadIndexManager();
