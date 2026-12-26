/**
 * AudioWorkletProcessor de baixa latência para o áudio estéreo (47860 Hz) do Nintendo DS.
 * Recebe blocos Int16 intercalados (L, R, L, R...) do core WebAssembly e alimenta um ring buffer fixo
 * auto-recuperável (imune a overflow, corrupção de ponteiros ou travamento pós Fast-Forward).
 */
const RING_FRAMES = 32768; // Potência de 2 (~680ms estéreo), zero alocações no loop de áudio
const RING_MASK = RING_FRAMES - 1;
const MAX_BUFFERED_FRAMES = 7680; // ~160ms máximo antes de aparar excedente antigo
const TARGET_BUFFERED_FRAMES = 3072; // ~64ms alvo após aparo para manter sincronia A/V
const FADE_SAMPLES = 32;

class NdsAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left = new Float32Array(RING_FRAMES);
    this.right = new Float32Array(RING_FRAMES);
    this.readIdx = 0;
    this.writeIdx = 0;
    this.buffered = 0;
    this.lastL = 0;
    this.lastR = 0;
    this.fadeRemaining = 0;
    this.fadeStartL = 0;
    this.fadeStartR = 0;

    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.buffered = 0;
        this.lastL = 0;
        this.lastR = 0;
        this.fadeRemaining = 0;
        this.fadeStartL = 0;
        this.fadeStartR = 0;
        return;
      }
      if (data instanceof Int16Array) {
        this._pushSamples(data);
      }
    };
  }

  _pushSamples(data) {
    const totalFrames = data.length >> 1;
    if (totalFrames <= 0) return;

    const scale = 1 / 32768;

    // Se um bloco único for enorme (ex.: pico pós Fast-Forward), mantém apenas o trecho mais recente
    let srcStartFrame = 0;
    let frames = totalFrames;
    if (frames > TARGET_BUFFERED_FRAMES && frames > MAX_BUFFERED_FRAMES) {
      srcStartFrame = frames - TARGET_BUFFERED_FRAMES;
      frames = TARGET_BUFFERED_FRAMES;
      this.readIdx = 0;
      this.writeIdx = 0;
      this.buffered = 0;
      this.fadeStartL = this.lastL;
      this.fadeStartR = this.lastR;
      this.fadeRemaining = FADE_SAMPLES;
    } else if (this.buffered + frames > MAX_BUFFERED_FRAMES) {
      const desiredDrop = this.buffered + frames - TARGET_BUFFERED_FRAMES;
      if (desiredDrop >= this.buffered) {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.buffered = 0;
      } else if (desiredDrop > 0) {
        this.readIdx = (this.readIdx + desiredDrop) & RING_MASK;
        this.buffered -= desiredDrop;
      }
      this.fadeStartL = this.lastL;
      this.fadeStartR = this.lastR;
      this.fadeRemaining = FADE_SAMPLES;
    }

    // Garantia adicional: nunca deixar escrita alcançar leitura dentro do ring buffer
    if (this.buffered + frames > RING_FRAMES) {
      const overflow = this.buffered + frames - RING_FRAMES;
      this.readIdx = (this.readIdx + overflow) & RING_MASK;
      this.buffered = Math.max(0, this.buffered - overflow);
    }

    let w = this.writeIdx;
    for (let i = 0; i < frames; i++) {
      const s = (srcStartFrame + i) * 2;
      this.left[w] = data[s] * scale;
      this.right[w] = data[s + 1] * scale;
      w = (w + 1) & RING_MASK;
    }
    this.writeIdx = w;
    this.buffered += frames;
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outL = output[0];
    const outR = output[1] || outL;
    const len = outL.length;

    const avail = Math.min(this.buffered, len);
    let r = this.readIdx;
    for (let i = 0; i < avail; i++) {
      let l = this.left[r];
      let ri = this.right[r];
      if (this.fadeRemaining > 0) {
        const t = this.fadeRemaining / FADE_SAMPLES;
        l = l * (1 - t) + this.fadeStartL * t;
        ri = ri * (1 - t) + this.fadeStartR * t;
        this.fadeRemaining--;
      }
      outL[i] = l;
      outR[i] = ri;
      this.lastL = l;
      this.lastR = ri;
      r = (r + 1) & RING_MASK;
    }
    this.readIdx = r;
    this.buffered -= avail;

    // Underrun suave: decai exponencialmente até silêncio em vez de gerar estalo/zumbido
    if (avail < len) {
      let l = this.lastL;
      let ri = this.lastR;
      for (let i = avail; i < len; i++) {
        l *= 0.85;
        ri *= 0.85;
        if (Math.abs(l) < 1e-5) l = 0;
        if (Math.abs(ri) < 1e-5) ri = 0;
        outL[i] = l;
        outR[i] = ri;
      }
      this.lastL = l;
      this.lastR = ri;
    }

    return true;
  }
}

registerProcessor('nds-audio-processor', NdsAudioProcessor);
