import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/webp",
  "image/jpeg",
  "image/png",
  "image/gif",
]);
const MAX_MEDIA_BYTES = 4 * 1024 * 1024; // 4 MB
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{6,80}$/;

export default async (req: Request, _context: Context) => {
  const store = getStore({ name: "olw-media", consistency: "strong" });
  const url = new URL(req.url);

  if (req.method === "GET") {
    const id = url.searchParams.get("id") || "";
    if (!SAFE_ID_REGEX.test(id)) {
      return Response.json({ error: "Invalid media id" }, { status: 400 });
    }

    const entry = await store.getWithMetadata(id, { type: "arrayBuffer" });
    if (entry === null) {
      return new Response("Media not found", { status: 404 });
    }

    const contentType =
      typeof entry.metadata?.contentType === "string" &&
      ALLOWED_IMAGE_TYPES.has(entry.metadata.contentType)
        ? entry.metadata.contentType
        : "image/webp";

    return new Response(entry.data, {
      status: 200,
      headers: {
        "content-type": contentType,
        "cache-control": "public, max-age=31536000, immutable",
      },
    });
  }

  if (req.method === "POST") {
    const reqContentType = req.headers.get("content-type") || "";
    let buffer: ArrayBuffer;
    let mimeType = "image/webp";

    if (reqContentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) {
        return Response.json({ error: "Missing file field" }, { status: 400 });
      }
      mimeType = ALLOWED_IMAGE_TYPES.has(file.type) ? file.type : "image/webp";
      buffer = await file.arrayBuffer();
    } else {
      const headerMime = reqContentType.split(";")[0].trim();
      if (ALLOWED_IMAGE_TYPES.has(headerMime)) {
        mimeType = headerMime;
      }
      buffer = await req.arrayBuffer();
    }

    if (buffer.byteLength === 0 || buffer.byteLength > MAX_MEDIA_BYTES) {
      return Response.json(
        { error: "Image is empty or exceeds 4MB limit" },
        { status: 413 }
      );
    }

    const id = `img-${Date.now()}-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
    await store.set(id, buffer, {
      metadata: {
        contentType: mimeType,
        createdAt: Date.now(),
      },
    });

    return Response.json(
      {
        ok: true,
        id,
        url: `/api/media?id=${id}`,
      },
      { status: 201 }
    );
  }

  return new Response("Method not allowed", { status: 405 });
};

export const config: Config = {
  path: "/api/media",
};
