"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import mqtt, { MqttClient } from "mqtt";
import { AnalyzeSoundResponseData, PreferenceSoundType, SoundType } from "@/types/api";

export const MQTT_BROKER_WSS = "wss://broker.hivemq.com:8884/mqtt";
export const MQTT_BROKER_WS = "ws://broker.hivemq.com:8000/mqtt";
export const TOPIC_TELEMETRY = "soundmask_kel02/node1/telemetry";
export const TOPIC_STATUS = "soundmask_kel02/node1/status";
export const TOPIC_CMD_RECORD = "soundmask_kel02/command/record";
export const TOPIC_RESULT_READY = "soundmask_kel02/result/ready";

export const QUIET_LIMIT_DB = 60.0;
export const NOISE_THRESHOLD_DB = 70.0;
export const RECORD_DURATION_S = 30;
const NODE1_OFFLINE_TIMEOUT_MS = 10000;
const AUTO_RECORD_COOLDOWN_MS = 45000;
const MAX_HISTORY_POINTS = 30;

export type IotDashboardState =
  | "connecting"
  | "monitoring"
  | "recommend_mask"
  | "recording"
  | "analyzing"
  | "ready"
  | "failed";

export type EnvNoiseStatus = "quiet" | "moderate" | "noisy";

export interface IotSoundProfileOption {
  id: string;
  label: string;
  apiSound: SoundType;
  dbType: PreferenceSoundType;
}

export const IOT_SOUND_PROFILES: IotSoundProfileOption[] = [
  { id: "default_noise", label: "Default Noise", apiSound: "default", dbType: "default" },
  { id: "rain", label: "Rain", apiSound: "rain_real", dbType: "rain" },
  { id: "sea_waves", label: "Sea Waves", apiSound: "sea_waves_real", dbType: "sea_waves" },
  { id: "wind", label: "Wind", apiSound: "wind_real", dbType: "wind" },
  { id: "water_stream", label: "Water Stream", apiSound: "water_stream_real", dbType: "water_stream" },
];

function getMqttBrokerUrl(): string {
  if (typeof window !== "undefined" && window.location.protocol === "http:") {
    return MQTT_BROKER_WS;
  }
  return MQTT_BROKER_WSS;
}

export function findProfileByApiSound(apiSound?: string): IotSoundProfileOption {
  return (
    IOT_SOUND_PROFILES.find((p) => p.apiSound === apiSound || p.dbType === apiSound) ??
    IOT_SOUND_PROFILES[1] // default ke Rain sesuai Node 2 DEFAULT_SOUND_PROFILE ("rain_real")
  );
}

export interface LedIndicators {
  red: boolean;
  yellow: boolean;
  green: boolean;
}

export function getLedIndicators(
  state: IotDashboardState,
  currentDb: number | null,
  recommendMask: boolean
): LedIndicators {
  switch (state) {
    case "connecting":
      return { red: false, yellow: true, green: false };
    case "recommend_mask":
      return { red: true, yellow: false, green: false };
    case "recording":
      return { red: true, yellow: true, green: false };
    case "analyzing":
      return { red: false, yellow: true, green: true };
    case "ready":
      return { red: false, yellow: false, green: true };
    case "failed":
      return { red: true, yellow: false, green: false };
    case "monitoring":
    default:
      if (recommendMask || (currentDb !== null && currentDb >= NOISE_THRESHOLD_DB)) {
        return { red: true, yellow: false, green: false };
      }
      if (currentDb !== null && currentDb >= QUIET_LIMIT_DB) {
        return { red: false, yellow: true, green: false };
      }
      return { red: false, yellow: false, green: true };
  }
}

export function useIotSoundscape(selectedApiSound: SoundType) {
  const [state, setState] = useState<IotDashboardState>("connecting");
  const [mqttConnected, setMqttConnected] = useState(false);
  const [node1Online, setNode1Online] = useState(false);
  const [deviceId, setDeviceId] = useState("ESP32_S3_NODE1_01");
  const [currentDb, setCurrentDb] = useState<number | null>(null);
  const [envStatus, setEnvStatus] = useState<EnvNoiseStatus>("quiet");
  const [recommendMask, setRecommendMask] = useState(false);
  const [dbHistory, setDbHistory] = useState<number[]>([]);
  const [recordProgressSec, setRecordProgressSec] = useState(0);
  const [activeApiSound, setActiveApiSound] = useState<SoundType>(selectedApiSound);
  const [analysisResult, setAnalysisResult] = useState<AnalyzeSoundResponseData | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [autoRecordOnNoise, setAutoRecordOnNoise] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  const clientRef = useRef<MqttClient | null>(null);
  const stateRef = useRef<IotDashboardState>(state);
  const selectedSoundRef = useRef<SoundType>(selectedApiSound);
  const autoRecordRef = useRef<boolean>(autoRecordOnNoise);
  const lastSeenRef = useRef<number>(0);
  const lastAutoTriggerRef = useRef<number>(0);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    selectedSoundRef.current = selectedApiSound;
  }, [selectedApiSound]);

  useEffect(() => {
    autoRecordRef.current = autoRecordOnNoise;
  }, [autoRecordOnNoise]);

  const startNode1Recording = useCallback((sound?: SoundType, source = "web_dashboard") => {
    const client = clientRef.current;
    if (!client || !client.connected) {
      setErrorMessage("MQTT broker is not connected yet.");
      setState("failed");
      return false;
    }

    const targetSound = sound ?? selectedSoundRef.current;
    const payload = JSON.stringify({
      action: "start_record",
      sound: targetSound,
      texture_mix: 0.8,
      whiten: 1,
      source,
    });

    client.publish(TOPIC_CMD_RECORD, payload);
    setActiveApiSound(targetSound);
    setErrorMessage("");
    setAnalysisResult(null);
    setRecordProgressSec(0);
    setRecommendMask(false);
    setState("recording");
    return true;
  }, []);

  const stopNode1Recording = useCallback(() => {
    const client = clientRef.current;
    if (!client || !client.connected) return false;

    const payload = JSON.stringify({
      action: "stop_record",
      source: "web_dashboard",
    });
    client.publish(TOPIC_CMD_RECORD, payload);
    return true;
  }, []);

  const resetToMonitor = useCallback(() => {
    setErrorMessage("");
    setAnalysisResult(null);
    setRecordProgressSec(0);
    setRecommendMask(false);
    lastAutoTriggerRef.current = Date.now();
    setState(clientRef.current?.connected ? "monitoring" : "connecting");
  }, []);

  // Pantau status online/offline Node 1 berdasarkan heartbeat telemetri terakhir
  useEffect(() => {
    const interval = setInterval(() => {
      const busy = stateRef.current === "recording" || stateRef.current === "analyzing";
      if (busy) {
        setNode1Online(true);
        return;
      }
      if (lastSeenRef.current > 0 && Date.now() - lastSeenRef.current <= NODE1_OFFLINE_TIMEOUT_MS) {
        setNode1Online(true);
      } else {
        setNode1Online(false);
      }
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const brokerUrl = getMqttBrokerUrl();
    const clientId = `WEB_SOUNDSCAPE_${Math.random().toString(16).slice(2, 10)}`;

    const client = mqtt.connect(brokerUrl, {
      clientId,
      protocolVersion: 4, 
      clean: true,
      keepalive: 30,
      reconnectPeriod: 3000,
      connectTimeout: 10000,
    });
    clientRef.current = client;

    client.on("connect", () => {
      setMqttConnected(true);
      setErrorMessage("");
      client.subscribe([TOPIC_TELEMETRY, TOPIC_STATUS, TOPIC_CMD_RECORD, TOPIC_RESULT_READY], { qos: 0 });
      setState((prev) => (prev === "connecting" || prev === "failed" ? "monitoring" : prev));
    });

    client.on("reconnect", () => {
      setMqttConnected(false);
    });

    client.on("close", () => {
      setMqttConnected(false);
    });

    client.on("offline", () => {
      setMqttConnected(false);
    });

    client.on("error", (err) => {
      const msg = err?.message || "Failed to connect to MQTT WebSocket broker.";
      console.warn("MQTT error:", msg);
      setMqttConnected(false);
      setErrorMessage(msg);
    });

    client.on("message", (topic, messageBuffer) => {
      const raw = messageBuffer.toString("utf-8").trim();
      let doc: any;
      try {
        const firstBrace = raw.indexOf("{");
        const lastBrace = raw.lastIndexOf("}");
        const cleanJson =
          firstBrace >= 0 && lastBrace > firstBrace ? raw.slice(firstBrace, lastBrace + 1) : raw;
        doc = JSON.parse(cleanJson);
      } catch {
        console.warn("Gagal parse JSON MQTT dari topik:", topic);
        return;
      }

      if (topic === TOPIC_TELEMETRY) {
        const now = Date.now();
        lastSeenRef.current = now;
        setLastUpdatedAt(now);
        setNode1Online(true);
        if (doc.device_id) setDeviceId(String(doc.device_id));

        const dbVal = typeof doc.db === "number" ? doc.db : Number(doc.db);
        const validDb = Number.isFinite(dbVal) ? dbVal : 40.0;
        setCurrentDb(validDb);
        setDbHistory((prev) => [...prev.slice(-(MAX_HISTORY_POINTS - 1)), validDb]);

        const rawStatus = String(doc.status || "").toLowerCase();
        if (rawStatus === "noisy" || rawStatus === "moderate" || rawStatus === "quiet") {
          setEnvStatus(rawStatus);
        } else if (validDb >= NOISE_THRESHOLD_DB) {
          setEnvStatus("noisy");
        } else if (validDb >= QUIET_LIMIT_DB) {
          setEnvStatus("moderate");
        } else {
          setEnvStatus("quiet");
        }

        const isRecMask = Boolean(doc.recommend_mask);
        setRecommendMask(isRecMask);

        const cur = stateRef.current;
        if (cur === "connecting" || cur === "monitoring" || cur === "recommend_mask") {
          if (isRecMask) {
            if (
              autoRecordRef.current &&
              Date.now() - lastAutoTriggerRef.current > AUTO_RECORD_COOLDOWN_MS
            ) {
              lastAutoTriggerRef.current = Date.now();
              startNode1Recording(selectedSoundRef.current, "web_auto_noise");
            } else {
              setState("recommend_mask");
            }
          } else {
            setState("monitoring");
          }
        }
      } else if (topic === TOPIC_CMD_RECORD) {
        if (doc.action === "start_record") {
          if (doc.sound) {
            const matched = findProfileByApiSound(String(doc.sound));
            setActiveApiSound(matched.apiSound);
          }
          if (doc.source !== "web_dashboard" && doc.source !== "web_auto_noise") {
            setErrorMessage("");
            setAnalysisResult(null);
            setRecordProgressSec(0);
            setRecommendMask(false);
            setState("recording");
          }
        }
      } else if (topic === TOPIC_STATUS) {
        const now = Date.now();
        lastSeenRef.current = now;
        setLastUpdatedAt(now);
        setNode1Online(true);
        if (doc.device_id) setDeviceId(String(doc.device_id));
        if (doc.sound) {
          const matched = findProfileByApiSound(String(doc.sound));
          setActiveApiSound(matched.apiSound);
        }

        const st = String(doc.status || "").toLowerCase();
        const prog = Number(doc.progress_s ?? 0);

        if (st === "recording") {
          setRecordProgressSec(Number.isFinite(prog) ? prog : 0);
          setRecommendMask(false);
          setErrorMessage("");
          setState("recording");
        } else if (st === "uploading") {
          setRecordProgressSec(Number.isFinite(prog) ? prog : RECORD_DURATION_S);
          setState("analyzing");
        } else if (st === "ready") {
          setRecordProgressSec(RECORD_DURATION_S);
          setState((prev) => (prev === "ready" ? "ready" : "analyzing"));
        } else if (st === "error") {
          setErrorMessage(
            doc.message || "Node 1 failed to upload or analyze the recorded audio."
          );
          lastAutoTriggerRef.current = Date.now();
          setState("failed");
        } else if (st === "monitoring") {
          setState((prev) =>
            prev === "recording" || prev === "analyzing" ? "monitoring" : prev
          );
        }
      } else if (topic === TOPIC_RESULT_READY) {
        const now = Date.now();
        lastSeenRef.current = now;
        setLastUpdatedAt(now);
        setNode1Online(true);

        if (doc.requested_sound) {
          const matched = findProfileByApiSound(String(doc.requested_sound));
          setActiveApiSound(matched.apiSound);
        }

        const data: AnalyzeSoundResponseData | undefined =
          doc?.data && doc?.data?.audio?.url ? doc.data : doc?.audio?.url ? doc : undefined;

        if (data) {
          setAnalysisResult(data);
          setErrorMessage("");
          setRecommendMask(false);
          lastAutoTriggerRef.current = Date.now();
          setState("ready");
        } else {
          setErrorMessage(doc?.message || "Invalid sound mask result received from Node 1.");
          setState("failed");
        }
      }
    });

    return () => {
      client.end(true);
      clientRef.current = null;
    };
  }, [startNode1Recording]);

  return {
    state,
    mqttConnected,
    node1Online,
    deviceId,
    currentDb,
    envStatus,
    recommendMask,
    dbHistory,
    recordProgressSec,
    activeApiSound,
    analysisResult,
    errorMessage,
    autoRecordOnNoise,
    lastUpdatedAt,
    setAutoRecordOnNoise,
    startNode1Recording,
    stopNode1Recording,
    resetToMonitor,
  };
}
