import { ItemMapping } from "@/components/integrations/item-mapping";
import { LinkButton, PageHeader } from "@/components/ui";
import { itemListSchema, listItemLinks } from "@/server/integrations/connections";
import { costVisibleTo } from "@/server/integrations/cost-access";
import { integrationPageShop } from "@/server/integrations/page-context";
import { CostTicketForm } from "@/components/integrations/cost-access";

export const metadata = { title: "Match items" };
export const dynamic = "force-dynamic";

/** Module 2: match the shop software's items to GoKesari products. */
export default async function MappingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const { shop, actor } = await integrationPageShop(params.shop);
  const query = itemListSchema.parse({
    status: typeof params.status === "string" && params.status ? params.status : undefined,
    q: typeof params.q === "string" && params.q ? params.q : undefined,
    page: typeof params.page === "string" ? params.page : undefined,
  });
  // Owner 01-Dec-2026: GoKesari staff see purchase costs only with ?ticket= a ticket the shop owner approved.
  const ticket = typeof params.ticket === "string" && params.ticket ? params.ticket : null;
  let showCost = false;
  let costError: string | null = null;
  try {
    showCost = await costVisibleTo(shop.id, actor, ticket, "match items screen");
  } catch (error) {
    costError = error instanceof Error ? error.message : "Purchase prices could not be shown.";
  }
  const result = await listItemLinks(shop.id, query, { hideCost: !showCost });
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Match items"
        description={`${shop.name} — which GoKesari product each item in your software is. Matched items take their stock, price and tax from your software.`}
        action={<LinkButton href={`/shop/settings/integrations?shop=${shop.id}`} variant="secondary">Back</LinkButton>}
      />
      {actor.via === "SUPPORT" ? <CostTicketForm shopId={shop.id} ticket={ticket} shown={showCost} error={costError} path="/shop/settings/integrations/mapping" /> : null}
      <ItemMapping
        shopId={shop.id}
        items={JSON.parse(JSON.stringify(result.items))}
        total={result.total}
        page={query.page}
        pageSize={result.pageSize}
        status={query.status ?? ""}
        q={query.q ?? ""}
      />
    </div>
  );
}
