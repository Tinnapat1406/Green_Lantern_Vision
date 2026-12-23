"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useHandTracking } from "../hooks/useHandTracking";
import { useRingDetection } from "../hooks/useRingDetection";
import { RingScene } from "./RingScene";
import { FINGERS } from "@/app/lib/fingers";
import { GestureGuide } from "./GestureGuide";
import { useDemoHand } from "../hooks/useDemoHand";
import { setMuted, unlock } from "@/app/lib/sound";

// Settings that survive a reload. localStorage is unavailable during SSR and
// may throw in private modes — reads and writes are both guarded.
function loadPref(key: string, fallback: boolean): boolean {
  if (typeof window === "undefined") return fallback;
  try {
    const v = window.localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}
function savePref(key: string, value: boolean) {
  try {
    window.localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // storage full or blocked — the toggle still works for this session
  }
}



export function CameraFeed() {
    const videoRef = useRef<HTMLVideoElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const snapshotRef = useRef<(() => void) | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const [status, setStatus] = useState("starting");
    const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
    const [cameraId, setCameraId] = useState<string>(() => {
        if (typeof window === "undefined") return "";
        try { return window.localStorage.getItem("glv.camera") ?? ""; } catch { return ""; }
    });
    const [aspect, setAspect] = useState(16 / 9);
    const { gesture, handRef, modelReady, modelFailed, retryModel } = useHandTracking(videoRef, status === "ready");
    const [manualRing, setManualRing] = useState(() => loadPref("glv.ring", false));
    const  detectFinger = useRingDetection(videoRef, handRef, status === "ready" && !manualRing);
    const ringFinger = manualRing ? FINGERS[2] : detectFinger
    const loading = status === "starting" || (status === "ready" && !modelReady && !modelFailed);
    const cameraFailed = status === "denied" || status === "error";

    // Demo: clicking a gesture in the guide previews its construct.
    // With no hand in view, a ghost hand floats in the middle of the frame instead.
    const [demo, setDemo] = useState<string | null>(null);
    const sceneHandRef = useDemoHand(handRef, demo !== null);
    const sceneGesture = demo ?? gesture;
    const sceneFinger = ringFinger ?? (demo ? FINGERS[2] : null);

    function toggleDemo(next: string) {
        setDemo(demo === next ? null : next);
    }

    // Sound is on by default, but the browser keeps audio silent until the first
    // user gesture — the one-time pointer-down unlocks it, no separate click needed.
    const [soundOn, setSoundOn] = useState(() => loadPref("glv.sound", true));
    useEffect(() => {
        setMuted(!soundOn);  // apply the restored preference to the audio engine
    }, [soundOn]);
    function toggleSound() {
        unlock();
        savePref("glv.sound", !soundOn);
        setSoundOn(!soundOn);
    }
    useEffect(() => {
        const once = () => unlock();
        window.addEventListener("pointerdown", once, { once: true });
        return () => window.removeEventListener("pointerdown", once);
    }, []);

    // Keyboard shortcuts for a demo machine: M mute, R ring mode, S snapshot.
    // Keydown also counts as the user gesture that unlocks audio.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.target instanceof HTMLElement && e.target.closest("input, select, textarea")) return;
            const k = e.key.toLowerCase();
            if (k === "m") { unlock(); setSoundOn((on) => { savePref("glv.sound", !on); setMuted(on); return !on; }); }
            else if (k === "r") setManualRing((prev) => { savePref("glv.ring", !prev); return !prev; });
            else if (k === "s") snapshotRef.current?.();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const startCamera = useCallback(async (deviceId?: string) => {
        try {
            streamRef.current?.getTracks().forEach((track) => track.stop());
            const stream = await navigator.mediaDevices.getUserMedia({
                video: deviceId
                    ? { width: 1280, height: 720, deviceId: { exact: deviceId } }
                    : { width: 1280, height: 720, facingMode: "user" },
            });
            const video = videoRef.current;
            if (!video) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
            streamRef.current = stream;
            video.srcObject = stream;
            await video.play();
            setAspect(video.videoWidth / video.videoHeight);
            setStatus("ready");
            const devices = await navigator.mediaDevices.enumerateDevices();
            setCameras(devices.filter((d) => d.kind === "videoinput"));
        } catch (err) {
            setStatus(err instanceof DOMException && err.name === "NotAllowedError" ? "denied" : "error");
        }
    }, []);

    useEffect(() => {
        startCamera(cameraId || undefined).catch(() => startCamera());

        return() => {
            streamRef.current?.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only; camera switches go through pickCamera
    }, []);

    // One PNG of what the user sees: the mirrored camera frame with the
    // construct layer composited on top, downloaded directly.
    function snapshot() {
        const video = videoRef.current;
        if (!video || video.videoWidth === 0) return;
        const out = document.createElement("canvas");
        out.width = video.videoWidth;
        out.height = video.videoHeight;
        const ctx = out.getContext("2d");
        if (!ctx) return;
        ctx.translate(out.width, 0);
        ctx.scale(-1, 1); // the <video> is CSS-mirrored; mirror the pixels to match
        ctx.drawImage(video, 0, 0, out.width, out.height);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const overlay = stageRef.current?.querySelector("canvas");
        if (overlay) ctx.drawImage(overlay, 0, 0, out.width, out.height);
        out.toBlob((blob) => {
            if (!blob) return;
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `green-lantern-${Date.now()}.png`;
            a.click();
            URL.revokeObjectURL(url);
        }, "image/png");
    }

    useEffect(() => {
        snapshotRef.current = snapshot; // keep the shortcut pointing at the fresh closure
    });

    function pickCamera(id: string) {
        setCameraId(id);
        try { window.localStorage.setItem("glv.camera", id); } catch {}
        void startCamera(id || undefined);
    }

    return(
         <div className="flex h-screen w-screen items-center justify-center bg-black">
            <div
            ref={stageRef}
            className="relative"
            style={{ aspectRatio: aspect, width: `min(100vw, ${aspect * 100}vh)` }}
            >
            <video
                ref={videoRef}
                playsInline
                muted
                className="h-full w-full -scale-x-100"
            />
            <RingScene handRef={sceneHandRef} gesture={sceneGesture} ringFinger={sceneFinger} />
            {cameras.length > 1 && (
                <select
                    aria-label="Camera"
                    value={cameraId}
                    onChange={(e) => pickCamera(e.target.value)}
                    className="absolute top-12 left-4 max-w-56 rounded border border-white/30 bg-black/50 px-2 py-1 font-mono text-xs text-white/80"
                >
                    <option value="">Default camera</option>
                    {cameras.map((c, i) => (
                        <option key={c.deviceId} value={c.deviceId}>
                            {c.label || `Camera ${i + 1}`}
                        </option>
                    ))}
                </select>
            )}
            <p className="absolute top-4 left-4 font-mono text-green-400">
                {status} · {gesture ?? "no hand"} · ring: {ringFinger?.name ?? "none"}{demo && ` · demo: ${demo}`}
            </p>

            <button onClick={() => setManualRing((prev) => { savePref("glv.ring", !prev); return !prev; })}
                className={`absolute top-4 right-4 rounded-full border px-4 py-2 font-mono text-sm transition ${
                manualRing
                ? "border-green-400 bg-green-400/20 text-green-300 shadow-[0_0_12px_#39ff14]"
                : "border-white/30 bg-black/50 text-white/70"
            }`}>
                {manualRing ? "Ring: On" : "Ring: Auto"}
            </button>

            <button onClick={toggleSound}
                className={`absolute top-16 right-4 rounded-full border px-4 py-2 font-mono text-sm transition ${
                soundOn
                ? "border-green-400 bg-green-400/20 text-green-300 shadow-[0_0_12px_#39ff14]"
                : "border-white/30 bg-black/50 text-white/70"
            }`}>
                {soundOn ? "Sound: On" : "Sound: Off"}
            </button>

            <button onClick={snapshot} aria-label="Save a snapshot"
                className="absolute top-28 right-4 rounded-full border border-white/30 bg-black/50 px-4 py-2 font-mono text-sm text-white/70 transition hover:border-green-400 hover:text-green-300">
                📸 Snap
            </button>

            <p className="absolute bottom-4 right-4 font-mono text-xs text-white/30">
                M sound · R ring · S snap
            </p>

            <GestureGuide active={sceneGesture} demo={demo} onDemo={toggleDemo} />

            {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/80">
                    <p className="animate-pulse font-mono text-xl text-green-400">
                        {status === "starting" && "Starting camera..."}
                        {status === "ready" && !modelReady && "Loading model..."}
                    </p>
                </div>
            )}

            {modelFailed && !demo && (
                <div className="absolute inset-x-0 top-1/3 flex flex-col items-center gap-4">
                    <p className="font-mono text-xl text-green-400">
                        Failed to load the hand-tracking model.
                    </p>
                    <button
                        onClick={retryModel}
                        className="rounded-full border border-green-400 bg-green-400/20 px-4 py-2 font-mono text-sm text-green-300 transition hover:bg-green-400/30"
                    >
                        Try again
                    </button>
                    <p className="font-mono text-sm text-white/40">
                        Check your connection — the model loads from a CDN
                    </p>
                </div>
            )}

            {/* The camera failed, but the click-to-preview demo needs no camera,
                so leave the gesture guide reachable instead of covering everything. */}
            {cameraFailed && !demo && (
                <div className="absolute inset-x-0 top-1/3 flex flex-col items-center gap-4">
                    <p className="font-mono text-xl text-green-400">
                        {status === "denied" ? "Camera access denied." : "Error starting camera."}
                    </p>
                    <button
                        onClick={() => {
                            setStatus("starting");
                            startCamera();
                        }}
                        className="rounded-full border border-green-400 bg-green-400/20 px-4 py-2 font-mono text-sm text-green-300 transition hover:bg-green-400/30"
                    >
                        Try again
                    </button>
                    <p className="font-mono text-sm text-white/40">
                        Or click a gesture in the guide to preview it without a camera
                    </p>
                </div>
            )}
            </div>
        </div>
    );
}
