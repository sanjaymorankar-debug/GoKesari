/**
 * Which shop is which Petpooja restaurant (docs/petpooja-2026-12). A connection is a shop_integrations row
 * with provider PETPOOJA; its config holds the restID. Orders are relayed only while the connection is
 * ACTIVE, not "menu only", and the petpooja_connector flag (or rule inventorySync) is on.
 */
import { and, eq, ne, sql } from "drizzle-orm";

import { db, type DbClient } from "@/server/db";
import { shopIntegrations, type ShopIntegration } from "@/server/db/schema";
import { petpoojaConfigSchema, type PetpoojaConfig } from "@/server/integrations/adapters/petpooja";
import { integrationSyncEnabled } from "@/server/integrations/inventory-sync-flag";

export interface PetpoojaConnection {
  integration: ShopIntegration;
  config: PetpoojaConfig;
}

function asConnection(row: ShopIntegration | undefined): PetpoojaConnection | null {
  if (!row) return null;
  const config = petpoojaConfigSchema.safeParse(row.config);
  return config.success ? { integration: row, config: config.data } : null;
}

/** The shop's live Petpooja connection (ACTIVE or PAUSED), whatever the flag. */
export async function petpoojaConnectionForShop(shopId: string, client: DbClient = db): Promise<PetpoojaConnection | null> {
  const [row] = await client
    .select()
    .from(shopIntegrations)
    .where(and(eq(shopIntegrations.shopId, shopId), eq(shopIntegrations.provider, "PETPOOJA"), ne(shopIntegrations.status, "DISCONNECTED")))
    .limit(1);
  return asConnection(row);
}

/** The connection Petpooja means by a restID (webhooks). */
export async function petpoojaConnectionForRestId(restId: string, client: DbClient = db): Promise<PetpoojaConnection | null> {
  const id = restId.trim();
  if (!id) return null;
  const [row] = await client
    .select()
    .from(shopIntegrations)
    .where(
      and(eq(shopIntegrations.provider, "PETPOOJA"), ne(shopIntegrations.status, "DISCONNECTED"), sql`${shopIntegrations.config}->>'restId' = ${id}`),
    )
    .limit(1);
  return asConnection(row);
}

/** Orders go to Petpooja: flag on, connection ACTIVE, not menu only. */
export async function relaysOrders(connection: PetpoojaConnection | null): Promise<boolean> {
  if (!connection || connection.integration.status !== "ACTIVE" || connection.config.menuOnly) return false;
  return integrationSyncEnabled("PETPOOJA");
}
