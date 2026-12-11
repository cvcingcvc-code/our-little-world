import { getStore } from "@netlify/blobs";
import type { Config } from "@netlify/functions";
import { verifySessionRequest } from "./lib/auth";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/webp",
  "image/jpeg",
  "image/png",
  "image/gif",
]);
const MAX_MEDIA_BYTES = 4 * 1024 * 1024; // 4 MB
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{6,80}$/;

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
};

/**
 * 通过二进制文件头魔数（Magic Bytes）识别真实图片格式，防止伪造 Content-Type 上传非图片文件
 */
function detectImageMime(buffer: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

const mediaHandler = async (req: Request) => {
  try {
    if (!verifySessionRequest(req)) {
      return Response.json(
        { error: "Unauthorized: 请先通过双人专属暗号解锁" },
        {
          status: 401,
          headers: {
            ...SECURITY_HEADERS,
            "cache-control": "no-store",
          },
        }
      );
    }

    const store = getStore({ name: "olw-media", consistency: "strong" });
    const url = new URL(req.url);

    if (req.method === "GET") {
      const id = url.searchParams.get("id") || "";
      if (!SAFE_ID_REGEX.test(id)) {
        return Response.json(
          { error: "Invalid media id" },
          { status: 400, headers: SECURITY_HEADERS }
        );
      }

      const entry = await store.getWithMetadata(id, { type: "arrayBuffer" });
      if (entry === null) {
        return new Response("Media not found", {
          status: 404,
          headers: SECURITY_HEADERS,
        });
      }

      const contentType =
        typeof entry.metadata?.contentType === "string" &&
        ALLOWED_IMAGE_TYPES.has(entry.metadata.contentType)
          ? entry.metadata.contentType
          : "image/webp";

      return new Response(entry.data, {
        status: 200,
        headers: {
          ...SECURITY_HEADERS,
          "content-type": contentType,
          "content-disposition": "inline",
          "cache-control": "private, max-age=31536000, immutable",
        },
      });
    }

    if (req.method === "POST") {
      const reqContentType = req.headers.get("content-type") || "";
      let buffer: ArrayBuffer;

      if (reqContentType.includes("multipart/form-data")) {
        const form = await req.formData();
        const file = form.get("file");
        if (!(file instanceof File)) {
          return Response.json(
            { error: "Missing file field" },
            { status: 400, headers: SECURITY_HEADERS }
          );
        }
        buffer = await file.arrayBuffer();
      } else {
        buffer = await req.arrayBuffer();
      }

      if (buffer.byteLength === 0 || buffer.byteLength > MAX_MEDIA_BYTES) {
        return Response.json(
          { error: "Image is empty or exceeds 4MB limit" },
          { status: 413, headers: SECURITY_HEADERS }
        );
      }

      const detectedMime = detectImageMime(buffer);
      if (!detectedMime || !ALLOWED_IMAGE_TYPES.has(detectedMime)) {
        return Response.json(
          { error: "Unsupported or invalid image binary format" },
          { status: 415, headers: SECURITY_HEADERS }
        );
      }

      const id = `img-${Date.now()}-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
      await store.set(id, buffer, {
        metadata: {
          contentType: detectedMime,
          createdAt: Date.now(),
        },
      });

      return Response.json(
        {
          ok: true,
          id,
          url: `/api/media?id=${id}`,
        },
        { status: 201, headers: SECURITY_HEADERS }
      );
    }

    return new Response("Method not allowed", {
      status: 405,
      headers: SECURITY_HEADERS,
    });
  } catch {
    return Response.json(
      { error: "Internal server error" },
      { status: 500, headers: SECURITY_HEADERS }
    );
  }
};

export default mediaHandler;

export const config: Config = {
  path: "/api/media",
};
