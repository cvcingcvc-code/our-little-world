import { getStore } from "@netlify/blobs";
import type { Config } from "@netlify/functions";
import { verifySessionRequest } from "./lib/auth";

const RECORD_COLLECTIONS = new Set([
  "photos",
  "foods",
  "gifts",
  "wishes",
  "diaries",
  "stars",
  "capsules",
  "notes",
]);

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,80}$/;
const ISO_DATE_REGEX = /^(\d{4}-\d{2}-\d{2})?$/;
const MAX_JSON_BYTES = 128 * 1024; // 128 KB 单条记录体积上限（图片均走 /api/media）
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const JSON_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

interface CloudCapsule {
  id: string;
  unlockAt: string;
  content: string;
  isSealed?: boolean;
  [key: string]: unknown;
}

/**
 * 浅层/递归剔除原型污染危险键，保证写入数据纯净安全
 */
function sanitizePayload(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 200).map((item) => sanitizePayload(item, depth + 1));
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    clean[k] = sanitizePayload(v, depth + 1);
  }
  return clean;
}

const recordsHandler = async (req: Request) => {
  try {
    if (!verifySessionRequest(req)) {
      return Response.json(
        { error: "Unauthorized: 请先通过双人专属暗号解锁" },
        { status: 401, headers: JSON_SECURITY_HEADERS }
      );
    }

    const store = getStore({ name: "olw-records", consistency: "strong" });
    const url = new URL(req.url);

    if (req.method === "GET") {
      const [siteConfig, listResult] = await Promise.all([
        store.get("config/site", { type: "json" }),
        store.list({ prefix: "items/" }),
      ]);

      const collections: Record<string, unknown[]> = {
        photos: [],
        foods: [],
        gifts: [],
        wishes: [],
        diaries: [],
        stars: [],
        capsules: [],
        notes: [],
      };

      let missP1 = 0;
      let missP2 = 0;
      const itemKeysToFetch: { collection: string; key: string }[] = [];

      for (const blob of listResult.blobs) {
        const parts = blob.key.split("/");
        // 格式: items/<collection>/<id>
        if (parts.length !== 3 || parts[0] !== "items") continue;
        const [, col, keyName] = parts;

        if (col === "misses") {
          if (keyName.endsWith("-partner1")) missP1 += 1;
          else if (keyName.endsWith("-partner2")) missP2 += 1;
          continue;
        }

        if (RECORD_COLLECTIONS.has(col)) {
          itemKeysToFetch.push({ collection: col, key: blob.key });
        }
      }

      const fetchedEntries = await Promise.all(
        itemKeysToFetch.map(async (item) => {
          const data = await store.get(item.key, { type: "json" });
          return { collection: item.collection, data };
        })
      );

      const now = Date.now();
      for (const entry of fetchedEntries) {
        if (!entry.data || typeof entry.data !== "object") continue;

        // 时光信箱服务端权限封存保护：未到解锁日期绝不下发真实正文
        if (entry.collection === "capsules") {
          const cap = entry.data as CloudCapsule;
          const unlockTime = new Date(cap.unlockAt).getTime();
          if (!Number.isNaN(unlockTime) && unlockTime > now) {
            collections.capsules.push({
              ...cap,
              content:
                "🔒 这封寄往未来的情书仍在时光中温柔封存，到达解锁日期后将自动开启。",
              isSealed: true,
            });
          } else {
            collections.capsules.push({
              ...cap,
              isSealed: false,
            });
          }
        } else {
          collections[entry.collection].push(entry.data);
        }
      }

      // 按 createdAt 倒序整理列表（若存在 createdAt）
      for (const col of Object.keys(collections)) {
        if (col === "stars") continue;
        collections[col].sort((a, b) => {
          const ta = Number((a as { createdAt?: number }).createdAt || 0);
          const tb = Number((b as { createdAt?: number }).createdAt || 0);
          return tb - ta;
        });
      }

      return Response.json(
        {
          ok: true,
          config: siteConfig || null,
          collections,
          missStats: { p1: missP1, p2: missP2 },
        },
        { headers: JSON_SECURITY_HEADERS }
      );
    }

    if (req.method === "POST") {
      const rawText = await req.text();
      if (new TextEncoder().encode(rawText).byteLength > MAX_JSON_BYTES) {
        return Response.json(
          { error: "Payload exceeds 128KB limit" },
          { status: 413, headers: JSON_SECURITY_HEADERS }
        );
      }

      let body: {
        collection?: string;
        id?: string;
        data?: Record<string, unknown>;
        partner?: "partner1" | "partner2";
      };

      try {
        body = JSON.parse(rawText);
      } catch {
        return Response.json(
          { error: "Malformed JSON payload" },
          { status: 400, headers: JSON_SECURITY_HEADERS }
        );
      }

      if (!body || typeof body !== "object") {
        return Response.json(
          { error: "Invalid request payload" },
          { status: 400, headers: JSON_SECURITY_HEADERS }
        );
      }

      const col = body.collection || "";

      if (col === "config") {
        if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
          return Response.json(
            { error: "Invalid config payload" },
            { status: 400, headers: JSON_SECURITY_HEADERS }
          );
        }

        const existing = ((await store.get("config/site", { type: "json" })) || {}) as Record<
          string,
          unknown
        >;
        const nextConfig: Record<string, unknown> = { ...existing };

        // 字段白名单校验，防止写入非预期属性
        if (typeof body.data.startDate === "string") {
          const trimmedDate = body.data.startDate.trim();
          if (!ISO_DATE_REGEX.test(trimmedDate)) {
            return Response.json(
              { error: "Invalid startDate format, expected YYYY-MM-DD" },
              { status: 400, headers: JSON_SECURITY_HEADERS }
            );
          }
          nextConfig.startDate = trimmedDate;
        }

        if (
          body.data.coupleNames &&
          typeof body.data.coupleNames === "object" &&
          !Array.isArray(body.data.coupleNames)
        ) {
          const names = body.data.coupleNames as Record<string, unknown>;
          const prevNames =
            (existing.coupleNames as { partner1?: string; partner2?: string } | undefined) || {};
          const p1 =
            typeof names.partner1 === "string" && names.partner1.trim()
              ? names.partner1.trim().slice(0, 24)
              : prevNames.partner1 || "TA";
          const p2 =
            typeof names.partner2 === "string" && names.partner2.trim()
              ? names.partner2.trim().slice(0, 24)
              : prevNames.partner2 || "我";
          nextConfig.coupleNames = { partner1: p1, partner2: p2 };
        }

        nextConfig.updatedAt = Date.now();
        await store.setJSON("config/site", nextConfig);
        return Response.json(
          { ok: true, config: nextConfig },
          { headers: JSON_SECURITY_HEADERS }
        );
      }

      if (col === "misses") {
        const partner = body.partner === "partner2" ? "partner2" : "partner1";
        const missKey = `items/misses/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${partner}`;
        await store.setJSON(missKey, { partner, createdAt: Date.now() });
        return Response.json(
          { ok: true },
          { status: 201, headers: JSON_SECURITY_HEADERS }
        );
      }

      if (!RECORD_COLLECTIONS.has(col)) {
        return Response.json(
          { error: "Unsupported collection" },
          { status: 400, headers: JSON_SECURITY_HEADERS }
        );
      }

      const id = body.id || "";
      if (
        !SAFE_ID_REGEX.test(id) ||
        !body.data ||
        typeof body.data !== "object" ||
        Array.isArray(body.data)
      ) {
        return Response.json(
          { error: "Invalid record id or data" },
          { status: 400, headers: JSON_SECURITY_HEADERS }
        );
      }

      const sanitized = sanitizePayload(body.data) as Record<string, unknown>;
      await store.setJSON(`items/${col}/${id}`, sanitized);
      return Response.json(
        { ok: true, id },
        { status: 201, headers: JSON_SECURITY_HEADERS }
      );
    }

    if (req.method === "DELETE") {
      const col = url.searchParams.get("collection") || "";
      const id = url.searchParams.get("id") || "";

      if (!RECORD_COLLECTIONS.has(col) || !SAFE_ID_REGEX.test(id)) {
        return Response.json(
          { error: "Invalid collection or id" },
          { status: 400, headers: JSON_SECURITY_HEADERS }
        );
      }

      // 针对 100 件小事默认内置模板，写入软删除标记以确保多设备同步隐藏该模板
      if (col === "wishes" && id.startsWith("wish-tpl-")) {
        await store.setJSON(`items/wishes/${id}`, { id, _deleted: true });
      } else {
        await store.delete(`items/${col}/${id}`);
      }

      return Response.json({ ok: true }, { headers: JSON_SECURITY_HEADERS });
    }

    return new Response("Method not allowed", {
      status: 405,
      headers: JSON_SECURITY_HEADERS,
    });
  } catch {
    return Response.json(
      { error: "Internal server error" },
      { status: 500, headers: JSON_SECURITY_HEADERS }
    );
  }
};

export default recordsHandler;

export const config: Config = {
  path: "/api/records",
};
