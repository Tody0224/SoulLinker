/**
 * AudioWorkletProcessor de baixa latência para o áudio estéreo (47860 Hz) do Nintendo DS.
 * Recebe blocos Int16 intercalados (L, R, L, R...) do core WebAssembly e alimenta um ring buffer fixo.
 */
const RING_FRAMES = 32768; // ~680ms de margem estéreo, zero alocações no loop de áudio

class NdsAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = new Float32Array(RING_FRAMES);
    this.right = new Float32Array(RING_FRAMES);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.buffered = 0;

    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.buffered = 0;
        return;
      }
      if (data instanceof Int16Array) {
        const frames = data.length >> 1;
        // Se acumular latência acima de ~180ms, descarta excedente antigo para manter sincronia A/V
        if (this.buffered + frames > 9000) {
          const drop = this.buffered + frames - 4096;
          if (drop > 0 && drop < this.buffered) {
            this.readIdx = (this.readIdx + drop) & (RING_FRAMES - 1);
            this.buffered -= drop;
          }
        }
        const scale = 1 / 32768;
        let w = this.writeIdx;
        for (let i = 0; i < frames; i++) {
          this.left[w] = data[i * 2] * scale;
          this.right[w] = data[i * 2 + 1] * scale;
          w = (w + 1) & (RING_FRAMES - 1);
        }
        this.writeIdx = w;
        this.buffered = Math.min(RING_FRAMES, this.buffered + frames);
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outL = output[0];
    const outR = output[1] || outL;
    const len = outL.length;

    if (this.buffered >= len) {
      let r = this.readIdx;
      for (let i = 0; i < len; i++) {
        outL[i] = this.left[r];
        outR[i] = this.right[r];
        r = (r + 1) & (RING_FRAMES - 1);
      }
      this.readIdx = r;
      this.buffered -= len;
    } else {
      let r = this.readIdx;
      const avail = this.buffered;
      for (let i = 0; i < avail; i++) {
        outL[i] = this.left[r];
        outR[i] = this.right[r];
        r = (r + 1) & (RING_FRAMES - 1);
      }
      for (let i = avail; i < len; i++) {
        outL[i] = 0;
        outR[i] = 0;
      }
      this.readIdx = r;
      this.buffered = 0;
    }

    return true;
  }
}

registerProcessor('nds-audio-processor', NdsAudioProcessor);
