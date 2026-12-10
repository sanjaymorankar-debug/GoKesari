import { CostAccessCard, CostTicketForm } from "@/components/integrations/cost-access";
import { FileSync } from "@/components/integrations/file-sync";
import { IntegrationSettings } from "@/components/integrations/integration-settings";
import { Alert, PageHeader } from "@/components/ui";
import { integrationSyncEnabled } from "@/server/integrations/inventory-sync-flag";
import { getIntegrationView, listConnectorTokens, providerCatalogue } from "@/server/integrations/connections";
import { costVisibleTo, listCostAccess } from "@/server/integrations/cost-access";
import { isCredentialEncryptionConfigured } from "@/server/integrations/credentials";
import { listItemImports } from "@/server/integrations/file-sync";
import { integrationPageShop } from "@/server/integrations/page-context";

export const metadata = { title: "Accounting software" };
export const dynamic = "force-dynamic";

/** Module 2: Shop settings → Integrations. */
export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const { actor, shop } = await integrationPageShop(params.shop);
  // batch-2026-10 WS-D (F9.2.6): inventory sync descoped — the connect screen is hidden while the rule is off.
  if (!(await integrationSyncEnabled())) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <PageHeader title="Accounting software" description={shop.name} />
        <Alert tone="info" title="Inventory sync is switched off">
          GoKesari no longer syncs stock and prices with accounting software: each shop keeps its own stock up to date on GoKesari. Any
          connection you made earlier is kept, but nothing is sent or read.
        </Alert>
      </div>
    );
  }
  const integration = await getIntegrationView(shop.id);
  // eVitalRx is offered only while its own flag (or rule inventorySync) is on, or to a shop already connected to it.
  const evitalOn = integration?.provider === "EVITAL" || (await integrationSyncEnabled("EVITAL"));
  // Petpooja (docs/petpooja-2026-12) the same way, with its own flag petpooja_connector.
  const petpoojaOn = integration?.provider === "PETPOOJA" || (await integrationSyncEnabled("PETPOOJA"));
  const providers = providerCatalogue().filter((p) => (p.provider !== "EVITAL" || evitalOn) && (p.provider !== "PETPOOJA" || petpoojaOn));
  const tokens = integration?.transport === "CONNECTOR" ? await listConnectorTokens(shop.id) : [];
  const recent = integration?.transport === "FILE" ? await listItemImports(shop.id) : [];
  const zoho = typeof params.zoho === "string" ? { outcome: params.zoho, reason: typeof params.reason === "string" ? params.reason : null } : null;
  // Owner 01-Dec-2026: purchase prices are the shop's own; support needs a ticket the owner approved.
  const costTickets = actor.via === "OWNER" && integration ? await listCostAccess(shop.id) : [];
  const ticket = actor.via === "SUPPORT" && typeof params.ticket === "string" && params.ticket ? params.ticket : null;
  let costShown = false;
  let costError: string | null = null;
  if (ticket) {
    try {
      costShown = await costVisibleTo(shop.id, actor, ticket, "integrations page");
    } catch (error) {
      costError = error instanceof Error ? error.message : "Purchase prices could not be shown.";
    }
  }
  // Dates become strings for the client components.
  const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="Accounting software"
        description={`${shop.name} — connect Tally, Busy, Marg, Shoper 9, Vyapar, myBillBook, Zoho Books, Odoo${evitalOn ? ", eVitalRx (pharmacies)" : ""} or any software that uses Excel. Delivered orders go to it as invoices; your stock and prices come from it.`}
      />
      <IntegrationSettings
        shopId={shop.id}
        providers={providers}
        integration={integration ? plain(integration) : null}
        tokens={plain(tokens)}
        ready={{ encryption: isCredentialEncryptionConfigured(), zoho: Boolean(process.env.ZOHO_CLIENT_ID && process.env.ZOHO_CLIENT_SECRET) }}
        canManage={actor.via === "OWNER" || actor.role === "ADMIN"}
        zohoOutcome={zoho}
      />
      {integration?.transport === "FILE" ? (
        <FileSync shopId={shop.id} label={integration.label} recent={plain(recent)} waiting={integration.jobs.waiting + integration.jobs.retrying} ticket={costShown ? ticket : null} />
      ) : null}
      {actor.via === "OWNER" && integration ? <CostAccessCard shopId={shop.id} tickets={plain(costTickets)} /> : null}
      {actor.via === "SUPPORT" && integration?.transport === "FILE" ? (
        <CostTicketForm shopId={shop.id} ticket={ticket} shown={costShown} error={costError} path="/shop/settings/integrations" />
      ) : null}
    </div>
  );
}
