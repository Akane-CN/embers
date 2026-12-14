// The Rust rules engine, compiled to WebAssembly (engine/crates/embers-wasm).
// Plain C ABI: inputs are written into memory from emb_alloc, outputs are read
// from the returned pointer, emb_out_len() bytes long.


export type Offer = { kind: "page" | "arcana"; id: number; price: number } | null;
export type CardView = { id: number; suit: number; rank: number; seal: number };

export type State = {
  phase: "fight" | "auction" | "ended";
  status: "cleared" | "extinguished" | "conceded" | null;
  fight: number;
  collector: "minor" | "major" | "warden";
  warden: number;
  embers: number;
  debt: number;
  due: number;
  settled: number;
  hands_left: number;
  discards_left: number;
  pending_stokes: number;
  stoke_cost: number;
  reroll_cost: number;
  rakes_used: number;
  extra_hand_used: boolean;
  stokes_total: number;
  total_settlement: number;
  fights_passed: number;
  draw_size: number;
  deck_size: number;
  polluted: number | null;
  hand: CardView[];
  pages: number[];
  arcana: number[];
  offers: Offer[];
  hand_levels: number[];
  hand_table: [number, number][];
  deck_counts: number[];
};

export type GameEvent =
  | { type: "fight_started"; fight: number; due: number; debt: number; polluted: number | null }
  | { type: "drawn"; cards: number[] }
  | { type: "stoked"; count: number; cost: number }
  | { type: "card_scored"; card: number; chips: number; mult: number }
  | { type: "page_fired"; slot: number; page: number; chips: number; mult: number }
  | { type: "hand_scored"; hand: string; chips: number; mult: number; settlement: number; settled: number }
  | { type: "glass_shattered"; card: number }
  | { type: "discarded"; cards: number[] }
  | { type: "embers_changed"; embers: number; debt: number }
  | { type: "fight_ended"; fight: number; cleared: boolean; reward: number }
  | { type: "auction_opened"; offers: Offer[] }
  | { type: "run_ended"; status: "cleared" | "extinguished" | "conceded" };

export type Preview = { hand: string; chips: number; mult: number; settlement: number; scoring: number[] };
export type RunResult = { status: string; fights_passed: number; embers: number; debt: number; total_settlement: number; state_hash: string };
export type DecodedTape = { version: number; ruleset: string; ruleset_ok: boolean; block_hash: string; out_point: string; loadout: number[]; actions: number[][] } | { error: string };
export type Verification = ({ ok: true } & RunResult) | { ok: false; error: string };

export const ERRORS: Record<number, string> = {
  1: "run_ended",
  2: "wrong_phase",
  3: "bad_selection",
  4: "limit_reached",
  5: "cannot_afford",
  6: "bad_slot",
  7: "bad_param",
  9: "undecodable",
  10: "no_game",
};

/** Tape encodings of the actions (RULES §13). */
export const A = {
  play: (mask: number) => [0x01, mask],
  discard: (mask: number) => [0x02, mask],
  stoke: () => [0x03],
  rake: () => [0x04],
  extraHand: () => [0x05],
  arcana: (slot: number, mask: number, param: number) => [0x06, slot, mask, param],
  buy: (i: number) => [0x10, i],
  sell: (i: number) => [0x11, i],
  reroll: () => [0x12],
  reorder: (from: number, to: number) => [0x13, from, to],
  repay: (n: number) => [0x14, n],
  leave: () => [0x15],
  concede: () => [0x30],
};

type Exports = {
  memory: WebAssembly.Memory;
  emb_alloc(n: number): number;
  emb_free(p: number, n: number): void;
  emb_out_len(): number;
  emb_new(bh: number, op: number, lo: number, n: number): number;
  emb_drop(h: number): void;
  emb_apply(h: number, p: number, n: number): number;
  emb_state(h: number): number;
  emb_events(h: number): number;
  emb_preview(h: number, mask: number): number;
  emb_tape(h: number): number;
  emb_result(h: number): number;
  emb_decode_tape(p: number, n: number): number;
  emb_verify_tape(p: number, n: number): number;
  emb_content(): number;
  emb_result_cell(run: number, runLen: number, outPoint: number, tape: number, tapeLen: number): number;
  emb_commission(h: number): number;
  emb_payout(p: number, n: number): number;
};

const decoder = new TextDecoder();

export class Engine {
  private constructor(private x: Exports) {}

  static async load(url = "embers.wasm"): Promise<Engine> {
    const res = await fetch(url);
    const bytes = await res.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new Engine(instance.exports as unknown as Exports);
  }

  static fromBytes(bytes: BufferSource): Engine {
    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {});
    return new Engine(instance.exports as unknown as Exports);
  }

  private withInput<R>(bytes: ArrayLike<number>, f: (p: number, n: number) => R): R {
    const n = bytes.length;
    const p = this.x.emb_alloc(n);
    new Uint8Array(this.x.memory.buffer).set(bytes, p);
    try {
      return f(p, n);
    } finally {
      this.x.emb_free(p, n);
    }
  }

  private out(p: number): Uint8Array {
    return new Uint8Array(this.x.memory.buffer).slice(p, p + this.x.emb_out_len());
  }

  private json<T>(p: number): T {
    return JSON.parse(decoder.decode(this.out(p))) as T;
  }

  newRun(blockHash: Uint8Array, outPoint: Uint8Array, loadout: number[]): number {
    return this.withInput(blockHash, (bh) => this.withInput(outPoint, (op) => this.withInput(loadout, (lo, n) => this.x.emb_new(bh, op, lo, n))));
  }

  drop(h: number) {
    this.x.emb_drop(h);
  }

  /** 0 on success, otherwise an error code (see ERRORS). */
  apply(h: number, action: number[]): number {
    return this.withInput(action, (p, n) => this.x.emb_apply(h, p, n));
  }

  state(h: number): State {
    return this.json<State>(this.x.emb_state(h));
  }

  events(h: number): GameEvent[] {
    return this.json<GameEvent[]>(this.x.emb_events(h));
  }

  preview(h: number, mask: number): Preview | null {
    return this.json<Preview | null>(this.x.emb_preview(h, mask));
  }

  tape(h: number): Uint8Array {
    return this.out(this.x.emb_tape(h));
  }

  result(h: number): RunResult | null {
    return this.json<RunResult | null>(this.x.emb_result(h));
  }

  decodeTape(bytes: Uint8Array): DecodedTape {
    return this.withInput(bytes, (p, n) => this.json<DecodedTape>(this.x.emb_decode_tape(p, n)));
  }

  verifyTape(bytes: Uint8Array): Verification {
    return this.withInput(bytes, (p, n) => this.json<Verification>(this.x.emb_verify_tape(p, n)));
  }

  /** The commission of a run: the Ledger card (0–5) drawn from its seed. */
  commission(h: number): number {
    return this.x.emb_commission(h);
  }

  /** What a result cell pays on chain (RULES §14), computed by the same Rust code as the mint lock. */
  payout(resultData: Uint8Array): { token: number; amount: number; commission: number; status: number; fights_passed: number; debt: number } | null | { error: string } {
    return this.withInput(resultData, (p, n) => this.json(this.x.emb_payout(p, n)));
  }

  /** The result cell data (hex) a run cell and its tape must produce on chain. */
  resultCell(runCell: Uint8Array, outPoint: Uint8Array, tape: Uint8Array): { data: string } | { error: string } {
    return this.withInput(runCell, (rp, rn) =>
      this.withInput(outPoint, (op) => this.withInput(tape, (tp, tn) => this.json(this.x.emb_result_cell(rp, rn, op, tp, tn)))),
    );
  }

  content(): { dues: number[]; collectors: string[]; rules_version: number } {
    return this.json(this.x.emb_content());
  }
}

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (s: string) => {
  const clean = s.replace(/^0x/i, "").replace(/[^0-9a-fA-F]/g, "");
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
};
