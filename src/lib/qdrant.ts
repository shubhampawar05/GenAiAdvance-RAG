import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config.js";

export const qdrant = new QdrantClient({ url: config.qdrantUrl });

/** What we store next to every vector, so retrieval can show the source. */
export interface ChunkPayload {
  text: string;
  source: string; // file name
  page?: number;
  chunkIndex: number;
}

/** Create the collection if missing. `size` must equal the embedding model's dimension. */
export async function ensureCollection(size: number, recreate = false) {
  const { exists } = await qdrant.collectionExists(config.collection);
  if (exists && recreate) await qdrant.deleteCollection(config.collection);
  if (!exists || recreate) {
    await qdrant.createCollection(config.collection, {
      vectors: { size, distance: "Cosine" },
    });
  }
}
