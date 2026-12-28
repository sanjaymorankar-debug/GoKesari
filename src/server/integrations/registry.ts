/** Every accounting adapter by provider (Module 2). */
import type { IntegrationProvider } from "@/server/db/schema";
import { busyAdapter, genericFileAdapter, margAdapter, myBillBookAdapter, shoperAdapter, vyaparAdapter } from "./adapters/file";
import { evitalAdapter } from "./adapters/evital";
import { odooAdapter } from "./adapters/odoo";
import { petpoojaAdapter } from "./adapters/petpooja";
import { tallyAdapter } from "./adapters/tally";
import { zohoAdapter } from "./adapters/zoho";
import type { Adapter, ApiAdapter, ConnectorAdapter, FileAdapter } from "./types";

export const ADAPTERS: Record<IntegrationProvider, Adapter> = {
  TALLY: tallyAdapter,
  ODOO: odooAdapter,
  ZOHO_BOOKS: zohoAdapter,
  MYBILLBOOK: myBillBookAdapter,
  VYAPAR: vyaparAdapter,
  BUSY: busyAdapter,
  MARG: margAdapter,
  SHOPER: shoperAdapter,
  EVITAL: evitalAdapter,
  PETPOOJA: petpoojaAdapter,
  GENERIC_FILE: genericFileAdapter,
};

export const adapterFor = (provider: IntegrationProvider): Adapter => ADAPTERS[provider];

export const isApiAdapter = (a: Adapter): a is ApiAdapter => a.transport === "API";
export const isConnectorAdapter = (a: Adapter): a is ConnectorAdapter => a.transport === "CONNECTOR";
export const isFileAdapter = (a: Adapter): a is FileAdapter => a.transport === "FILE";

export const API_PROVIDERS = (Object.keys(ADAPTERS) as IntegrationProvider[]).filter((p) => ADAPTERS[p].transport === "API");
