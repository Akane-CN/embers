// Deploys the offer lock: a card listed for sale on L1. Anyone may take it,
// with no signature from the seller, in a transaction that pays the seller its price
// in the game coin (see contracts/embers-offer).
//
//   (cd contracts/embers-offer && cargo build --release)
//   TESTNET_KEY_FILE=… NODE_USE_ENV_PROXY=1 npx tsx scripts/chain/deploy-offer.mts
//
import { ccc } from "@ckb-ccc/core";
import { readFileSync } from "node:fs";
import { loadDeployment, OFFER_BIN, saveDeployment, send, setup } from "./common.mts";

const d = loadDeployment();
const { signer } = setup();
const bin = readFileSync(OFFER_BIN);
const codeHash = ccc.hashCkb(bin);
const { script: owner } = await signer.getRecommendedAddressObj();
console.log(`embers-offer ${bin.length} bytes ${codeHash}; balance ${ccc.fixedPointToString(await signer.getBalance())} CKB`);

const codeTx = ccc.Transaction.from({ outputs: [{ lock: owner }], outputsData: [ccc.hexFrom(bin)] });
await codeTx.completeInputsByCapacity(signer);
const code = await send(signer, codeTx, "deploy offer lock");

if (d.offer) d.previous = [...(d.previous ?? []), { ...d.offer, supersededAt: new Date().toISOString() }];
d.offer = { codeHash, hashType: "data2", cellDep: { txHash: code.hash, index: 0, depType: "code" }, size: bin.length, deployedAt: new Date().toISOString() };
saveDeployment(d);
console.log("saved contracts/deployments/testnet.json", JSON.stringify(d.offer));
process.exit(0);
