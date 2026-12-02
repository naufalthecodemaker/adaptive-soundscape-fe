"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Music,
  Pause,
  Radio,
  Volume2,
  Wifi,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import Navbar from "@/components/layout/Navbar";
import MobileDrawer from "@/components/layout/MobileDrawer";
import { useAuth } from "@/context/AuthContext";
import { resolveAudioUrl, saveSoundMask } from "@/lib/api";
import {
  IOT_SOUND_PROFILES,
  NOISE_THRESHOLD_DB,
  QUIET_LIMIT_DB,
  RECORD_DURATION_S,
  findProfileByApiSound,
  getLedIndicators,
  useIotSoundscape,
} from "@/hooks/useIotSoundscape";

export default function IotDashboardPage() {
  const router = useRouter();
  const { user } = useAuth();

  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [selectedProfileId, setSelectedProfileId] = useState<string>("rain");

  // Audio player untuk hasil Sound Mask dari Node 1
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playError, setPlayError] = useState("");

  // Modal Save to Library (sama seperti flow Home)
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [title, setTitle] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);

  // Sinkronkan default profile dari Settings user jika login
  useEffect(() => {
    const pref = IOT_SOUND_PROFILES.find((p) => p.dbType === user?.sound_preference_default);
    if (pref) setSelectedProfileId(pref.id);
  }, [user?.sound_preference_default]);

  const selectedProfile =
    IOT_SOUND_PROFILES.find((p) => p.id === selectedProfileId) ?? IOT_SOUND_PROFILES[1];

  const iot = useIotSoundscape(selectedProfile.apiSound);
  const activeProfile = findProfileByApiSound(iot.activeApiSound);
  const leds = getLedIndicators(iot.state, iot.currentDb, iot.recommendMask);

  // Siapkan audio player otomatis saat hasil Sound Mask tiba dari Node 1
  useEffect(() => {
    if (iot.state === "ready" && iot.analysisResult?.audio?.url) {
      audioElRef.current?.pause();
      const audio = new Audio(resolveAudioUrl(iot.analysisResult.audio.url));
      audio.loop = true;
      audio.onplay = () => {
        setIsPlaying(true);
        setPlayError("");
      };
      audio.onpause = () => setIsPlaying(false);
      audio.onerror = () => {
        setIsPlaying(false);
        setPlayError("Failed to load generated sound mask audio.");
      };
      audioElRef.current = audio;
      setPlayError("");
      setSavedNotice(false);
    } else {
      audioElRef.current?.pause();
      audioElRef.current = null;
      setIsPlaying(false);
    }

    return () => {
      audioElRef.current?.pause();
    };
  }, [iot.state, iot.analysisResult]);

  const togglePlay = () => {
    const el = audioElRef.current;
    if (!el) return;
    if (isPlaying) {
      el.pause();
    } else {
      el.play().catch((err) => {
        setPlayError(err.message || "Failed to play audio.");
      });
    }
  };

  const handleSaveToLibrary = () => {
    if (!user) {
      router.push("/auth");
      return;
    }
    setSaveError("");
    setShowSaveModal(true);
  };

  const handleConfirmSave = async () => {
    if (!iot.analysisResult) return;
    if (!title.trim()) {
      setSaveError("Please enter a title.");
      return;
    }
    setIsSaving(true);
    setSaveError("");
    try {
      const res = await saveSoundMask({
        title: title.trim(),
        sound_type: activeProfile.dbType,
        analysis: JSON.stringify(iot.analysisResult.analysis),
        r2_key: iot.analysisResult.audio.key,
      });
      if (!res.success) throw new Error(res.message || "Failed to save.");
      setShowSaveModal(false);
      setTitle("");
      setSavedNotice(true);
    } catch (err: any) {
      setSaveError(err.message || "Failed to save to library.");
    } finally {
      setIsSaving(false);
    }
  };

  const getBackgroundColor = () => {
    switch (iot.state) {
      case "recording":
      case "analyzing":
        return "bg-[#0c1527]"; // Dark Blue (sama seperti Home)
      case "failed":
        return "bg-[#220d0d]"; // Dark Maroon Red (sama seperti Home)
      case "ready":
        return "bg-[#0b1d14]"; // Dark Green (sama seperti Home)
      case "recommend_mask":
        return "bg-[#241315]"; // Warm Dark Alert saat ruangan bising >= 70 dB
      default:
        return "bg-[#13141c]"; // Default Theme Dark
    }
  };

  const dbPercent =
    iot.currentDb === null
      ? 0
      : Math.max(0, Math.min(100, ((iot.currentDb - 30) / (110 - 30)) * 100));

  const recordPercent = Math.min(100, (iot.recordProgressSec / RECORD_DURATION_S) * 100);

  // Koordinat SVG sparkline untuk 30 pembacaan dB terakhir
  const sparklinePoints = (() => {
    if (iot.dbHistory.length < 2) return "";
    const w = 280;
    const h = 48;
    return iot.dbHistory
      .map((db, idx) => {
        const x = (idx / (iot.dbHistory.length - 1)) * w;
        const clamped = Math.max(30, Math.min(110, db));
        const y = h - ((clamped - 30) / 80) * h;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  })();

  const envBadge = (() => {
    if (iot.state === "connecting") {
      return {
        label: "CONNECTING",
        sub: "Connecting to HiveMQ Broker...",
        badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      };
    }
    if (!iot.node1Online && iot.currentDb === null) {
      return {
        label: "STANDBY",
        sub: "Waiting for Node 1 I2S sensor telemetry...",
        badgeClass: "bg-gray-500/15 text-gray-300 border-gray-600/40",
      };
    }
    if (iot.recommendMask || iot.state === "recommend_mask") {
      return {
        label: "NOISY · REC: GEN MASK",
        sub: "Sustained noise >= 70 dB detected",
        badgeClass: "bg-red-500/20 text-red-300 border-red-500/40",
      };
    }
    if (iot.currentDb !== null && iot.currentDb >= QUIET_LIMIT_DB) {
      return {
        label: "MODERATE",
        sub: "Active Monitoring (160 MHz)",
        badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      };
    }
    return {
      label: "QUIET",
      sub: "Power Save: Light Sleep (80 MHz)",
      badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    };
  })();

  const isMonitoringView =
    iot.state === "connecting" ||
    iot.state === "monitoring" ||
    iot.state === "recommend_mask";

  return (
    <div
      className={`min-h-screen flex flex-col transition-colors duration-500 ${getBackgroundColor()}`}
    >
      <Navbar
        onOpenMobileMenu={() => setIsMobileMenuOpen(true)}
        onResetHome={() => {
          audioElRef.current?.pause();
        }}
      />
      <MobileDrawer isOpen={isMobileMenuOpen} onClose={() => setIsMobileMenuOpen(false)} />

      <main className="flex-1 w-full max-w-xl mx-auto px-4 py-4 md:py-6 flex flex-col items-center">
        {/* HEADER STATUS BAR (MIRROR HEADER OLED NODE 2 + 3 LED INDIKATOR) */}
        <div className="w-full rounded-2xl bg-[#181924]/75 border border-gray-800/80 px-4 py-3 mb-6 backdrop-blur-sm">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-purple-400" />
              <span className="text-xs md:text-sm font-semibold tracking-wider text-indigo-100 uppercase">
                Sound Mask Monitor
              </span>
            </div>

            <div className="flex items-center gap-3">
              {/* 3 Hardware LED Indicators (Mirror Node 2: Red / Yellow / Green) */}
              <div
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/30 border border-gray-800"
                title="Node 2 Status LEDs (Red / Yellow / Green)"
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full transition-all ${
                    leds.red
                      ? "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)] animate-pulse"
                      : "bg-red-950/80"
                  }`}
                />
                <span
                  className={`w-2.5 h-2.5 rounded-full transition-all ${
                    leds.yellow
                      ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]"
                      : "bg-amber-950/80"
                  }`}
                />
                <span
                  className={`w-2.5 h-2.5 rounded-full transition-all ${
                    leds.green
                      ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                      : "bg-emerald-950/80"
                  }`}
                />
              </div>

              {/* MQTT Pill */}
              <div
                className={`flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border ${
                  iot.mqttConnected
                    ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                    : "bg-amber-500/10 text-amber-300 border-amber-500/30"
                }`}
              >
                {iot.mqttConnected ? (
                  <Wifi className="w-3 h-3" />
                ) : (
                  <WifiOff className="w-3 h-3" />
                )}
                <span>MQTT {iot.mqttConnected ? "ON" : "OFF"}</span>
              </div>
            </div>
          </div>

          <div className="mt-2 pt-2 border-t border-gray-800/70 flex items-center justify-between text-[11px] text-gray-400">
            <div className="flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-gray-500" />
              <span>Node 1 Mic ({iot.deviceId})</span>
            </div>
            <span className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  iot.node1Online ? "bg-emerald-400" : "bg-gray-600"
                }`}
              />
              <span className={iot.node1Online ? "text-emerald-300" : "text-gray-500"}>
                {iot.node1Online ? "Online" : "Offline / Standby"}
              </span>
            </span>
          </div>
        </div>

        {/* ============================================================ */}
        {/* 1. MONITORING / CONNECTING / RECOMMEND MASK VIEW             */}
        {/* ============================================================ */}
        {isMonitoringView && (
          <div className="w-full flex flex-col items-center">
            {/* Live Decibel & Telemetry Card (Mirror OLED Node 2 Monitoring Screen) */}
            <div
              className={`w-full rounded-2xl p-5 mb-6 border transition-all ${
                iot.recommendMask || iot.state === "recommend_mask"
                  ? "bg-red-950/35 border-red-500/40 shadow-[0_0_30px_rgba(239,68,68,0.12)]"
                  : "bg-[#181924]/70 border-gray-800/80"
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-gray-400 mb-1 flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5" />
                    Ambient Noise Level
                  </p>
                  <div className="flex items-baseline gap-1.5">
                    <span
                      className={`text-4xl md:text-5xl font-bold tabular-nums tracking-tight ${
                        iot.recommendMask ||
                        (iot.currentDb !== null && iot.currentDb >= NOISE_THRESHOLD_DB)
                          ? "text-red-300"
                          : iot.currentDb !== null && iot.currentDb >= QUIET_LIMIT_DB
                          ? "text-amber-200"
                          : "text-white"
                      }`}
                    >
                      {iot.currentDb !== null ? iot.currentDb.toFixed(1) : "--.-"}
                    </span>
                    <span className="text-sm font-medium text-gray-400">dB</span>
                  </div>
                </div>

                <div className="flex flex-col items-end text-right">
                  <span
                    className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${envBadge.badgeClass}`}
                  >
                    {envBadge.label}
                  </span>
                  <span className="text-[11px] text-gray-400 mt-1.5">{envBadge.sub}</span>
                </div>
              </div>

              {/* Gauge Bar 30 - 110 dB dengan marker 60 dB & 70 dB */}
              <div className="mt-4">
                <div className="relative h-2.5 w-full rounded-full bg-gray-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      iot.currentDb !== null && iot.currentDb >= NOISE_THRESHOLD_DB
                        ? "bg-gradient-to-r from-amber-400 to-red-500"
                        : iot.currentDb !== null && iot.currentDb >= QUIET_LIMIT_DB
                        ? "bg-gradient-to-r from-emerald-400 to-amber-400"
                        : "bg-emerald-400"
                    }`}
                    style={{ width: `${dbPercent}%` }}
                  />
                  {/* Marker 60 dB (37.5%) & 70 dB (50%) */}
                  <div
                    className="absolute top-0 bottom-0 w-[1.5px] bg-white/40"
                    style={{ left: "37.5%" }}
                    title="Quiet limit: 60 dB"
                  />
                  <div
                    className="absolute top-0 bottom-0 w-[1.5px] bg-red-300/80"
                    style={{ left: "50%" }}
                    title="Noise threshold: 70 dB"
                  />
                </div>
                <div className="flex justify-between text-[10px] text-gray-500 mt-1 tabular-nums">
                  <span>30 dB</span>
                  <span>60 dB (Moderate)</span>
                  <span className="text-red-400/80">70 dB (Noisy)</span>
                  <span>110 dB</span>
                </div>
              </div>

              {/* Live Sparkline 30s */}
              {iot.dbHistory.length >= 2 && (
                <div className="mt-4 pt-3 border-t border-gray-800/70">
                  <div className="flex items-center justify-between text-[10px] text-gray-500 mb-1">
                    <span>Live Acoustic History</span>
                    <span>Last {iot.dbHistory.length}s</span>
                  </div>
                  <svg
                    viewBox="0 0 280 48"
                    className="w-full h-12 overflow-visible"
                    preserveAspectRatio="none"
                  >
                    {/* Garis threshold 70 dB */}
                    <line
                      x1="0"
                      y1="24"
                      x2="280"
                      y2="24"
                      stroke="rgba(248,113,113,0.35)"
                      strokeDasharray="4 4"
                      strokeWidth="1"
                    />
                    <polyline
                      fill="none"
                      stroke={
                        iot.recommendMask || iot.envStatus === "noisy"
                          ? "#f87171"
                          : iot.envStatus === "moderate"
                          ? "#fbbf24"
                          : "#34d399"
                      }
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={sparklinePoints}
                    />
                  </svg>
                </div>
              )}

              {/* Banner Rekomendasi saat Bising (Mirror OLED: "NOISY! Rec: Gen Mask / [TEKAN TOMBOL REKAM]") */}
              {(iot.recommendMask || iot.state === "recommend_mask") && (
                <div className="mt-4 flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-red-500/15 border border-red-500/35 text-red-200 text-xs">
                  <AlertTriangle className="w-4 h-4 text-red-400 flex-shrink-0" />
                  <span>
                    <strong>NOISY!</strong> Ambient noise exceeded 70 dB for 5s. Tap the
                    record button below (or press Node 2 button) to generate a sound mask.
                  </span>
                </div>
              )}
            </div>

            {/* TOMBOL RECORD NODE 1 (Gaya identik dengan RecordButton Home Page) */}
            <p
              onClick={() => iot.mqttConnected && iot.startNode1Recording(selectedProfile.apiSound)}
              className={`text-base md:text-lg font-medium mb-5 tracking-wide transition-colors ${
                iot.recommendMask || iot.state === "recommend_mask"
                  ? "text-red-200 cursor-pointer hover:text-white"
                  : "text-gray-300 cursor-pointer hover:text-white"
              }`}
            >
              {iot.recommendMask || iot.state === "recommend_mask"
                ? "Tap to record & mask (Node 1)"
                : "Tap to record via Node 1"}
            </p>

            <button
              onClick={() => iot.startNode1Recording(selectedProfile.apiSound)}
              disabled={!iot.mqttConnected}
              className={`cursor-pointer group relative w-40 h-40 md:w-48 md:h-48 rounded-full flex items-center justify-center transition-all duration-300 hover:scale-105 active:scale-95 disabled:opacity-40 ${
                iot.recommendMask || iot.state === "recommend_mask"
                  ? "drop-shadow-[0_0_28px_rgba(239,68,68,0.55)] animate-pulse"
                  : "hover:drop-shadow-[0_0_24px_rgba(168,85,247,0.45)]"
              }`}
            >
              <img
                src="/record-button.svg"
                alt="Record via Node 1"
                className="w-full h-full object-contain transition-transform duration-300"
              />
            </button>

            {!iot.node1Online && iot.mqttConnected && (
              <p className="mt-3 text-[11px] text-amber-300/80 text-center">
                Node 1 telemetry not detected yet — make sure ESP32-S3 Node 1 is powered on and
                connected to WiFi.
              </p>
            )}

            {/* SELECT PROFILE & AUTO-RECORD TOGGLE */}
            <div className="mt-7 w-full rounded-2xl bg-[#181924]/70 border border-gray-800/80 p-5">
              <h3 className="text-sm font-medium text-indigo-200 text-center mb-4">
                Select Sound Mask Profile
              </h3>
              <div className="grid grid-cols-2 gap-y-3 gap-x-4 text-xs text-gray-200 max-w-xs mx-auto">
                {IOT_SOUND_PROFILES.map((profile) => (
                  <label
                    key={profile.id}
                    className="flex items-center gap-2 cursor-pointer hover:text-white transition-colors"
                  >
                    <input
                      type="radio"
                      name="iot_sound_profile"
                      value={profile.id}
                      checked={selectedProfileId === profile.id}
                      onChange={(e) => setSelectedProfileId(e.target.value)}
                      className="w-3.5 h-3.5 accent-purple-400 bg-transparent border-gray-600 focus:ring-0 cursor-pointer"
                    />
                    <span>{profile.label}</span>
                  </label>
                ))}
              </div>

              {/* Auto-Record on Sustained Noise Toggle */}
              <div className="mt-5 pt-4 border-t border-gray-800/80 flex items-center justify-between gap-4">
                <div className="flex items-start gap-2.5">
                  <Zap className="w-4 h-4 text-amber-400 mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-xs font-medium text-gray-200">
                      Auto-record when noisy (&ge; 70 dB)
                    </p>
                    <p className="text-[11px] text-gray-500">
                      Automatically trigger Node 1 recording &amp; STFT analysis when sustained
                      noise is detected.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={iot.autoRecordOnNoise}
                  onClick={() => iot.setAutoRecordOnNoise(!iot.autoRecordOnNoise)}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                    iot.autoRecordOnNoise ? "bg-purple-600" : "bg-gray-700"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      iot.autoRecordOnNoise ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* 2. RECORDING STATE (DARK BLUE — MIRROR HOME & NODE 2 OLED)   */}
        {/* ============================================================ */}
        {iot.state === "recording" && (
          <div className="flex flex-col items-center w-full my-6">
            <h2 className="text-2xl md:text-3xl font-serif text-blue-100 mb-2 tracking-wider">
              Recording...
            </h2>
            <p className="text-xs text-blue-200/70 mb-8">
              Microphone: Node 1 I2S &middot; Profile: {activeProfile.label}
            </p>

            <button
              onClick={() => {
                if (iot.recordProgressSec >= 2) {
                  iot.stopNode1Recording();
                }
              }}
              className="cursor-pointer group relative w-44 h-44 md:w-52 md:h-52 rounded-full flex items-center justify-center transition-all duration-300 hover:scale-105 hover:drop-shadow-[0_0_24px_rgba(168,85,247,0.45)] active:scale-95"
            >
              <img
                src="/when-record-button.svg"
                alt="Recording via Node 1"
                className="w-full h-full object-contain animate-pulse"
              />
            </button>

            <p
              onClick={() => {
                if (iot.recordProgressSec >= 2) {
                  iot.stopNode1Recording();
                }
              }}
              className={`text-sm mt-8 mb-3 ${
                iot.recordProgressSec >= 2
                  ? "text-gray-200 cursor-pointer hover:text-white"
                  : "text-gray-400"
              }`}
            >
              {iot.recordProgressSec >= 2
                ? `Tap to stop & analyze (${iot.recordProgressSec}/${RECORD_DURATION_S}s)`
                : `Recording audio: ${iot.recordProgressSec}/${RECORD_DURATION_S}s`}
            </p>

            {/* Progress Bar 30 Detik */}
            <div className="w-56 md:w-64 h-3 bg-blue-950/80 rounded-full overflow-hidden border border-blue-500/30">
              <div
                className="h-full bg-blue-400 transition-all duration-300 ease-linear rounded-full"
                style={{ width: `${recordPercent}%` }}
              />
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* 3. ANALYZING / UPLOADING STATE (DARK BLUE)                   */}
        {/* ============================================================ */}
        {iot.state === "analyzing" && (
          <div className="flex flex-col items-center w-full my-6">
            <h2 className="text-2xl md:text-3xl font-serif text-blue-100 mb-2 tracking-wider">
              Analyzing...
            </h2>
            <p className="text-xs text-blue-200/70 mb-8 text-center">
              Uploading WAV from Node 1 &middot; Dynamic STFT Analysis ({activeProfile.label})
            </p>
            <div className="w-44 h-44 md:w-52 md:h-52 rounded-full border-[10px] border-blue-900/70 border-t-blue-200/70 animate-spin" />
            <p className="text-sm text-gray-300 mt-8">Please wait</p>
          </div>
        )}

        {/* ============================================================ */}
        {/* 4. FAILED STATE (DARK MAROON — MIRROR HOME)                  */}
        {/* ============================================================ */}
        {iot.state === "failed" && (
          <div className="flex flex-col items-center w-full my-6">
            <h2 className="text-2xl md:text-3xl font-serif text-red-300 mb-8 tracking-wider">
              Recording failed
            </h2>

            <button
              onClick={() => iot.startNode1Recording(selectedProfile.apiSound)}
              className="cursor-pointer group relative w-44 h-44 md:w-52 md:h-52 rounded-full flex items-center justify-center transition-all duration-300 hover:scale-105 hover:drop-shadow-[0_0_24px_rgba(248,113,113,0.4)] active:scale-95"
            >
              <img
                src="/record-failed.svg"
                alt="Recording failed"
                className="w-full h-full object-contain"
              />
            </button>

            <p
              onClick={() => iot.startNode1Recording(selectedProfile.apiSound)}
              className="text-sm text-red-200/80 mt-8 mb-3 cursor-pointer hover:text-white transition-colors"
            >
              Tap to try again
            </p>

            <div className="flex items-center gap-2 text-xs text-red-300 max-w-xs text-center px-4 py-2 rounded-lg bg-red-900/30 border border-red-500/20">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{iot.errorMessage || "Failed to record or analyze audio from Node 1."}</span>
            </div>

            <button
              onClick={iot.resetToMonitor}
              className="mt-5 text-xs text-red-200/70 hover:text-white underline underline-offset-4 transition-colors"
            >
              Back to Monitor
            </button>
          </div>
        )}

        {/* ============================================================ */}
        {/* 5. SOUND MASK READY STATE (DARK GREEN — MIRROR HOME)         */}
        {/* ============================================================ */}
        {iot.state === "ready" && (
          <div className="flex flex-col items-center w-full my-6">
            <h2 className="text-2xl md:text-3xl font-serif text-emerald-300 mb-1 tracking-wide">
              Sound Mask Ready!
            </h2>
            <p className="text-xs text-emerald-200/70 mb-8">
              Generated from Node 1 &middot; Mode: {activeProfile.label}
            </p>

            <button
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause" : "Play"}
              className={`cursor-pointer group relative w-44 h-44 md:w-52 md:h-52 rounded-full flex items-center justify-center transition-all duration-300 hover:scale-105 hover:drop-shadow-[0_0_24px_rgba(16,185,129,0.4)] active:scale-95 ${
                isPlaying ? "border-2 border-[#8AB28F]" : ""
              }`}
            >
              {isPlaying ? (
                <Pause className="w-20 h-20 md:w-24 md:h-24 text-[#8AB28F] fill-current" />
              ) : (
                <img
                  src="/big-play-button.svg"
                  alt="Play"
                  className="w-full h-full object-contain transition-transform duration-300"
                />
              )}
            </button>

            {playError && <p className="mt-4 text-xs text-red-300">{playError}</p>}

            {savedNotice && (
              <p className="mt-4 flex items-center gap-1.5 text-xs text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                Saved to your Library!
              </p>
            )}

            <button
              onClick={handleSaveToLibrary}
              className="mt-10 px-8 py-2.5 rounded-lg bg-green-700 hover:bg-green-600 text-white font-medium text-sm transition-colors active:scale-95"
            >
              Save to Library
            </button>

            <button
              onClick={() => {
                audioElRef.current?.pause();
                iot.resetToMonitor();
              }}
              className="mt-3 text-xs text-emerald-200/70 hover:text-white underline underline-offset-4 transition-colors"
            >
              Back to Monitor
            </button>
          </div>
        )}

        {/* MODAL SAVING (GLASSMORPHISM — IDENTIK DENGAN HOME) */}
        {showSaveModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/30 backdrop-blur-md">
            <div className="relative w-full max-w-xs p-6 rounded-2xl bg-white/10 backdrop-blur-xl border border-white/20 shadow-2xl flex flex-col items-center">
              <button
                onClick={() => setShowSaveModal(false)}
                aria-label="Close"
                className="absolute top-3 left-3 text-emerald-200 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="w-24 h-24 mt-4 mb-6 rounded-full border-2 border-emerald-100/70 bg-white/10 flex items-center justify-center">
                <Music className="w-10 h-10 text-emerald-100" />
              </div>

              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Title"
                maxLength={60}
                className="w-full px-3 py-1.5 rounded-lg bg-white/10 border border-emerald-200/40 text-sm text-white placeholder-emerald-100/50 outline-none focus:border-emerald-300"
              />

              {saveError && (
                <p className="mt-2 text-xs text-red-300 text-center">{saveError}</p>
              )}

              <button
                onClick={handleConfirmSave}
                disabled={isSaving}
                className="mt-4 px-10 py-1.5 rounded-lg bg-green-700 hover:bg-green-600 disabled:opacity-60 text-white text-sm font-medium transition-colors"
              >
                {isSaving ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        )}
      </main>

      <footer className="py-4 text-center text-xs text-gray-600" suppressHydrationWarning>
        Adaptive SoundScape 2026 &middot; IoT MQTT Integration
      </footer>
    </div>
  );
}
