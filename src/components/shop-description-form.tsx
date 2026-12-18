"use client";

/**
 * The shop's description — the "About this shop" text on its public page. The owner edits it on
 * "Shop category and description"; operations on Admin → Shop → Categories. Saved through
 * PATCH /api/shops/{id} (`description`, up to 1,000 characters; blank clears it).
 */

import { useRouter } from "next/navigation";
import { useState } from "react";

import { SaveChangesBar, postJson, useSaveChanges } from "@/components/save-changes-bar";
import { Card } from "@/components/ui";

const MAX = 1000;

export function ShopDescriptionForm({ shopId, initial }: { shopId: string; initial: string | null }) {
  const router = useRouter();
  const [baseline, setBaseline] = useState(initial ?? "");
  const [text, setText] = useState(baseline);
  const dirty = text.trim() !== baseline.trim();

  const save = useSaveChanges({
    id: `shop-description:${shopId}`,
    dirty: dirty && text.trim().length <= MAX,
    onSave: async () => {
      const description = text.trim() || null;
      await postJson(`/api/shops/${shopId}`, "PATCH", { description });
      setBaseline(description ?? "");
      setText(description ?? "");
      router.refresh();
      return description ? "Shop description saved" : "Shop description removed";
    },
  });

  return (
    <Card className="space-y-3 p-4" data-testid="shop-description-form">
      <div>
        <h2 className="text-lg font-semibold text-ink-900">Shop description</h2>
        <p className="text-sm text-ink-500">Shown to customers on the shop page: what you sell, your speciality, anything they should know.</p>
      </div>
      <label className="block text-sm">
        <span className="sr-only">Shop description</span>
        <textarea
          className="min-h-32 w-full rounded-lg border border-cream-200 px-3 py-2 text-sm"
          maxLength={MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. Fresh milk, curd and paneer from our own dairy every morning. Home delivery in Kothrud."
          data-testid="shop-description-input"
        />
        <span className="mt-1 block text-right text-xs text-ink-500">
          {text.trim().length} / {MAX}
        </span>
      </label>
      <SaveChangesBar
        state={save}
        label="Save description"
        dirtyHint="Unsaved description — nothing is written yet."
        testId="shop-description-save"
      />
    </Card>
  );
}
