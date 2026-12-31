// Batch mono PCM for the recognizer worker. The audio output stays silent.
class VoiceInput extends AudioWorkletProcessor {
    constructor() {
        super();
        this.buffer = new Float32Array(4096);
        this.offset = 0;
        this.finished = false;
        this.port.onmessage = () => {
            this.finished = true;
            if (this.offset) this.port.postMessage(this.buffer.slice(0, this.offset));
            this.port.postMessage(null);
        };
    }
    process(inputs) {
        if (this.finished) return false;
        const samples = inputs[0]?.[0];
        if (samples) {
            for (const sample of samples) {
                this.buffer[this.offset++] = sample;
                if (this.offset === this.buffer.length) {
                    this.port.postMessage(this.buffer);
                    this.offset = 0;
                }
            }
        }
        return true;
    }
}
registerProcessor("voice-input", VoiceInput);
