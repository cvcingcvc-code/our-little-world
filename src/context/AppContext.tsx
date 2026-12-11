"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { verifyPasscode, setClientAuth } from "@/lib/auth";
import {
  pullCloudSnapshot,
  checkCloudAuthSession,
  loginWithServerPasscode,
  logoutServerSession,
} from "@/lib/cloudSync";

interface AppContextType {
  // 权限与服务端密码墙状态
  isAuthenticated: boolean;
  isAuthChecking: boolean;
  isAuthRequired: boolean;
  isUnlocked: boolean;
  unlockWithPasscode: (passcode: string) => Promise<{ ok: boolean; error?: string }>;
  lockSpace: () => Promise<void>;
  login: (passcode: string) => boolean;
  logout: () => void;
  // 视觉与体验控制
  isNightMode: boolean;
  toggleNightMode: () => void;
  isSnowing: boolean;
  toggleSnow: () => void;
  isLowPerformance: boolean;
  toggleLowPerformance: () => void;
  isBgmPlaying: boolean;
  toggleBgm: () => void;
  // 数据更新通知与云同步状态
  isCloudSynced: boolean;
  refreshKey: number;
  triggerRefresh: () => void;
}

const AppContext = createContext<AppContextType | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(true);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);
  const [isAuthRequired, setIsAuthRequired] = useState<boolean>(false);
  const [isUnlocked, setIsUnlocked] = useState<boolean>(false);
  const [isNightMode, setIsNightMode] = useState<boolean>(false);
  const [isSnowing, setIsSnowing] = useState<boolean>(true);
  const [isLowPerformance, setIsLowPerformance] = useState<boolean>(false);
  const [isBgmPlaying, setIsBgmPlaying] = useState<boolean>(false);
  const [isCloudSynced, setIsCloudSynced] = useState<boolean>(false);
  const [refreshKey, setRefreshKey] = useState<number>(0);

  const triggerRefresh = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  // 1. 初始化视觉偏好 + 探测服务端密码墙状态
  useEffect(() => {
    const savedNight = localStorage.getItem("olw_theme_night");
    if (savedNight) setIsNightMode(savedNight === "true");

    const savedSnow = localStorage.getItem("olw_theme_snow");
    if (savedSnow) setIsSnowing(savedSnow === "true");

    const savedPerf = localStorage.getItem("olw_theme_low_perf");
    if (savedPerf) setIsLowPerformance(savedPerf === "true");

    let active = true;
    const initAuth = async () => {
      const status = await checkCloudAuthSession();
      if (!active) return;

      setIsAuthRequired(status.authRequired);
      setIsUnlocked(status.authenticated);
      setIsAuthenticated(status.authenticated);
      setClientAuth(status.authenticated);
      setIsAuthChecking(false);
    };

    void initAuth();
    return () => {
      active = false;
    };
  }, []);

  // 2. 仅在服务端鉴权通过（或无后端静态环境）时才拉取云端数据与轮询同步
  useEffect(() => {
    if (isAuthChecking || !isUnlocked) return;

    let active = true;
    const syncNow = async () => {
      const synced = await pullCloudSnapshot();
      if (active && synced) {
        setIsCloudSynced(true);
        setRefreshKey((k) => k + 1);
      }
    };

    void syncNow();

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void syncNow();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void syncNow();
      }
    }, 25000);

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(intervalId);
    };
  }, [isAuthChecking, isUnlocked]);

  const unlockWithPasscode = useCallback(async (passcode: string) => {
    const result = await loginWithServerPasscode(passcode);
    if (result.ok) {
      setClientAuth(true);
      setIsAuthenticated(true);
      setIsUnlocked(true);
      const synced = await pullCloudSnapshot();
      if (synced) setIsCloudSynced(true);
      setRefreshKey((k) => k + 1);
    }
    return result;
  }, []);

  const lockSpace = useCallback(async () => {
    await logoutServerSession();
    setClientAuth(false);
    setIsAuthenticated(false);
    setIsUnlocked(false);
    setIsCloudSynced(false);
    setRefreshKey((k) => k + 1);
  }, []);

  const login = (passcode: string): boolean => {
    if (verifyPasscode(passcode)) {
      setClientAuth(true);
      setIsAuthenticated(true);
      triggerRefresh();
      return true;
    }
    return false;
  };

  const logout = () => {
    setClientAuth(false);
    setIsAuthenticated(false);
    triggerRefresh();
  };

  const toggleNightMode = () => {
    setIsNightMode((prev) => {
      const next = !prev;
      localStorage.setItem("olw_theme_night", String(next));
      return next;
    });
  };

  const toggleSnow = () => {
    setIsSnowing((prev) => {
      const next = !prev;
      localStorage.setItem("olw_theme_snow", String(next));
      return next;
    });
  };

  const toggleLowPerformance = () => {
    setIsLowPerformance((prev) => {
      const next = !prev;
      localStorage.setItem("olw_theme_low_perf", String(next));
      if (next) setIsSnowing(false);
      return next;
    });
  };

  const toggleBgm = () => {
    setIsBgmPlaying((prev) => !prev);
  };

  return (
    <AppContext.Provider
      value={{
        isAuthenticated,
        isAuthChecking,
        isAuthRequired,
        isUnlocked,
        unlockWithPasscode,
        lockSpace,
        login,
        logout,
        isNightMode,
        toggleNightMode,
        isSnowing,
        toggleSnow,
        isLowPerformance,
        toggleLowPerformance,
        isBgmPlaying,
        toggleBgm,
        isCloudSynced,
        refreshKey,
        triggerRefresh,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error("useApp must be used within an AppProvider");
  }
  return context;
}
