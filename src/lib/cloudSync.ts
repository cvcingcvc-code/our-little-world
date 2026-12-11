/**
 * Our Little World - 跨设备双人云端同步客户端引擎
 * 在 Netlify 环境下自动与 /api/records 及 /api/media (Netlify Blobs) 强一致同步，
 * 让两人无论在各自手机还是电脑打开，上传的照片与点滴回忆均可实时互通；
 * 在纯静态环境 (GitHub Pages) 下自动平滑回退为本地存储，零报错。
 */

import { WishItem } from "@/types";
import { initialWishTemplates } from "@/data/mockData";
import { SITE_STORAGE_KEYS } from "@/config/site";

export const CLOUD_STORAGE_KEYS = {
  PHOTOS: "olw_store_photos_v2",
  FOOD: "olw_store_food_v2",
  GIFTS: "olw_store_gifts_v2",
  WISHES: "olw_store_wishes_v2",
  DIARIES: "olw_store_diaries_v2",
  STARS: "olw_store_stars_v2",
  CAPSULES: "olw_store_capsules_v2",
  NOTES: "olw_store_notes_v2",
  MISS_COUNT: "olw_store_miss_count_v2",
};

export type CloudCollection =
  | "photos"
  | "foods"
  | "gifts"
  | "wishes"
  | "diaries"
  | "stars"
  | "capsules"
  | "notes";

let cloudSupported: boolean | null = null;
let pendingMutations = 0;
let lastMutationAt = 0;
const MUTATION_SETTLE_MS = 2500;

function trackMutation(task: Promise<unknown>): void {
  pendingMutations += 1;
  lastMutationAt = Date.now();
  void task
    .catch(() => {
      // 忽略瞬时网络波动
    })
    .finally(() => {
      pendingMutations = Math.max(0, pendingMutations - 1);
      lastMutationAt = Date.now();
    });
}

function isProbablyStaticGithubPages(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.hostname.endsWith("github.io");
}

/**
 * 退出登录或未通过服务端鉴权时，清空本机本地缓存中的私人记录，避免在公共设备上残留
 */
export function clearLocalCoupleCache(): void {
  if (typeof window === "undefined") return;
  Object.values(CLOUD_STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
  Object.values(SITE_STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
}

export interface CloudAuthStatus {
  authRequired: boolean;
  authenticated: boolean;
  configured: boolean;
}

/**
 * 探测服务端是否开启双人密码墙以及当前浏览器 Cookie 会话是否已认证
 */
export async function checkCloudAuthSession(): Promise<CloudAuthStatus> {
  if (typeof window === "undefined" || isProbablyStaticGithubPages()) {
    return { authRequired: false, authenticated: true, configured: false };
  }

  try {
    const res = await fetch("/api/auth", {
      method: "GET",
      cache: "no-store",
      credentials: "same-origin",
    });

    if (res.status === 404 || res.status === 405) {
      // 纯静态环境（如 GitHub Pages / 本地静态预览），无服务端鉴权接口
      return { authRequired: false, authenticated: true, configured: false };
    }

    if (!res.ok) {
      return { authRequired: true, authenticated: false, configured: true };
    }

    const data = (await res.json()) as {
      authRequired?: boolean;
      authenticated?: boolean;
      configured?: boolean;
    };

    const authRequired = Boolean(data.authRequired);
    const authenticated = Boolean(data.authenticated);
    if (authRequired && !authenticated) {
      clearLocalCoupleCache();
    }

    return {
      authRequired,
      authenticated,
      configured: data.configured !== false,
    };
  } catch {
    return { authRequired: false, authenticated: true, configured: false };
  }
}

/**
 * 向服务端提交双人专属暗号并换取 30 天 HttpOnly 安全会话 Cookie
 */
export async function loginWithServerPasscode(
  passcode: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action: "login", passcode }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (res.ok && data.ok) {
      cloudSupported = true;
      return { ok: true };
    }
    return { ok: false, error: data.error || "暗号验证失败，请重试" };
  } catch {
    return { ok: false, error: "网络连接异常，请稍后再试" };
  }
}

/**
 * 通知服务端清除 HttpOnly 会话 Cookie，并清理当前设备的本地敏感缓存
 */
export async function logoutServerSession(): Promise<void> {
  clearLocalCoupleCache();
  try {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action: "logout" }),
    });
  } catch {
    // 忽略退出时的瞬时网络异常
  }
}

/**
 * 将压缩后的 DataURL 上传至 Netlify Blobs 媒体库，返回轻量永久 URL；
 * 若当前环境不支持云函数，则无损回退原 DataURL。
 */
export async function uploadDataUrlToCloud(dataUrl: string): Promise<string> {
  if (typeof window === "undefined") return dataUrl;
  if (!dataUrl.startsWith("data:image/")) return dataUrl;
  if (cloudSupported === false || isProbablyStaticGithubPages()) return dataUrl;

  try {
    const blobRes = await fetch(dataUrl);
    const blob = await blobRes.blob();

    const uploadRes = await fetch("/api/media", {
      method: "POST",
      headers: {
        "content-type": blob.type || "image/webp",
      },
      body: blob,
    });

    if (uploadRes.ok) {
      const data = (await uploadRes.json()) as { ok?: boolean; url?: string };
      if (data?.url) {
        cloudSupported = true;
        return data.url;
      }
    } else if (uploadRes.status === 404 || uploadRes.status === 405) {
      cloudSupported = false;
    }
  } catch {
    // 离线或纯静态托管环境，平滑保留 DataURL
  }

  return dataUrl;
}

/**
 * 从 Netlify Blobs 拉取全站最新共享快照并同步至本地缓存
 */
export async function pullCloudSnapshot(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (cloudSupported === false || isProbablyStaticGithubPages()) return false;
  // 若本地仍有写请求在途或刚刚完成写入，跳过本次轮询拉取，防止旧快照覆盖新提交的数据
  if (pendingMutations > 0 || Date.now() - lastMutationAt < MUTATION_SETTLE_MS) {
    return false;
  }

  const pullStartedAt = Date.now();
  try {
    const res = await fetch("/api/records", {
      method: "GET",
      cache: "no-store",
    });

    if (!res.ok) {
      if (res.status === 404) cloudSupported = false;
      return false;
    }

    const payload = (await res.json()) as {
      ok?: boolean;
      config?: {
        startDate?: string;
        coupleNames?: { partner1?: string; partner2?: string };
      } | null;
      collections?: Record<string, unknown[]>;
      missStats?: { p1: number; p2: number };
    };

    if (!payload?.ok || !payload.collections) return false;
    cloudSupported = true;

    // 若拉取过程中用户触发了新的写操作，则放弃覆盖本次旧快照
    if (pendingMutations > 0 || lastMutationAt > pullStartedAt) {
      return false;
    }

    // 1. 同步站点纪念日与昵称配置
    if (payload.config) {
      if (typeof payload.config.startDate === "string") {
        localStorage.setItem(SITE_STORAGE_KEYS.START_DATE, payload.config.startDate);
      }
      if (payload.config.coupleNames?.partner1) {
        localStorage.setItem(SITE_STORAGE_KEYS.COUPLE_P1, payload.config.coupleNames.partner1);
      }
      if (payload.config.coupleNames?.partner2) {
        localStorage.setItem(SITE_STORAGE_KEYS.COUPLE_P2, payload.config.coupleNames.partner2);
      }
    }

    // 2. 同步常规集合
    const cols = payload.collections;
    localStorage.setItem(CLOUD_STORAGE_KEYS.PHOTOS, JSON.stringify(cols.photos || []));
    localStorage.setItem(CLOUD_STORAGE_KEYS.FOOD, JSON.stringify(cols.foods || []));
    localStorage.setItem(CLOUD_STORAGE_KEYS.GIFTS, JSON.stringify(cols.gifts || []));
    localStorage.setItem(CLOUD_STORAGE_KEYS.DIARIES, JSON.stringify(cols.diaries || []));
    localStorage.setItem(CLOUD_STORAGE_KEYS.STARS, JSON.stringify(cols.stars || []));
    localStorage.setItem(CLOUD_STORAGE_KEYS.CAPSULES, JSON.stringify(cols.capsules || []));
    localStorage.setItem(CLOUD_STORAGE_KEYS.NOTES, JSON.stringify(cols.notes || []));

    // 3. 同步 100 件小事（合并默认模板、状态变更与软删除标记）
    const cloudWishes = (cols.wishes || []) as (WishItem & { _deleted?: boolean })[];
    const cloudMap = new Map<string, WishItem & { _deleted?: boolean }>();
    for (const item of cloudWishes) {
      if (item && typeof item.id === "string") {
        cloudMap.set(item.id, item);
      }
    }

    const mergedTemplates: WishItem[] = [];
    for (const tpl of initialWishTemplates) {
      const override = cloudMap.get(tpl.id);
      if (override) {
        cloudMap.delete(tpl.id);
        if (!override._deleted) {
          mergedTemplates.push(override);
        }
      } else {
        mergedTemplates.push(tpl);
      }
    }

    const customWishes: WishItem[] = [];
    for (const item of cloudMap.values()) {
      if (!item._deleted) {
        customWishes.push(item);
      }
    }
    customWishes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    localStorage.setItem(
      CLOUD_STORAGE_KEYS.WISHES,
      JSON.stringify([...customWishes, ...mergedTemplates])
    );

    // 4. 同步想念心跳计数
    if (payload.missStats) {
      localStorage.setItem(
        CLOUD_STORAGE_KEYS.MISS_COUNT,
        JSON.stringify({
          p1: Number(payload.missStats.p1 || 0),
          p2: Number(payload.missStats.p2 || 0),
        })
      );
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * 异步将新增或修改的单条记录推送至云端
 */
export function pushCloudRecord(
  collection: CloudCollection,
  id: string,
  data: unknown
): void {
  if (typeof window === "undefined") return;
  if (cloudSupported === false || isProbablyStaticGithubPages()) return;

  trackMutation(
    fetch("/api/records", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ collection, id, data }),
    })
  );
}

/**
 * 异步从云端删除指定记录
 */
export function deleteCloudRecord(collection: CloudCollection, id: string): void {
  if (typeof window === "undefined") return;
  if (cloudSupported === false || isProbablyStaticGithubPages()) return;

  const params = new URLSearchParams({ collection, id });
  trackMutation(
    fetch(`/api/records?${params.toString()}`, {
      method: "DELETE",
    })
  );
}

/**
 * 异步推送纪念日或情侣昵称配置上云
 */
export function pushCloudSiteConfig(data: {
  startDate?: string;
  coupleNames?: { partner1: string; partner2: string };
}): void {
  if (typeof window === "undefined") return;
  if (cloudSupported === false || isProbablyStaticGithubPages()) return;

  trackMutation(
    fetch("/api/records", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ collection: "config", data }),
    })
  );
}

/**
 * 异步记录一次“今日想你”心跳事件上云
 */
export function pushCloudMissEvent(partner: "partner1" | "partner2"): void {
  if (typeof window === "undefined") return;
  if (cloudSupported === false || isProbablyStaticGithubPages()) return;

  trackMutation(
    fetch("/api/records", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ collection: "misses", partner }),
    })
  );
}
