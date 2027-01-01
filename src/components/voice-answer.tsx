"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Mic, Square, Volume2 } from "lucide-react";
import { answerLimit, transcribe } from "@/lib/mock-interview";
import { deviceDictation, supportsDeviceMic, type Dictation } from "@/lib/device-dictation";

// Recognition is still prefixed on some browsers and absent from TypeScript's DOM library.
type Recognizer = Dictation & {
    lang: string; continuous: boolean; interimResults: boolean;
};
type SpeechWindow = Window & {
    SpeechRecognition?: new () => Recognizer;
    webkitSpeechRecognition?: new () => Recognizer;
};
function recognition() {
    const browser = window as SpeechWindow;
    return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}
function canPlay() {
    return !!window.speechSynthesis && !!window.SpeechSynthesisUtterance;
}
const subscribe = () => () => {};
const unsupported = () => false;
// Retain the working microphone mode across questions, only for this page.
let preferDevice = true;
let preferredInput = "";
function rememberMode(device: boolean) { preferDevice = device; }
function rememberInput(id: string) { preferredInput = id; }
const playbackError = "Couldn’t play the question. Read it above or tap Play question to retry.";
const micErrors: Record<string, string> = {
    "not-allowed": "Microphone access was denied. Allow it in site settings or type your answer.",
    "service-not-allowed": "Speech recognition is blocked. You can type instead.",
    "audio-capture": "No microphone available. Check your input device or type instead.",
    "no-input": "The microphone stopped sending audio. Check mute or choose another microphone and try again.",
    "decoder-stalled": "Transcription stopped responding. Try browser speech or type your answer.",
    "no-speech": "No speech detected. Try speaking closer to the microphone or type instead.",
    "network": "Browser speech couldn’t connect. Try your phone or laptop’s keyboard dictation, or type here.",
    "device-error": "Device dictation couldn’t start. Check your connection for the first download, or try keyboard dictation.",
    "language-not-supported": "English dictation is unavailable on this device. Please type your answer.",
};
const micError = "Dictation stopped. You can edit your answer or try the microphone again.";
const duration = 90;

type Input = { id: string; label: string };

function useInputs(enabled: boolean, listening: boolean) {
    const [inputs, setInputs] = useState<Input[]>([]);
    useEffect(() => {
        const devices = navigator.mediaDevices;
        if (!enabled || !devices?.enumerateDevices) return;
        let cancelled = false;
        async function list() {
            const all = await devices.enumerateDevices().catch(() => []);
            if (cancelled) return;
            setInputs(all.filter(d => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default")
                .map((d, i) => ({ id: d.deviceId, label: d.label || "Microphone " + (i + 1) })));
        }
        void list();
        devices.addEventListener("devicechange", list);
        return () => {
            cancelled = true;
            devices.removeEventListener("devicechange", list);
        };
    }, [enabled, listening]); // Permission on first use reveals the available microphones.
    return inputs;
}

function TimeLeft() {
    const [seconds, setSeconds] = useState(duration);
    useEffect(() => {
        const until = Date.now() + duration * 1000;
        const timer = window.setInterval(() => setSeconds(Math.max(0, Math.ceil((until - Date.now()) / 1000))), 1000);
        return () => window.clearInterval(timer);
    }, []);
    return <span role="timer" aria-label="Dictation time left"
        className={"font-semibold tabular-nums " + (seconds <= 10 ? "text-rose-700" : "text-slate-600")}>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} left
    </span>;
}

type Props = {
    id: string; describedBy: string; question: string; label: string; autoRead?: boolean;
    value: string; onChange: (answer: string) => void; limit?: number;
    disabled: boolean; locked?: boolean; focus?: (field: HTMLTextAreaElement | null) => void;
    children: ReactNode;
};

export function ReadQuestions({ checked, change }: { checked: boolean; change: (checked: boolean) => void }) {
    const supported = useSyncExternalStore(subscribe, canPlay, unsupported);
    return supported && <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-indigo-100 bg-white px-4 py-3 text-indigo-950">
        <Volume2 size={20} aria-hidden />
        <span className="flex-1 font-semibold">Read questions aloud</span>
        <input type="checkbox" className="size-5 accent-indigo-600" checked={checked} onChange={e => change(e.target.checked)} />
    </label>;
}

// Mount one per question. Only the visible, active recognizer can update its own draft.
export function VoiceAnswer({ id, describedBy, question, label, autoRead, value, onChange, limit = answerLimit,
    disabled, locked, focus, children }: Props) {
    const native = useSyncExternalStore(subscribe, () => !!recognition() && window.isSecureContext, unsupported);
    const local = useSyncExternalStore(subscribe, supportsDeviceMic, unsupported);
    const [selected, setSelected] = useState(() => preferDevice);
    const device = local && (selected || !native);
    const canListen = native || local;
    const playback = useSyncExternalStore(subscribe, canPlay, unsupported);
    const utterance = useRef<SpeechSynthesisUtterance | null>(null);
    const mic = useRef<Dictation | null>(null);
    const timeout = useRef<number | undefined>(undefined);
    const noWords = useRef<number | undefined>(undefined);
    const meter = useRef<HTMLProgressElement>(null);
    const [inputId, setInputId] = useState(() => preferredInput);
    const [inputName, setInputName] = useState("");
    const [inputHint, setInputHint] = useState("");
    const [speaking, setSpeaking] = useState(false);
    const [status, setStatus] = useState<"idle" | "preparing" | "starting" | "listening" | "stopping">("idle");
    const [interim, setInterim] = useState(false);
    const [notice, setNotice] = useState("");
    const active = status !== "idle";
    const listening = status === "listening";
    const inputs = useInputs(device, listening);

    function chooseInput(id: string) {
        rememberInput(id);
        setInputId(id);
        setNotice("");
    }

    function chooseDevice(enabled: boolean) {
        rememberMode(enabled);
        setSelected(enabled);
        setNotice("");
    }

    const silence = useCallback(() => {
        if (!utterance.current) return;
        utterance.current = null;
        window.speechSynthesis.cancel();
        setSpeaking(false);
    }, []);

    const play = useCallback(() => {
        if (!canPlay() || mic.current || document.hidden) return;
        silence();
        setNotice("");
        const speech = new SpeechSynthesisUtterance(question);
        utterance.current = speech;
        speech.lang = "en-IN";
        speech.rate = 0.95;
        speech.onend = () => {
            if (utterance.current !== speech) return;
            utterance.current = null;
            setSpeaking(false);
        };
        speech.onerror = () => {
            if (utterance.current !== speech) return;
            utterance.current = null;
            setSpeaking(false);
            setNotice(playbackError);
        };
        setSpeaking(true);
        try { window.speechSynthesis.speak(speech); }
        catch { silence(); setNotice(playbackError); }
    }, [question, silence]);

    const finish = useCallback((message: string, abort = true) => {
        const current = mic.current;
        if (!current) return;
        mic.current = null;
        window.clearTimeout(timeout.current);
        window.clearTimeout(noWords.current);
        setStatus("idle");
        setInterim(false);
        setNotice(message);
        if (abort) {
            try { current.abort(); } catch { /* The browser may already have stopped recognition. */ }
        }
    }, []);

    useEffect(() => {
        function stop() {
            silence();
            finish("Microphone stopped. Check the draft before continuing.");
        }
        function visibility() { if (document.hidden) stop(); }
        document.addEventListener("visibilitychange", visibility);
        window.addEventListener("pagehide", stop);
        return () => {
            document.removeEventListener("visibilitychange", visibility);
            window.removeEventListener("pagehide", stop);
            stop();
        };
    }, [finish, silence]);

    useEffect(() => {
        // Defer by one frame so a discarded mount never starts speaking.
        const frame = window.requestAnimationFrame(() => { if (autoRead) play(); });
        return () => window.cancelAnimationFrame(frame);
    }, [autoRead, play]);

    useEffect(() => {
        if (disabled || locked) silence();
    }, [disabled, locked, silence]);

    function stopListening(stalled = false) {
        if (!mic.current) return;
        if (status === "starting" || status === "preparing") return finish("Microphone cancelled.");
        setStatus("stopping");
        window.clearTimeout(timeout.current);
        window.clearTimeout(noWords.current);
        // Most engines provide one last result after stop(). Never strand an answer if onend is lost.
        timeout.current = window.setTimeout(() => {
            if (stalled && local && !device) {
                chooseDevice(true);
                finish("Browser speech returned no words. Try Use device mic and speak again.");
            } else finish("Check the last words before continuing.");
        }, device ? 8000 : 2500);
        try { mic.current.stop(); }
        catch { finish(micError); }
    }

    function listen() {
        const Recognition = recognition();
        if (mic.current || document.hidden) return;
        silence();
        setNotice("");
        setInputHint("");
        setInputName("");
        let receivedWords = false;
        let heardSound = false;
        let lastSignal = 0;
        let started = 0;
        try {
            const waiting = () => {
                window.clearTimeout(timeout.current);
                setStatus("starting");
                timeout.current = window.setTimeout(() => finish("Microphone access timed out. Type or try again."), 30000);
            };
            let engine: Dictation;
            if (device) {
                setStatus("preparing");
                engine = deviceDictation({
                    inputId, askPermission: waiting, onInput: setInputName,
                    onLevel(level) {
                        if (meter.current) meter.current.value = level;
                        const now = performance.now();
                        if (level >= 12) {
                            heardSound = true;
                            lastSignal = now;
                        }
                        if (now - lastSignal > 4000) {
                            setInputHint("No mic signal. Check mute or stop and choose another microphone.");
                        } else if (!receivedWords && heardSound && now - started > 6500) {
                            setInputHint("Sound detected, but no words yet. Speak in English or stop and try keyboard dictation.");
                        } else if (!receivedWords && heardSound) {
                            setInputHint("Sound detected · transcribing…");
                        } else setInputHint("");
                    },
                });
                timeout.current = window.setTimeout(() => finish(micErrors["device-error"]), 125000);
            } else if (Recognition) {
                const browser = new Recognition();
                browser.lang = "en-IN";
                browser.continuous = true;
                browser.interimResults = true;
                engine = browser;
                waiting();
            } else return;
            mic.current = engine;
            engine.onstart = () => {
                if (mic.current !== engine) return;
                window.clearTimeout(timeout.current);
                started = lastSignal = performance.now();
                setStatus("listening");
                timeout.current = window.setTimeout(() => stopListening(), duration * 1000);
                // Some browsers report a successful start, then never return text or an error.
                if (!device && local) noWords.current = window.setTimeout(() => {
                    if (mic.current === engine && !receivedWords) stopListening(true);
                }, 9000);
            };
            engine.onresult = event => {
                if (mic.current !== engine || !event.results.length) return;
                if (!Array.from(event.results).some(part => part[0].transcript.trim())) return;
                receivedWords = true;
                window.clearTimeout(noWords.current);
                setInputHint("");
                const draft = transcribe(value, event.results, limit);
                onChange(draft.value);
                setInterim(draft.interim);
                if (draft.full) finish("Character limit reached. Review the end of your answer.");
            };
            engine.onerror = event => {
                if (mic.current !== engine) return;
                if (device && (event.error === "no-input" || event.error === "audio-capture")) {
                    chooseInput("");
                    finish(micErrors[event.error]);
                } else if (device && event.error === "no-speech") {
                    finish(heardSound ? "Sound detected, but no words were recognized. Try again or use keyboard dictation."
                        : "No mic signal. Check mute or choose another microphone before you retry.");
                } else if (!device && local && event.error === "no-speech") {
                    chooseDevice(true);
                    finish("Browser speech returned no words. Try Use device mic and speak again.");
                } else if (!device && local && ["network", "service-not-allowed", "language-not-supported"].includes(event.error)) {
                    chooseDevice(true);
                    finish("Browser speech couldn’t connect. Tap Use device mic and wait for Listening before speaking again.");
                } else finish(micErrors[event.error] ?? micError);
            };
            engine.onend = () => {
                if (mic.current !== engine) return;
                if (!device && local && !receivedWords) {
                    chooseDevice(true);
                    finish("Browser speech returned no words. Try Use device mic and speak again.", false);
                } else finish("Mic off. Check your words or tap the mic to add more.", false);
            };
            engine.start();
        } catch {
            finish(micError);
            setNotice(micError);
        }
    }

    const hint = status === "preparing" ? "Preparing device dictation… First download is about 48 MB. Your mic is off."
        : status === "starting" ? "Waiting for microphone access…"
        : status === "stopping" ? "Finishing transcript…"
        : listening ? (interim ? "Listening · live draft" : device ? "Listening · on device" : "Listening · browser speech")
        : notice;
    const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50";
    return <>
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                {canListen && <button type="button" disabled={disabled || locked || status === "stopping" || (!active && value.length >= limit)}
                    className={button + (active ? " bg-rose-600 text-white hover:bg-rose-700" : " bg-indigo-100 text-indigo-900 hover:bg-indigo-200")}
                    onClick={active ? () => stopListening() : listen}>
                    {active ? <Square size={15} fill="currentColor" aria-hidden /> : <Mic size={17} aria-hidden />}
                    {status === "preparing" ? "Cancel" : active ? "Stop mic" : device ? "Use device mic" : "Use mic"}
                </button>}
                {playback && <button type="button" disabled={disabled || active || locked}
                    className={button + " border border-slate-200 bg-white text-slate-800 hover:bg-slate-50"}
                    onClick={speaking ? silence : play}>
                    {speaking ? <Square size={15} fill="currentColor" aria-hidden /> : <Volume2 size={17} aria-hidden />}
                    {speaking ? "Stop playback" : "Play question"}
                </button>}
            </div>
            {device && !active && inputs.length > 0 && <label className="block text-xs font-medium text-slate-700">
                Microphone
                <select className="mt-1 block w-full min-w-0 max-w-full truncate rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                    value={inputId} disabled={disabled || locked} onChange={event => chooseInput(event.target.value)}>
                    <option value="">System default</option>
                    {inputs.map(input => <option key={input.id} value={input.id}>{input.label}</option>)}
                </select>
            </label>}
            {!active && <div className="text-xs leading-5 text-slate-600">
                {!canListen ? "Live dictation is unavailable here. Try Chrome or Safari, keyboard dictation or typing."
                    : device ? "On-device English · 90 seconds per turn. First download about 48 MB. Audio stays on this device."
                    : "English · 90 seconds per turn. Your browser may send audio to its speech service. Recruvia only receives text."}
                {local && native && <button type="button" disabled={disabled || locked} onClick={() => chooseDevice(!device)}
                    className="block min-h-9 font-semibold text-indigo-700 hover:underline">
                    {device ? "Switch to browser speech" : "Switch to device dictation"}
                </button>}
            </div>}
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span role="status" className="flex items-center gap-2 font-medium text-indigo-900 empty:hidden">
                    {status === "listening" && <span className="size-2 shrink-0 rounded-full bg-rose-600 motion-safe:animate-pulse" aria-hidden />}
                    {hint}
                </span>
                {listening && <TimeLeft />}
            </div>
            {device && listening && <div className="min-w-0 space-y-1 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                <div className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 truncate" title={inputName}>{inputName || "Microphone"}</span>
                    <progress aria-label="Microphone input level" ref={meter} max="100" value={0}
                        className="h-2 w-2/5 overflow-hidden rounded-full accent-emerald-600" />
                </div>
                <p role="status" className="font-medium empty:hidden">{inputHint}</p>
            </div>}
            <div className="flex justify-between gap-2">
                <label className="font-semibold text-slate-900" htmlFor={id}>{label}</label>
                <span className="text-xs tabular-nums text-slate-600">{value.length} / {limit}</span>
            </div>
            <textarea id={id} ref={focus} aria-describedby={describedBy} maxLength={limit} rows={4} disabled={disabled || locked}
                readOnly={active} value={value} onChange={e => onChange(e.target.value)}
                placeholder={active ? "Your words will appear here…" : "Explain your thinking with a specific example…"}
                className={"block w-full rounded-xl border bg-white p-3 text-base leading-relaxed text-slate-950 focus:outline-indigo-600 "
                    + (active ? "border-indigo-400 ring-4 ring-indigo-50" : "border-slate-300")} />
        </div>
        <fieldset className="min-w-0 space-y-3" disabled={active || disabled}>{children}</fieldset>
    </>;
}
