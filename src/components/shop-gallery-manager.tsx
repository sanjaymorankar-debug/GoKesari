"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { jpegName, shrinkImage } from "@/components/image-uploader";
import { Alert, Button } from "@/components/ui";

export interface GalleryItem {
  id: string;
  url: string;
  caption: string | null;
}

/** Owner screen: add photos to the shop gallery and remove them. */
export function ShopGalleryManager({ shopId, photos }: { shopId: string; photos: GalleryItem[] }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const body = new FormData();
        const photo = await shrinkImage(file);
        body.set("file", photo, photo === file ? file.name : jpegName(file.name));
        const res = await fetch(`/api/shops/${shopId}/gallery`, { method: "POST", body });
        if (!res.ok) {
          const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
          setError(j?.error?.message ?? "Could not upload that photo.");
          break;
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not upload that photo.");
    }
    if (input.current) input.current.value = "";
    setBusy(false);
    router.refresh();
  }

  async function remove(photoId: string) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/shops/${shopId}/gallery?photoId=${photoId}`, { method: "DELETE" });
    if (!res.ok) setError("Could not remove that photo.");
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="space-y-4" data-testid="shop-gallery-manager">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div>
        <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
        <Button type="button" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Working…" : "Add photos"}
        </Button>
      </div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {photos.map((p) => (
          <li key={p.id} className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt={p.caption ?? "Shop photo"} className="aspect-square w-full object-cover" loading="lazy" />
            <div className="flex items-center justify-between gap-2 p-2 text-xs">
              <span className="truncate">{p.caption ?? ""}</span>
              <button type="button" disabled={busy} onClick={() => remove(p.id)} className="min-h-11 px-2 font-medium text-red-700 hover:underline">
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
