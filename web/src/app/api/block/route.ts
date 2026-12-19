import { connection } from "next/server";
import { latestBlock } from "@/lib/server/chain";

// Server-side cached latest Monad block: every visitor shares one RPC call per ~250 ms.
export async function GET() {
  await connection();
  try {
    const b = await latestBlock(250);
    return Response.json(
      { number: b.number, hash: b.hash, timestamp: b.timestamp, cacheAgeMs: Date.now() - b.fetchedAt },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    return Response.json({ error: (e as Error).message?.slice(0, 200) }, { status: 502 });
  }
}
