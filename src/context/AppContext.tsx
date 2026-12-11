"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import { verifyPasscode, setClientAuth } from "@/lib/auth";
import { pullCloudSnapshot } from "@/lib/cloudSync";

interface AppContextType {
  // 权限与模式
  isAuthenticated: boolean;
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
  // 已取消访客模式限制，访问即直接进入完整双人专属体验状态
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(true);
  const [isNightMode, setIsNightMode] = useState<boolean>(false);
  const [isSnowing, setIsSnowing] = useState<boolean>(true);
  const [isLowPerformance, setIsLowPerformance] = useState<boolean>(false);
  const [isBgmPlaying, setIsBgmPlaying] = useState<boolean>(false);
  const [isCloudSynced, setIsCloudSynced] = useState<boolean>(false);
  const [refreshKey, setRefreshKey] = useState<number>(0);

  // 初始化读取本地视觉偏好 + 自动同步 Netlify 云端双人共享数据
  useEffect(() => {
    setClientAuth(true);
    setIsAuthenticated(true);

    const savedNight = localStorage.getItem("olw_theme_night");
    if (savedNight) setIsNightMode(savedNight === "true");

    const savedSnow = localStorage.getItem("olw_theme_snow");
    if (savedSnow) setIsSnowing(savedSnow === "true");

    const savedPerf = localStorage.getItem("olw_theme_low_perf");
    if (savedPerf) setIsLowPerformance(savedPerf === "true");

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
      // 开启性能模式时自动关闭高频动效
      if (next) setIsSnowing(false);
      return next;
    });
  };

  const toggleBgm = () => {
    setIsBgmPlaying((prev) => !prev);
  };

  const triggerRefresh = () => {
    setRefreshKey((k) => k + 1);
  };

  return (
    <AppContext.Provider
      value={{
        isAuthenticated,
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
