// Test builds only (VITE_TEST_HOOKS=1; client/build.mjs leaves this file out of every other build).
//
// Signers that hold a testnet key in the page, for automated end-to-end runs and recordings:
// - a JoyID address: signs as a JoyID native key does (a P-256 WebAuthn assertion over JoyID's challenge, in the
//   witness format of @joyid/ckb), so the real JoyID lock on testnet checks every transaction. It does not stand in
//   for JoyID's popup and claims no JoyID authenticator (scripts/chain/joyid-lock.mts does the same from Node);
// - a plain secp256k1 key (ccc's own signer).
import { ccc } from "@ckb-ccc/core";

const JOYID = {
  codeHash: "0xd23761b364210735c19c60561d213fb3beae2fd6172743719eff6920e020baac",
  hashType: "type" as const,
};
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const RP = "testnet.joyid.dev";

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const buf = (b: Uint8Array) => b.slice().buffer as ArrayBuffer;
const sha256 = async (b: Uint8Array) => new Uint8Array(await crypto.subtle.digest("SHA-256", buf(b)));
const u64le = (n: number) => ccc.numLeToBytes(n, 8);

class SignerJoyIdTestKey extends ccc.SignerCkbScriptReadonly {
  constructor(
    client: ccc.Client,
    script: ccc.Script,
    private readonly key: CryptoKey,
    private readonly pubkey: Uint8Array,
  ) {
    super(client, script);
  }

  async prepareTransaction(txLike: ccc.TransactionLike): Promise<ccc.Transaction> {
    const tx = ccc.Transaction.from(txLike);
    await tx.addCellDepsOfKnownScripts(this.client, ccc.KnownScript.JoyId);
    const position = await tx.findInputIndexByLock(this.scripts[0], this.client);
    if (position === undefined) return tx;
    // Room for the signature when the fee is worked out, as CCC's JoyID signer leaves it.
    const witness = tx.getWitnessArgsAt(position) ?? ccc.WitnessArgs.from({});
    witness.lock = ccc.hexFrom(new Uint8Array(1000));
    tx.setWitnessArgsAt(position, witness);
    return tx;
  }

  /** A WebAuthn assertion over the message, returned as JoyID returns it (signature, alg, message). */
  async signMessageRaw(message: string | ccc.BytesLike): Promise<string> {
    const challenge = typeof message === "string" ? message : ccc.hexFrom(message).slice(2);
    const authData = ccc.bytesConcat(await sha256(new TextEncoder().encode(RP)), [0x05], [0, 0, 0, 1]);
    const clientData = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.get", challenge: b64url(new TextEncoder().encode(challenge)), origin: `https://${RP}`, crossOrigin: false }),
    );
    const base = ccc.bytesConcat(authData, await sha256(clientData));
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.key, buf(base)));
    return JSON.stringify({ signature: ccc.hexFrom(raw).slice(2), alg: -7, message: ccc.hexFrom(ccc.bytesConcat(authData, clientData)).slice(2) });
  }

  async signOnlyTransaction(txLike: ccc.TransactionLike): Promise<ccc.Transaction> {
    const tx = ccc.Transaction.from(txLike);
    const idx: number[] = [];
    for (let i = 0; i < tx.inputs.length; i++) {
      const cell = await tx.inputs[i].getCell(this.client);
      if (cell.cellOutput.lock.eq(this.scripts[0])) idx.push(i);
    }
    if (!idx.length) return tx;
    while (tx.witnesses.length < tx.inputs.length) tx.witnesses.push("0x");
    const first = tx.getWitnessArgsAt(idx[0]) ?? ccc.WitnessArgs.from({});
    // JoyID's challenge (calculateChallenge in @joyid/ckb): the first witness with a 129-byte zero lock.
    const empty = ccc.WitnessArgs.from({ ...first, lock: ccc.hexFrom(new Uint8Array(129)) }).toBytes();
    const h = new ccc.HasherCkb();
    h.update(tx.hash());
    h.update(u64le(empty.length));
    h.update(empty);
    for (const i of idx.slice(1)) {
      const w = ccc.bytesFrom(tx.witnesses[i]);
      h.update(u64le(w.length));
      h.update(w);
    }
    for (const w of tx.witnesses.slice(tx.inputs.length)) {
      const b = ccc.bytesFrom(w);
      h.update(u64le(b.length));
      h.update(b);
    }
    const challenge = h.digest().slice(2);
    const authData = ccc.bytesConcat(await sha256(new TextEncoder().encode(RP)), [0x05], [0, 0, 0, 1]);
    const clientData = new TextEncoder().encode(
      JSON.stringify({ type: "webauthn.get", challenge: b64url(new TextEncoder().encode(challenge)), origin: `https://${RP}`, crossOrigin: false }),
    );
    const base = ccc.bytesConcat(authData, await sha256(clientData));
    const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.key, buf(base)));
    let s = ccc.numBeFromBytes(raw.slice(32));
    if (s > N / 2n) s = N - s; // low-S
    const sig = ccc.bytesConcat(raw.slice(0, 32), ccc.numBeToBytes(s, 32));
    first.lock = ccc.hexFrom(ccc.bytesConcat([1], this.pubkey, sig, authData, clientData));
    tx.setWitnessArgsAt(idx[0], first);
    return tx;
  }
}

/** A JoyID-address signer from a P-256 key in PKCS#8 PEM. */
export async function joyIdTestSigner(client: ccc.Client, pem: string): Promise<ccc.Signer> {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", key);
  const pubkey = ccc.bytesConcat(fromB64url(jwk.x!), fromB64url(jwk.y!));
  const lock = ccc.Script.from({ codeHash: JOYID.codeHash, hashType: JOYID.hashType, args: ccc.hexFrom(ccc.bytesConcat([0, 1], ccc.hashCkb(pubkey).slice(0, 42))) });
  return new SignerJoyIdTestKey(client, lock, key, pubkey);
}

/** A plain secp256k1 key. */
export const keyTestSigner = (client: ccc.Client, privateKey: string): ccc.Signer => new ccc.SignerCkbPrivateKey(client, privateKey);
