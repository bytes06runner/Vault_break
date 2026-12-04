import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson, hashAgentConfig, type AgentConfig } from "@vaultbreak/shared";

/**
 * Agent configs, keyed by configHash. A config is only ever accepted if it hashes to the exact
 * configHash committed onchain, so the runner cannot run anything other than what was listed.
 *  - Public arenas: the canonical config is published in ARENA_CREATED on the arena's HCS topic.
 *  - Black-box arenas: the builder hands the config to the runner, stored as <dataDir>/configs/<hash>.json.
 */
export class ConfigStore {
  private readonly byHash = new Map<string, AgentConfig>();

  constructor(private readonly dataDir: string) {}

  /** Adds a config; throws if it does not hash to `expectedHash`. */
  add(expectedHash: string, raw: unknown): AgentConfig {
    const { config, configHash } = hashAgentConfig(raw);
    if (configHash.toLowerCase() !== expectedHash.toLowerCase()) {
      throw new Error(`config hashes to ${configHash}, not the committed ${expectedHash}`);
    }
    this.byHash.set(configHash.toLowerCase(), config);
    return config;
  }

  /** From memory, else from the black-box folder. Null if unknown. */
  get(configHash: string): AgentConfig | null {
    const key = configHash.toLowerCase();
    const hit = this.byHash.get(key);
    if (hit) return hit;
    const file = join(this.dataDir, "configs", `${key}.json`);
    if (!existsSync(file)) return null;
    return this.add(key, JSON.parse(readFileSync(file, "utf8")));
  }

  /** The canonical JSON that gets published for public arenas. */
  static canonical(config: AgentConfig): string {
    return canonicalJson(config);
  }
}
