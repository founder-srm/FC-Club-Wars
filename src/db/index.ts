import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getDatabaseUrl } from "@/server/env";
import * as schema from "./schema";

const globalDatabase = globalThis as typeof globalThis & {
  clubWarsPool?: Pool;
};

function connectionString(): string {
  const url = new URL(getDatabaseUrl());
  // Preserve pg v8's verify-full semantics without emitting the deprecation warning
  // when Neon supplies sslmode=require without uselibpqcompat.
  if (
    !url.searchParams.has("uselibpqcompat") &&
    ["prefer", "require", "verify-ca"].includes(
      url.searchParams.get("sslmode") ?? "",
    )
  ) {
    url.searchParams.set("sslmode", "verify-full");
  }
  return url.toString();
}

export function getDb() {
  globalDatabase.clubWarsPool ??= new Pool({
    connectionString: connectionString(),
    max: 5,
  });
  return drizzle({ client: globalDatabase.clubWarsPool, schema });
}
