"use client";

import { useRef, useState } from "react";

import { Alert, Button } from "@/components/ui";

export interface UploadedImage {
  id: string;
  url: string;
}

/** DISPUTE_EVIDENCE (event layer): photos on a dispute case. */
export type ImageUploadPurpose = "PRODUCT" | "RETURN_EVIDENCE" | "DISPUTE_EVIDENCE";

const MAX_SIDE = 1600;
const QUALITY = 0.82;

/** Shown when a phone photo is in a format the browser cannot read and the server does not take (HEIC / HEIF). */
export const HEIC_NOT_SUPPORTED =
  "This photo is in HEIC format, which this browser cannot read. In your camera settings choose 'Most compatible' (JPEG), or take the photo again with the Take photo button.";

const SERVER_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/** HEIC / HEIF by declared type, file name or the `ftyp` box in the first bytes (phones often send no type). */
async function looksLikeHeic(file: Blob & { name?: string }): Promise<boolean> {
  if (/^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name ?? "")) return true;
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const box = String.fromCharCode(...head.subarray(4, 12));
    return /^ftyp(hei[cxms]|hev[cxms]|mif1|msf1)/.test(box);
  } catch {
    return false;
  }
}

type Drawable = { source: CanvasImageSource; width: number; height: number; release: () => void };

/** Decodes a photo: createImageBitmap first (EXIF orientation applied), then an <img> element, which some phone browsers decode when createImageBitmap refuses. */
async function decode(file: Blob): Promise<Drawable | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      /* try the <img> route */
    }
  }
  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("decode"));
    });
    if (!img.naturalWidth || !img.naturalHeight) {
      URL.revokeObjectURL(url);
      return null;
    }
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/**
 * Prepares a phone photo for upload: any picture the browser can read (including an iPhone HEIC photo on
 * Safari, or a file the phone sends with no type) is scaled to at most `maxSide` px and re-encoded as JPEG,
 * so camera photos of 4–12 MB upload quickly and stay inside the server's limits (JPEG / PNG / WebP only).
 * A file the browser cannot read is sent as it is and the server decides — except HEIC, which the server
 * never takes, so the shop owner gets a clear message instead of "Upload a JPEG, PNG or WebP image".
 */
export async function prepareImage(file: File, opts: { maxSide?: number; quality?: number } = {}): Promise<Blob> {
  const maxSide = opts.maxSide ?? MAX_SIDE;
  if (file.type === "image/gif") return file;
  const drawable = await decode(file);
  if (!drawable) {
    if (await looksLikeHeic(file)) throw new Error(HEIC_NOT_SUPPORTED);
    return file;
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(drawable.width, drawable.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(drawable.width * scale));
    canvas.height = Math.max(1, Math.round(drawable.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // JPEG has no transparency: a transparent PNG (a logo) gets a white background, not a black one.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(drawable.source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", opts.quality ?? QUALITY));
    if (!blob || blob.size === 0) return file;
    // Keep the original only when it is already a type the server takes, no bigger and needs no resizing.
    if (scale === 1 && SERVER_TYPES.has(file.type) && file.size <= blob.size) return file;
    return blob;
  } catch {
    return file;
  } finally {
    drawable.release();
  }
}

/** The JPEG file name for a prepared photo ("IMG_0012.HEIC" → "IMG_0012.jpg"). */
export function jpegName(name: string): string {
  return (name.replace(/\.\w+$/, "") || "photo") + ".jpg";
}

/**
 * Shrinks a picture in the browser (longest side ≤ 1600px, JPEG 82%) so phone
 * photos upload quickly and stay well inside the server's limits. See prepareImage.
 */
export async function shrinkImage(file: File): Promise<Blob> {
  return prepareImage(file);
}

/** Uploads one file to /api/images and returns its id and URL. */
export async function uploadImage(file: File, purpose: ImageUploadPurpose): Promise<UploadedImage> {
  const blob = await shrinkImage(file);
  const form = new FormData();
  form.append("file", blob, blob === file ? file.name : jpegName(file.name));
  form.append("purpose", purpose);
  const res = await fetch("/api/images", { method: "POST", body: form });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(payload?.error?.message ?? "Could not upload the image.");
  return { id: payload.id, url: payload.url };
}

/** A small multi-image picker with previews, used for return and dispute photos. */
export function ImageUploader({
  purpose,
  value,
  onChange,
  max = 6,
  label = "Add photos",
}: {
  purpose: ImageUploadPurpose;
  value: UploadedImage[];
  onChange: (images: UploadedImage[]) => void;
  max?: number;
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    const next = [...value];
    for (const file of Array.from(files)) {
      if (next.length >= max) {
        setError(`You can add up to ${max} photos.`);
        break;
      }
      try {
        next.push(await uploadImage(file, purpose));
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not upload the image.");
      }
    }
    onChange(next);
    setBusy(false);
    if (input.current) input.current.value = "";
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {value.map((image) => (
          <div key={image.id} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.url} alt="Uploaded" className="h-16 w-16 rounded-lg border border-cream-200 object-cover" />
            <button
              type="button"
              aria-label="Remove photo"
              onClick={() => onChange(value.filter((i) => i.id !== image.id))}
              className="absolute -right-1 -top-1 h-5 w-5 rounded-full bg-ink-900 text-xs leading-5 text-white"
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => void pick(e.target.files)}
      />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="mt-2"
        disabled={busy || value.length >= max}
        onClick={() => input.current?.click()}
      >
        {busy ? "Uploading…" : label}
      </Button>
      {error ? (
        <div className="mt-2">
          <Alert tone="warning">{error}</Alert>
        </div>
      ) : null}
    </div>
  );
}
