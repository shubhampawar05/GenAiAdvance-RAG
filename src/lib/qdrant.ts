import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "../config.js";

export const qdrant = new QdrantClient({ url: config.qdrantUrl, apiKey: config.qdrantApiKey });

/** What we store next to every vector, so retrieval can show the source. */
export interface ChunkPayload {
  text: string;
  source: string; // file name
  page?: number; // page the chunk starts on (PDFs)
  pageEnd?: number; // page it ends on, only when it runs over a page break
  section?: string; // heading path, e.g. "Event Loop > Microtasks" (Markdown)
  chunkIndex: number; // position in the file, in reading order
  tenant: string; // owner; every search and delete is filtered by it, so tenants never see each other's chunks
  indexRun?: string; // id of the indexing run that wrote this chunk (lets re-indexing swap versions safely)
}

/** Qdrant filter that limits a search/delete to one tenant. */
export function tenantFilter(tenant: string) {
  return { must: [{ key: "tenant", match: { value: tenant } }] };
}

/** Create the collection if missing. `size` must equal the embedding model's dimension. */
export async function ensureCollection(size: number, recreate = false) {
  const { exists } = await qdrant.collectionExists(config.collection);
  if (exists && recreate) await qdrant.deleteCollection(config.collection);
  if (!exists || recreate) {
    try {
      await qdrant.createCollection(config.collection, {
        vectors: { size, distance: "Cosine" },
      });
    } catch (err) {
      // Two indexing workers can race to create it; the loser gets 409. Fine if it now exists.
      if (!(await qdrant.collectionExists(config.collection)).exists) throw err;
    }
  }
  // Indexes make tenant/source filters fast. `is_tenant` tells Qdrant to store each tenant's data together.
  // Creating an index that already exists is a no-op.
  await qdrant.createPayloadIndex(config.collection, {
    field_name: "tenant",
    field_schema: { type: "keyword", is_tenant: true },
    wait: true,
  });
  await qdrant.createPayloadIndex(config.collection, { field_name: "source", field_schema: "keyword", wait: true });
  // deleteOldVersions filters on indexRun. Qdrant Cloud collections run in strict mode, which rejects any filter on
  // a field without an index ("Bad Request"), so replacing a file fails without this one.
  await qdrant.createPayloadIndex(config.collection, { field_name: "indexRun", field_schema: "keyword", wait: true });
}

/**
 * Delete a tenant's older chunks of these files, keeping the ones written by `keepRun`.
 * Called AFTER the new chunks are stored, so a failed re-index never leaves the file missing.
 */
export async function deleteOldVersions(tenant: string, sources: string[], keepRun: string) {
  if (sources.length === 0) return;
  await qdrant.delete(config.collection, {
    wait: true,
    filter: {
      must: [
        { key: "tenant", match: { value: tenant } },
        { key: "source", match: { any: sources } },
      ],
      must_not: [{ key: "indexRun", match: { value: keepRun } }],
    },
  });
}
