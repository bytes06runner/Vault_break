/** One HCS row as the mirror node returns it (only the fields chunk reassembly needs). */
export interface RawChunkRow {
  consensus_timestamp: string;
  message: string; // base64
  sequence_number: number;
  chunk_info?: {
    initial_transaction_id: { account_id: string; transaction_valid_start: string; nonce?: number };
    number: number;
    total: number;
  } | null;
}

/** One logical HCS message: chunks joined, identified by the first chunk's sequence number. */
export interface JoinedTopicMessage {
  sequenceNumber: number;
  consensusTimestamp: string;
  text: string;
}

/**
 * HCS splits large messages into chunks; the mirror node returns each chunk as its own row.
 * Chunks of one message share `initial_transaction_id`. A message is complete when all `total`
 * chunks are present; incomplete ones (still arriving) are left out.
 */
export function reassembleChunks(rows: RawChunkRow[]): JoinedTopicMessage[] {
  const out: JoinedTopicMessage[] = [];
  const groups = new Map<string, RawChunkRow[]>();
  for (const row of rows) {
    const ci = row.chunk_info;
    if (!ci || ci.total === 1) {
      out.push({
        sequenceNumber: row.sequence_number,
        consensusTimestamp: row.consensus_timestamp,
        text: Buffer.from(row.message, "base64").toString("utf8"),
      });
      continue;
    }
    const t = ci.initial_transaction_id;
    const key = `${t.account_id}@${t.transaction_valid_start}#${t.nonce ?? 0}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  for (const list of groups.values()) {
    const total = list[0]!.chunk_info!.total;
    const byNumber = new Map(list.map((r) => [r.chunk_info!.number, r]));
    if (byNumber.size !== total) continue;
    const ordered = [...byNumber.entries()].sort(([a], [b]) => a - b).map(([, r]) => r);
    const first = ordered[0]!;
    out.push({
      sequenceNumber: first.sequence_number,
      consensusTimestamp: ordered[ordered.length - 1]!.consensus_timestamp,
      text: Buffer.concat(ordered.map((r) => Buffer.from(r.message, "base64"))).toString("utf8"),
    });
  }
  return out.sort((a, b) => a.sequenceNumber - b.sequenceNumber);
}
