import type { Config } from "@netlify/functions";
import {
  buildClearSessionCookie,
  buildSessionCookie,
  createSessionToken,
  isAuthConfigured,
  verifyPasscodeSafe,
  verifySessionRequest,
} from "./lib/auth";

const AUTH_HEADERS = {
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const authHandler = async (req: Request) => {
  try {
    if (req.method === "GET") {
      const configured = isAuthConfigured();
      const authenticated = configured && verifySessionRequest(req);
      return Response.json(
        {
          ok: true,
          authRequired: true,
          configured,
          authenticated,
        },
        { status: 200, headers: AUTH_HEADERS }
      );
    }

    if (req.method === "POST") {
      let body: { action?: string; passcode?: string };
      try {
        body = (await req.json()) as { action?: string; passcode?: string };
      } catch {
        return Response.json(
          { ok: false, error: "请求格式错误" },
          { status: 400, headers: AUTH_HEADERS }
        );
      }

      if (body?.action === "logout") {
        return Response.json(
          { ok: true, authenticated: false },
          {
            status: 200,
            headers: {
              ...AUTH_HEADERS,
              "set-cookie": buildClearSessionCookie(req),
            },
          }
        );
      }

      if (!isAuthConfigured()) {
        return Response.json(
          { ok: false, error: "服务端尚未配置专属暗号，请联系站长设置 SITE_PASSCODE" },
          { status: 503, headers: AUTH_HEADERS }
        );
      }

      const passcode = typeof body?.passcode === "string" ? body.passcode : "";
      if (!verifyPasscodeSafe(passcode)) {
        // 轻微延迟响应以减缓自动化暴力猜解
        await sleep(450);
        return Response.json(
          { ok: false, error: "暗号不对哦，再想想属于你们的秘密约定吧 ♡" },
          { status: 401, headers: AUTH_HEADERS }
        );
      }

      const token = createSessionToken();
      if (!token) {
        return Response.json(
          { ok: false, error: "会话签发失败" },
          { status: 500, headers: AUTH_HEADERS }
        );
      }

      return Response.json(
        { ok: true, authenticated: true },
        {
          status: 200,
          headers: {
            ...AUTH_HEADERS,
            "set-cookie": buildSessionCookie(token, req),
          },
        }
      );
    }

    return new Response("Method not allowed", {
      status: 405,
      headers: AUTH_HEADERS,
    });
  } catch {
    return Response.json(
      { ok: false, error: "服务端鉴权异常，请稍后再试" },
      { status: 500, headers: AUTH_HEADERS }
    );
  }
};

export default authHandler;

export const config: Config = {
  path: "/api/auth",
};
