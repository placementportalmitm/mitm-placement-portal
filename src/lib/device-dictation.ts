import type { KaldiRecognizer, Model } from "vosk-browser";
import type { SpeechResults } from "./mock-interview";

export type Dictation = {
    onstart: () => void;
    onend: () => void;
    onerror: (event: { error: string }) => void;
    onresult: (event: { results: SpeechResults }) => void;
    start(): void;
    stop(): void;
    abort(): void;
};

type Runtime = { Vosk?: { Model: typeof Model } };
let pending: Promise<Model> | undefined;
let idle: number | undefined;
let users = 0;

export function supportsDeviceMic() {
    return window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && !!window.AudioWorkletNode
        && !!window.AudioContext && typeof WebAssembly !== "undefined";
}

async function loadModel() {
    const browser = window as Window & Runtime;
    if (!browser.Vosk) {
        await new Promise<void>((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "/dictation/vosk-0.0.8.js";
            script.onload = () => resolve();
            script.onerror = () => { script.remove(); reject(new Error("Speech engine unavailable")); };
            document.head.append(script);
        });
    }
    const model = new browser.Vosk!.Model("/dictation/vosk-model-small-en-us-0.15.tar.gz", -1);
    return new Promise<Model>((resolve, reject) => {
        let settled = false;
        const timeout = window.setTimeout(failed, 120000);
        function failed() {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            model.terminate();
            reject(new Error("Speech model unavailable"));
        }
        model.on("error", failed);
        model.on("load", message => {
            if (message.event !== "load" || !message.result) return failed();
            settled = true;
            clearTimeout(timeout);
            resolve(model);
        });
    });
}

// Reuse the model across questions but release its memory after the interview goes idle.
function acquire() {
    users++;
    clearTimeout(idle);
    pending ??= loadModel().catch(error => { pending = undefined; throw error; });
    return pending;
}
function release() {
    if (--users > 0) return;
    idle = window.setTimeout(() => {
        void pending?.then(model => model.terminate(), () => {});
        pending = undefined;
    }, 120000);
}

function captureError(error: unknown) {
    if (!(error instanceof DOMException)) return "device-error";
    if (["NotAllowedError", "SecurityError"].includes(error.name)) return "not-allowed";
    if (["NotReadableError", "NotFoundError", "OverconstrainedError"].includes(error.name)) return "audio-capture";
    return "device-error";
}

// Measure the original signal, then lift quiet inputs without clipping loud consonants.
// A slow gain increase avoids pumping between syllables. Never amplify a silent channel.
export function micSignal() {
    let gain = 1;
    return (samples: Float32Array) => {
        let peak = 0, energy = 0;
        for (const value of samples) {
            peak = Math.max(peak, Math.abs(value));
            energy += value * value;
        }
        if (!peak) return 0;
        const rms = Math.sqrt(energy / samples.length);
        const target = Math.max(1, Math.min(16, 0.25 / peak));
        gain = Math.min(target, gain * 1.5);
        if (gain > 1) {
            for (let i = 0; i < samples.length; i++) samples[i] *= gain;
        }
        // Map roughly -65 to -15 dBFS to the input meter.
        return Math.max(0, Math.min(100, Math.round(130 + 40 * Math.log10(rms))));
    };
}

type InputOptions = {
    inputId: string;
    askPermission: () => void;
    onInput: (label: string) => void;
    onLevel: (level: number) => void;
};

// Audio stays in this tab. Stop the input tracks before waiting for the decoder's last result.
export function deviceDictation({ inputId, askPermission, onInput, onLevel }: InputOptions): Dictation {
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let node: AudioWorkletNode | undefined;
    let decoder: KaldiRecognizer | undefined;
    let closed = false;
    let stopping = false;
    let acquired = false;
    let outstanding = 0;
    let flushed = false;
    let confirmed = "";
    let last = "";
    const signal = micSignal();
    let watchdog: number | undefined;

    function disconnect() {
        window.clearInterval(watchdog);
        stream?.getTracks().forEach(track => track.stop());
        stream = undefined;
        node?.disconnect();
        node?.port.close();
        node = undefined;
        if (context) void context.close().catch(() => {});
        context = undefined;
    }
    function abort() {
        if (closed) return;
        closed = true;
        disconnect();
        decoder?.remove();
        decoder = undefined;
        if (acquired) release();
    }
    function fail(error: string) {
        if (closed) return;
        abort();
        engine.onerror({ error });
    }
    let lastReply = 0;
    function result(words: string, final: boolean) {
        if (closed) return;
        lastReply = performance.now();
        outstanding--;
        const transcript = [confirmed, words.trim()].filter(Boolean).join(" ");
        if (final) confirmed = transcript;
        if (words.trim() && (last !== transcript || final)) {
            last = transcript;
            engine.onresult({ results: [{ 0: { transcript }, isFinal: final }] });
        }
        if (!closed && flushed && outstanding === 0) {
            if (!last) return fail("no-speech");
            abort();
            engine.onend();
        }
    }
    async function open() {
        context = new AudioContext();
        acquired = true;
        const [model] = await Promise.all([acquire(), context.resume(), context.audioWorklet.addModule("/voice-input.js")]);
        if (closed) return;
        askPermission();
        const input = await navigator.mediaDevices.getUserMedia({
            audio: {
                channelCount: 1, echoCancellation: true, autoGainControl: true, noiseSuppression: false,
                ...(inputId ? { deviceId: { exact: inputId } } : {}),
            }, video: false,
        });
        if (closed) {
            input.getTracks().forEach(track => track.stop());
            return;
        }
        stream = input;
        const track = input.getAudioTracks()[0];
        if (!track || track.readyState === "ended") return fail("audio-capture");
        onInput(track.label);
        const rate = context.sampleRate;
        decoder = new model.KaldiRecognizer(rate);
        decoder.on("error", () => fail("device-error"));
        decoder.on("partialresult", event => {
            if (event.event === "partialresult") result(event.result.partial, false);
        });
        decoder.on("result", event => {
            if (event.event === "result") result(event.result.text, true);
        });
        node = new AudioWorkletNode(context, "voice-input", {
            channelCount: 1, channelCountMode: "explicit", numberOfInputs: 1, numberOfOutputs: 1,
        });
        node.onprocessorerror = () => fail("device-error");
        let lastFrame = performance.now();
        let started = false;
        lastReply = lastFrame;
        watchdog = window.setInterval(() => {
            if (closed || stopping) return;
            const now = performance.now();
            if (now - lastFrame > 4500 || track.muted) return fail("no-input");
            if (outstanding && now - lastReply > 8000) fail("decoder-stalled");
        }, 1000);
        node.port.onmessage = ({ data }: MessageEvent<Float32Array | null>) => {
            if (!decoder || closed || flushed) return;
            try {
                outstanding++;
                if (data === null) {
                    flushed = true;
                    disconnect();
                    decoder.retrieveFinalResult();
                } else {
                    lastFrame = performance.now();
                    if (!started) {
                        started = true;
                        engine.onstart();
                    }
                    onLevel(signal(data));
                    decoder.acceptWaveformFloat(data, rate);
                }
            } catch { fail("device-error"); }
        };
        track.onended = () => { if (!stopping) fail("audio-capture"); };
        context.createMediaStreamSource(stream).connect(node).connect(context.destination);
    }
    const engine: Dictation = {
        onstart() {}, onresult() {}, onend() {}, onerror() {},
        start() { void open().catch(error => fail(captureError(error))); },
        stop() {
            if (closed || stopping) return;
            stopping = true;
            stream?.getTracks().forEach(track => track.stop());
            node?.port.postMessage("flush");
        },
        abort,
    };
    return engine;
}
