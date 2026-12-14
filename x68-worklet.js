// YM2151 ライブ用 AudioWorklet。x68.wasm のイベント配列を「後ろへ書き足す」ことでリアルタイム演奏する。
// main→worklet: {t:'w',at,v:[addr,data,...]} (at=ctx秒, 0=即時) / {t:'vol',v}   worklet→main: ready/error/lv
class P extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.N = 131072; this.q = []; this.sh = new Int16Array(256).fill(-1); this.kon = new Uint8Array(8);
    this.vol = .8; this.lt = 0; this.c = 0; this.p = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.t === 'w') { for (let i = 0; i < d.v.length; i += 2) this.q.push({ at: d.at, a: d.v[i], d: d.v[i + 1] }); }
      else if (d.t === 'vol') this.vol = d.v;
    };
    WebAssembly.instantiate(o.processorOptions.wasm, {}).then(({ instance }) => {
      const x = this.x = instance.exports; if (x._initialize) x._initialize();
      this.mb = x.x68_max_block(); this.boot(); this.port.postMessage({ t: 'ready' });
    }).catch((e) => this.port.postMessage({ t: 'error', m: 'WASM初期化失敗: ' + e }));
  }
  boot() {   // イベント領域を作り直す(起動時と、領域が尽きそうな時)。レジスタ状態は shadow から復元
    const x = this.x, N = this.N;
    x.x68_init(); x.x68_ev_alloc(N);
    const b = x.memory.buffer;
    this.T = new Float64Array(b, x.x68_ev_t(), N); this.Ty = new Uint8Array(b, x.x68_ev_type(), N);
    this.A = new Uint8Array(b, x.x68_ev_addr(), N); this.D = new Uint8Array(b, x.x68_ev_data(), N);
    this.T.fill(1e15); this.Ty.fill(0);                    // 未使用スロットは遠い未来 = 再生カーソルがそこで待つ
    x.x68_load(sampleRate, 3579545, 0, 0, 1e12, 0);        // OPM 3.579545MHz → A4=440Hz
    x.x68_set_loop(0); this.p = 0; this.lt = 0;
    for (let a = 0; a < 256; a++) if (a !== 8 && this.sh[a] >= 0) this.w(0, a, this.sh[a]);
    for (let c = 0; c < 8; c++) if (this.kon[c]) this.w(0, 8, 0x78 | c);
    x.x68_play();
  }
  w(t, a, d) {
    if (this.p >= this.N) return;
    if (a === 8) this.kon[d & 7] = (d & 0x78) ? 1 : 0; else this.sh[a] = d;
    const p = this.p++; this.T[p] = t; this.A[p] = a; this.D[p] = d;
  }
  process(i, o) {
    const x = this.x; if (!x) return true;
    const out = o[0], n = out[0].length;
    if (this.p > this.N - 2000) this.boot();
    const now = currentTime, end = now + n / sampleRate, cur = x.x68_cur();
    if (this.q.length) {
      const r = [], k = [];
      for (const e of this.q) (e.at <= end ? r : k).push(e);
      this.q = k; r.sort((a, b) => a.at - b.at);
      for (const e of r) {                                   // 時刻は 44100Hz 単位で単調増加にする
        const t = Math.max(this.lt, e.at > now ? cur + (e.at - now) * 44100 : cur);
        this.lt = t; this.w(t, e.a, e.d);
      }
    }
    x.x68_render(n);
    const b = x.memory.buffer, L = new Float32Array(b, x.x68_out_l(), n), R = new Float32Array(b, x.x68_out_r(), n), v = this.vol;
    for (let k = 0; k < n; k++) { out[0][k] = L[k] * v; if (out[1]) out[1][k] = R[k] * v; }
    this.c += n;
    if (this.c >= 2048) { this.c = 0; this.port.postMessage({ t: 'lv', v: Array.from(new Float64Array(b, x.x68_levels(), 9)) }); }
    return true;
  }
}
registerProcessor('x68-live', P);