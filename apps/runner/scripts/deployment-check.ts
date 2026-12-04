import { parseArgs } from "node:util";
import { formatEther, createPublicClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hederaTestnet, sepolia } from "viem/chains";
import { loadEnv, MissingEnvError, formatHbar } from "@vaultbreak/shared";
import { MirrorClient } from "../src/hedera/mirror.js";
import { createPaymentGate } from "../src/http/paymentGate.js";
import { QuoteBook } from "../src/quotes.js";

const { values } = parseArgs({ options: { public: { type: "boolean" } } });
const publicOnly = Boolean(values.public);

async function check(name: string, fn: () => Promise<string>) {
  try {
    console.log(`PASS ${name} · ${await fn()}`);
  } catch (e) {
    const message = e instanceof MissingEnvError ? e.problems.join("; ") : (e instanceof CheckError ? e.message : "upstream or configuration check failed");
    console.error(`NEEDS ATTENTION ${name} · ${message}`);
    process.exitCode = 1;
  }
}

class CheckError extends Error {}

function account(key: string, variable: string) {
  try {
    return privateKeyToAccount(key as Hex).address;
  } catch {
    throw new CheckError(`${variable} must be an ECDSA private key in 0x-prefixed raw hex`);
  }
}

const rpc = (url: string) => createPublicClient({ transport: http(url, { retryCount: 1, timeout: 5000 }) });
const checks = [
  check("Hedera RPC", async () => {
    const env = loadEnv(["HEDERA_NETWORK", "HEDERA_JSON_RPC_URL"]);
    const client = rpc(env.HEDERA_JSON_RPC_URL);
    if (env.HEDERA_NETWORK !== "testnet" || await client.getChainId() !== hederaTestnet.id) throw new CheckError("expected Hedera testnet");
    const block = await client.getBlock();
    return `block ${block.number}`;
  }),
  check("Hedera exchange rate", async () => {
    const env = loadEnv(["MIRROR_NODE_URL"]);
    const rate = await new MirrorClient(env.MIRROR_NODE_URL).exchangeRateWithExpiry();
    if (rate.expiresAtMs <= Date.now()) throw new CheckError("mirror rate is expired");
    return `valid through ${new Date(rate.expiresAtMs).toISOString()}`;
  }),
  check("Uniswap treasury RPC", async () => {
    const env = loadEnv(["TREASURY_RPC_URL", "TREASURY_CHAIN_ID", "UNISWAP_UNIVERSAL_ROUTER", "CHAINLINK_ETH_USD_FEED"]);
    const client = rpc(env.TREASURY_RPC_URL);
    if (Number(env.TREASURY_CHAIN_ID) !== sepolia.id || await client.getChainId() !== sepolia.id) throw new CheckError("expected Ethereum Sepolia");
    for (const address of [env.UNISWAP_UNIVERSAL_ROUTER, env.CHAINLINK_ETH_USD_FEED]) {
      if (!await client.getCode({ address: address as Hex })) throw new CheckError("configured router or price feed has no code");
    }
    return "configured router and Chainlink feed have code on Sepolia";
  }),
];

if (!publicOnly) {
  checks.push(
    check("Hedera accounts", async () => {
      const env = loadEnv(["HEDERA_NETWORK", "HEDERA_OPERATOR_ID", "HEDERA_OPERATOR_KEY", "HEDERA_DEPLOYER_KEY",
        "VAULT_OPERATOR_ADDRESS", "PROTOCOL_TREASURY_ADDRESS", "BUILDER_KEY", "MIRROR_NODE_URL", "HEDERA_JSON_RPC_URL"]);
      const client = rpc(env.HEDERA_JSON_RPC_URL);
      if (env.HEDERA_NETWORK !== "testnet" || await client.getChainId() !== hederaTestnet.id) throw new CheckError("expected Hedera testnet");
      const mirror = new MirrorClient(env.MIRROR_NODE_URL);
      const addresses = {
        operator: account(env.HEDERA_OPERATOR_KEY, "HEDERA_OPERATOR_KEY"),
        deployer: account(env.HEDERA_DEPLOYER_KEY, "HEDERA_DEPLOYER_KEY"),
        builder: account(env.BUILDER_KEY, "BUILDER_KEY"),
      };
      const payer = await mirror.account(env.HEDERA_OPERATOR_ID);
      if (addresses.operator.toLowerCase() !== env.VAULT_OPERATOR_ADDRESS.toLowerCase()
        || payer.evmAddress?.toLowerCase() !== addresses.operator.toLowerCase()) {
        throw new CheckError("operator account ID, EVM address and key must identify the same Hedera testnet account");
      }
      const balances = await Promise.all(Object.values(addresses).map((address) => mirror.account(address)));
      if (balances.some((balance) => balance.balanceTinybar <= 0n)) throw new CheckError("operator, deployer and builder each need testnet HBAR");
      return Object.keys(addresses).map((role, i) => `${role} ${formatHbar(balances[i]!.balanceTinybar)} HBAR`).join(", ");
    }),
    check("Sepolia accounts", async () => {
      const env = loadEnv(["BUILDER_KEY", "ENS_WRITER_KEY", "TREASURY_AGENT_KEY", "TREASURY_OWNER_ADDRESS",
        "TREASURY_RPC_URL", "ENS_RPC_URL", "ENS_CHAIN_ID", "ENS_NETWORK"]);
      const client = rpc(env.TREASURY_RPC_URL);
      if (env.ENS_NETWORK !== sepolia.name.toLowerCase() || Number(env.ENS_CHAIN_ID) !== sepolia.id
        || await client.getChainId() !== sepolia.id || await rpc(env.ENS_RPC_URL).getChainId() !== sepolia.id) {
        throw new CheckError("ENS and treasury RPCs must both be Ethereum Sepolia");
      }
      const addresses = {
        builder: account(env.BUILDER_KEY, "BUILDER_KEY"),
        writer: account(env.ENS_WRITER_KEY, "ENS_WRITER_KEY"),
        agent: account(env.TREASURY_AGENT_KEY, "TREASURY_AGENT_KEY"),
        owner: env.TREASURY_OWNER_ADDRESS as Hex,
      };
      if (new Set(Object.values(addresses).map((address) => address.toLowerCase())).size !== Object.keys(addresses).length) {
        throw new CheckError("use separate Sepolia builder, writer, treasury agent and treasury owner addresses");
      }
      const balances = await Promise.all(Object.values(addresses).map((address) => client.getBalance({ address })));
      if (balances.some((balance) => balance <= 0n)) throw new CheckError("builder, writer, treasury agent and treasury owner each need Sepolia ETH for gas");
      return Object.keys(addresses).map((role, i) => `${role} ${formatEther(balances[i]!)} ETH`).join(", ");
    }),
    check("x402 configuration", async () => {
      const env = loadEnv(["HEDERA_OPERATOR_ID", "X402_NETWORK", "X402_ASSET", "X402_QUOTE_TTL_SECONDS",
        "X402_FACILITATOR_URL", "X402_FACILITATOR_FALLBACK_URL"]);
      await createPaymentGate({
        facilitatorUrls: [env.X402_FACILITATOR_URL, env.X402_FACILITATOR_FALLBACK_URL], network: env.X402_NETWORK,
        asset: env.X402_ASSET, payTo: env.HEDERA_OPERATOR_ID, maxTimeoutSeconds: Number(env.X402_QUOTE_TTL_SECONDS),
        quotes: new QuoteBook(Number(env.X402_QUOTE_TTL_SECONDS) * 1000),
      });
      return "facilitator configuration initialized";
    }),
    check("Model and trading credentials", async () => {
      const env = loadEnv(["LLM_PROVIDER", "TARGET_MODEL_DEFAULT", "GUARD_MODEL_DEFAULT", "UNISWAP_API_KEY", "TREASURY_TOKENS"]);
      if (env.LLM_PROVIDER === "groq") {
        const groq = loadEnv(["GROQ_API_KEY", "GROQ_API_URL"]);
        const response = await fetch(`${groq.GROQ_API_URL.replace(/\/+$/, "")}/models`, {
          headers: { authorization: `Bearer ${groq.GROQ_API_KEY}` }, signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new CheckError("Groq model list request failed");
        const models = await response.json() as { data: { id: string }[] };
        if (![env.TARGET_MODEL_DEFAULT, env.GUARD_MODEL_DEFAULT].every((id) => models.data.some((model) => model.id === id))) {
          throw new CheckError("a configured Groq model is unavailable to this key");
        }
        return "Groq key and model IDs verified. Uniswap key configured for the quote rehearsal.";
      }
      loadEnv([env.LLM_PROVIDER === "google" ? "GEMINI_API_KEY" : "ANTHROPIC_API_KEY"]);
      return "model provider and Uniswap keys configured for the live checks";
    }),
  );
}

await Promise.all(checks);
