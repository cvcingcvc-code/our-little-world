"use client";

import React, { useState } from "react";
import { Lock, Heart, Sparkles, Eye, EyeOff, ArrowRight, ShieldCheck } from "lucide-react";
import { useApp } from "@/context/AppContext";

export default function PasswordGate() {
  const { unlockWithPasscode } = useApp();
  const [passcode, setPasscode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim() || submitting) return;

    setSubmitting(true);
    setErrorMsg("");

    const result = await unlockWithPasscode(passcode);
    if (!result.ok) {
      setErrorMsg(result.error || "暗号不对哦，再试试吧 ♡");
      setSubmitting(false);
    }
  };

  return (
    <div className="relative z-20 min-h-dvh w-full flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md relative">
        {/* 顶部柔光装饰光晕 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 w-64 h-32 rounded-full bg-gradient-to-r from-[#F6A9CD]/40 via-[#A995D0]/35 to-[#FFE3B5]/35 blur-3xl"
        />

        {/* 主玻璃卡片 */}
        <div className="relative rounded-[30px] border border-[#F6A9CD]/55 bg-white/75 dark:bg-[#241E3F]/78 backdrop-blur-2xl shadow-[0_24px_70px_-18px_rgba(74,47,108,0.45)] p-7 sm:p-9 space-y-6 overflow-hidden">
          {/* 顶部樱花渐变丝带细边 */}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#A995D0] via-[#F6A9CD] to-[#FFE3B5]"
          />

          {/* 徽章与锁图标 */}
          <div className="flex flex-col items-center text-center space-y-3 pt-1">
            <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#FFD1DC]/45 dark:bg-[#F6A9CD]/18 border border-[#F6A9CD]/55 text-[11px] font-cinzel tracking-[0.18em] text-[#8E3261] dark:text-[#FFE0EC]">
              <Sparkles className="w-3 h-3 text-[#F47FA9]" />
              <span>PRIVATE ARCHIVE · 专属双人秘境</span>
              <Sparkles className="w-3 h-3 text-[#F47FA9]" />
            </div>

            <div className="relative w-16 h-16 rounded-2xl bg-gradient-to-br from-[#F6A9CD] via-[#F47FA9] to-[#A995D0] flex items-center justify-center shadow-[0_12px_28px_-6px_rgba(244,127,169,0.6)]">
              <Lock className="w-7 h-7 text-white" />
              <span className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-white dark:bg-[#292445] border border-[#F6A9CD]/70 flex items-center justify-center shadow-sm">
                <Heart className="w-3.5 h-3.5 text-[#F47FA9] fill-[#F47FA9]" />
              </span>
            </div>

            <div className="space-y-1.5">
              <h1 className="text-2xl sm:text-[26px] font-serif-sc font-semibold tracking-wide text-[var(--theme-text-primary)]">
                Our Little World
              </h1>
              <p className="text-xs sm:text-[13px] font-serif-sc text-[var(--theme-text-secondary)] leading-relaxed">
                冬天很冷，幸好有你。<br />
                输入属于你们两人的专属暗号，开启冬日恋爱博物馆。
              </p>
            </div>
          </div>

          {/* 密码表单 */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="olw-passcode-input"
                className="block text-xs font-serif-sc text-[var(--theme-text-secondary)] pl-1"
              >
                双人专属暗号
              </label>
              <div className="relative">
                <input
                  id="olw-passcode-input"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  autoFocus
                  required
                  value={passcode}
                  onChange={(e) => {
                    setPasscode(e.target.value);
                    if (errorMsg) setErrorMsg("");
                  }}
                  placeholder="请输入专属暗号..."
                  className="romantic-input w-full pr-11 py-3 text-sm tracking-wider"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "隐藏暗号" : "显示暗号"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-[var(--theme-text-secondary)] hover:text-[#F47FA9] transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-2xl bg-rose-500/12 border border-rose-400/45 text-xs font-serif-sc text-rose-600 dark:text-rose-200 text-center"
              >
                {errorMsg}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !passcode.trim()}
              className="w-full btn-shoujo-primary py-3 rounded-full text-sm font-serif-sc font-medium tracking-wider cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              <span>{submitting ? "正在验证专属暗号..." : "解锁我们的小世界 ♡"}</span>
              {!submitting && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {/* 底部安全说明 */}
          <div className="pt-2 border-t border-[#F6A9CD]/25 flex items-center justify-center gap-1.5 text-[11px] font-serif-sc text-[var(--theme-text-secondary)]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#F47FA9] shrink-0" />
            <span>服务端加密验证 · 解锁后本机 30 天内自动免输进入</span>
          </div>
        </div>
      </div>
    </div>
  );
}
