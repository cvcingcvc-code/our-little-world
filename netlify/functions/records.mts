import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";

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

interface CloudCapsule {
  id: string;
  unlockAt: string;
  content: string;
  isSealed?: boolean;
  [key: string]: unknown;
}

export default async (req: Request, _context: Context) => {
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
            content: "🔒 这封寄往未来的情书仍在时光中温柔封存，到达解锁日期后将自动开启。",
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
      {
        headers: {
          "cache-control": "no-store",
        },
      }
    );
  }

  if (req.method === "POST") {
    const body = (await req.json()) as {
      collection?: string;
      id?: string;
      data?: Record<string, unknown>;
      partner?: "partner1" | "partner2";
    };

    const col = body.collection || "";

    if (col === "config") {
      if (!body.data || typeof body.data !== "object") {
        return Response.json({ error: "Invalid config payload" }, { status: 400 });
      }
      const existing = ((await store.get("config/site", { type: "json" })) || {}) as Record<
        string,
        unknown
      >;
      const merged = {
        ...existing,
        ...body.data,
        updatedAt: Date.now(),
      };
      await store.setJSON("config/site", merged);
      return Response.json({ ok: true, config: merged });
    }

    if (col === "misses") {
      const partner = body.partner === "partner2" ? "partner2" : "partner1";
      const missKey = `items/misses/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${partner}`;
      await store.setJSON(missKey, { partner, createdAt: Date.now() });
      return Response.json({ ok: true }, { status: 201 });
    }

    if (!RECORD_COLLECTIONS.has(col)) {
      return Response.json({ error: "Unsupported collection" }, { status: 400 });
    }

    const id = body.id || "";
    if (!SAFE_ID_REGEX.test(id) || !body.data || typeof body.data !== "object") {
      return Response.json({ error: "Invalid record id or data" }, { status: 400 });
    }

    await store.setJSON(`items/${col}/${id}`, body.data);
    return Response.json({ ok: true, id }, { status: 201 });
  }

  if (req.method === "DELETE") {
    const col = url.searchParams.get("collection") || "";
    const id = url.searchParams.get("id") || "";

    if (!RECORD_COLLECTIONS.has(col) || !SAFE_ID_REGEX.test(id)) {
      return Response.json({ error: "Invalid collection or id" }, { status: 400 });
    }

    // 针对 100 件小事默认内置模板，写入软删除标记以确保多设备同步隐藏该模板
    if (col === "wishes" && id.startsWith("wish-tpl-")) {
      await store.setJSON(`items/wishes/${id}`, { id, _deleted: true });
    } else {
      await store.delete(`items/${col}/${id}`);
    }

    return Response.json({ ok: true });
  }

  return new Response("Method not allowed", { status: 405 });
};

export const config: Config = {
  path: "/api/records",
};
