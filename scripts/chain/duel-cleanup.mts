// Tidies a wallet's duels on testnet: withdraws its open offers, and settles
// every match that can be settled now (both revealed, or past the reveal window:
// a side that revealed wins by default). Prints the matches still waiting.
//
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/duel-cleanup.mts
import * as D from "../../game/src/chain/duelCodec.ts";
import { DuelChain } from "../../game/src/chain/duelTx.ts";
import { loadDeployment, send, setup } from "./common.mts";

const { client, signer } = setup();
const chain = new DuelChain(client, loadDeployment() as never);
const lock = (await signer.getRecommendedAddressObj()).script;
const me = lock.hash();
const now = Math.floor(Date.now() / 1000);
async function sendRaw(tx: Awaited<ReturnType<typeof chain.resolve>>, label: string) {
  const hash = await client.sendTransaction(tx);
  console.log(`${label}: ${hash}`);
  await client.waitTransaction(hash, 0, 900_000, 3000);
}
for (const dc of await chain.list()) {
  const d = dc.duel;
  const label = `${dc.cell.outPoint.txHash.slice(0, 12)}…`;
  if (!d.matched) {
    if (d.sides[0].lockHash === me) await send(signer, await chain.cancel(lock, dc).then(async (t) => (await t.completeInputsByCapacity(signer), t)), `withdraw offer ${label}`);
    continue;
  }
  if (d.sides[0].lockHash !== me && d.sides[1].lockHash !== me) continue;
  const both = d.entries[0].revealed && d.entries[1].revealed;
  const origin = d.originSet ? d : null;
  const deadline = origin ? D.revealDeadline(origin) : null;
  // `since` is judged by the median time of the last 37 blocks, a few minutes behind the clock.
  if (both || (deadline !== null && now > deadline + 300)) {
    const w = D.winner(d);
    // A resolve spends only the duel and its stakes; its fee is out of A's deposit: no signature.
    const tx = await chain.resolve(dc);
    await sendRaw(tx, `settle match ${label} (${w === null ? "tie / nobody revealed" : `side ${"AB"[w]} wins`}${both ? "" : ", by the deadline"})`);
  } else {
    console.log(`match ${label} waits${deadline ? ` until ${new Date((deadline + 300) * 1000).toISOString()}` : ""}`);
  }
}
process.exit(0);
