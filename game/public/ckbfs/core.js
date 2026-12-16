// Reads the Embers site from one CKBFS v3 file on CKB, a file at a time (site format 2).
//
// The CKBFS file's content is the site's files laid end to end, appended over many transactions;
// each publish ends with one transaction that holds only the site index ("EMBIDX2\0" + gzip JSON).
// The index names, for every transaction, its hash, the witness its content starts at, and the
// byte range of the content it carries; and for every file its range, type, encoding and sha256.
// So a file is read by fetching just the transactions that cover it, all at once, and checked
// against its sha256 before anything uses it.
//
// A classic script with no dependencies: the loader page loads it with <script>, the service
// worker with importScripts, and Node 22 with import (it only sets globalThis.EmbersCKBFS).
(function (root) {
  "use strict";
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const HEAD = enc.encode("CKBFS");
  const MAGIC = "EMBIDX2\0";
  const CKBFS_V3_TESTNET = { codeHash: "0xb5d13ffe0547c78021c01fe24dce2e959a1ed8edbca3cb93dd2e9f57fb56d695", hashType: "data1" };

  const hex = (h) => {
    const s = h.startsWith("0x") ? h.slice(2) : h;
    const out = new Uint8Array(s.length >> 1);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
    return out;
  };
  const toHex = (b) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const u32 = (b, at) => new DataView(b.buffer, b.byteOffset + at, 4).getUint32(0, true);

  let rpcId = 0;
  async function post(url, body) {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
        return await res.json();
      } catch (e) {
        if (attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
      }
    }
  }
  async function rpc(url, method, params) {
    const body = await post(url, { jsonrpc: "2.0", id: ++rpcId, method, params });
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  }
  /** Several calls in one HTTP request (JSON-RPC batch); results in the order asked. */
  async function batch(url, calls) {
    const first = rpcId + 1;
    const body = await post(url, calls.map((c) => ({ jsonrpc: "2.0", id: ++rpcId, method: c.method, params: c.params })));
    if (!Array.isArray(body)) throw new Error("RPC batch: not an array");
    const byId = new Map(body.map((r) => [r.id, r]));
    return calls.map((c, i) => {
      const r = byId.get(first + i);
      if (!r) throw new Error(`${c.method}: no answer`);
      if (r.error) throw new Error(`${c.method}: ${r.error.message}`);
      return r.result;
    });
  }

  /** The content one CKBFS v3 transaction carries: its head witness and the witnesses it chains to. */
  function txContent(witnesses, index) {
    const head = hex(witnesses[index]);
    if (head.length < 50 || HEAD.some((v, i) => head[i] !== v) || head[5] !== 3) throw new Error(`witness ${index} is not a CKBFS v3 head`);
    const pieces = [head.subarray(50)];
    for (let next = u32(head, 46); next > 0; ) {
      const w = hex(witnesses[next]);
      pieces.push(w.subarray(4));
      next = u32(w, 0);
    }
    return { bytes: concat(pieces), prevTx: toHex(head.subarray(6, 38)), prevIndex: u32(head, 38) };
  }

  function concat(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  async function sha256(bytes) {
    return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  }
  async function gunzip(bytes) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  }

  /** CKBFS v3 cell data: a molecule table { index: u32, checksum: u32, contentType: Bytes, filename: Bytes }. */
  function decodeCellData(data) {
    const total = u32(data, 0);
    const off = [0, 1, 2, 3].map((i) => u32(data, 4 + i * 4));
    const field = (i) => data.subarray(off[i], i < 3 ? off[i + 1] : total);
    const bytes = (b) => b.subarray(4, 4 + u32(b, 0));
    return { index: u32(field(0), 0), checksum: u32(field(1), 0), contentType: dec.decode(bytes(field(2))), filename: dec.decode(bytes(field(3))) };
  }

  async function committedTx(url, hash) {
    const got = await rpc(url, "get_transaction", [hash]);
    if (!got || !got.transaction) throw new Error(`transaction ${hash} not found`);
    if (got.tx_status.status !== "committed") throw new Error(`transaction ${hash} is ${got.tx_status.status}`);
    return got;
  }

  function parseIndex(bytes) {
    if (dec.decode(bytes.subarray(0, 8)) !== MAGIC) throw new Error("not an Embers site index");
    return gunzip(bytes.subarray(8)).then((raw) => JSON.parse(dec.decode(raw)));
  }

  /** The index a mirror record points at, checked against the sha256 the record pins. */
  async function readIndex(url, pin) {
    const got = await committedTx(url, pin.tx);
    const { bytes } = txContent(got.transaction.witnesses, pin.witness);
    const digest = await sha256(bytes);
    if (pin.sha256 && digest !== pin.sha256) throw new Error(`index ${digest} ≠ pinned ${pin.sha256}`);
    return { index: await parseIndex(bytes), sha256: digest, block: Number(got.tx_status.block_number) };
  }

  /** The newest index of a CKBFS file, from the chain alone: the last transaction of a publish holds it. */
  async function latestIndex(url, typeId, script = CKBFS_V3_TESTNET) {
    const res = await rpc(url, "get_cells", [
      { script: { code_hash: script.codeHash, hash_type: script.hashType, args: typeId }, script_type: "type", script_search_mode: "exact", with_data: true },
      "desc",
      "0x1",
    ]);
    const cell = res.objects[0];
    if (!cell) throw new Error(`no live CKBFS cell with type id ${typeId}`);
    const data = decodeCellData(hex(cell.output_data));
    return readIndex(url, { tx: cell.out_point.tx_hash, witness: data.index });
  }

  /**
   * A site to read files from. Transactions asked for at nearly the same moment go out together,
   * a few to a batch request and a few batches at a time; each is fetched once.
   */
  class Site {
    constructor({ rpc: url, index, onTx = () => {}, batchSize = 4, parallel = 4 }) {
      this.url = url;
      this.index = index;
      this.onTx = onTx;
      this.batchSize = batchSize;
      this.parallel = parallel;
      this.txs = new Map();
      this.queue = [];
      this.running = 0;
      this.timer = 0;
      this.read = { txs: 0, bytes: 0 };
    }
    has(path) { return Object.prototype.hasOwnProperty.call(this.index.files, path); }
    /** Indices of the transactions that carry bytes [offset, offset + size). */
    txsFor(offset, size) {
      const out = [];
      const list = this.index.txs;
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (t.s < offset + size && t.s + t.n > offset) out.push(i);
      }
      return out;
    }
    tx(i) {
      if (!this.txs.has(i)) {
        let settle;
        const p = new Promise((resolve, reject) => (settle = { resolve, reject }));
        this.txs.set(i, p);
        this.queue.push({ i, settle });
        if (!this.timer) this.timer = setTimeout(() => this.pump(), 12);
        p.catch(() => this.txs.delete(i));
      }
      return this.txs.get(i);
    }
    pump() {
      this.timer = 0;
      while (this.running < this.parallel && this.queue.length) {
        const jobs = this.queue.splice(0, this.batchSize);
        this.running++;
        batch(this.url, jobs.map((j) => ({ method: "get_transaction", params: [this.index.txs[j.i].h] })))
          .then((results) => {
            results.forEach((got, k) => {
              const job = jobs[k];
              const t = this.index.txs[job.i];
              try {
                if (!got || got.tx_status.status !== "committed") throw new Error(`transaction ${t.h} is not committed`);
                const { bytes } = txContent(got.transaction.witnesses, t.w);
                if (bytes.length !== t.n) throw new Error(`transaction ${t.h} carries ${bytes.length} bytes, not ${t.n}`);
                this.read.txs++;
                this.read.bytes += bytes.length;
                this.onTx({ hash: t.h, block: Number(got.tx_status.block_number), bytes: bytes.length, i: job.i, read: this.read });
                job.settle.resolve(bytes);
              } catch (e) { job.settle.reject(e); }
            });
          })
          .catch((e) => jobs.forEach((j) => j.settle.reject(e)))
          .finally(() => { this.running--; this.pump(); });
      }
    }
    /** A file's stored bytes, checked against its sha256. */
    async stored(path) {
      const f = this.index.files[path];
      if (!f) throw new Error(`${path} is not in the site`);
      const parts = await Promise.all(this.txsFor(f.o, f.n).map((i) => this.tx(i).then((b) => ({ b, t: this.index.txs[i] }))));
      const out = new Uint8Array(f.n);
      for (const { b, t } of parts) {
        const from = Math.max(f.o, t.s), to = Math.min(f.o + f.n, t.s + t.n);
        out.set(b.subarray(from - t.s, to - t.s), from - f.o);
      }
      const digest = await sha256(out);
      if (digest !== f.h) throw new Error(`${path}: sha256 ${digest} ≠ ${f.h}`);
      return out;
    }
    /** A file as the page uses it: stored bytes, unzipped if it was stored gzipped. */
    async file(path) {
      const f = this.index.files[path];
      const bytes = await this.stored(path);
      return { bytes: f.e === "gzip" ? await gunzip(bytes) : bytes, type: f.t };
    }
    /** The paths of one group (critical, hall, table, rest), in the order they lie on chain. */
    group(name) {
      return Object.entries(this.index.files).filter(([, f]) => f.g === name).sort((a, b) => a[1].o - b[1].o).map(([p]) => p);
    }
  }

  root.EmbersCKBFS = { CKBFS_V3_TESTNET, MAGIC, Site, batch, decodeCellData, gunzip, hex, latestIndex, readIndex, rpc, sha256, toHex, txContent };
})(typeof self !== "undefined" ? self : globalThis);
