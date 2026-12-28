"use client";

/**
 * A product's photos (docs/product-photos-viewer-2026-12): one large photo to swipe through, with
 * dots, a counter, arrows and thumbnails; tapping it opens the photos full screen, where they zoom by
 * pinch, double tap, the mouse wheel or the + / − buttons.
 */
import clsx from "clsx";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";

import { Icon } from "@/components/board/icons";
import { SafeImage } from "@/components/safe-image";
import { L, tr, type Lang } from "@/lib/board/i18n";
import { clampPan, zoomAt, MAX_ZOOM, type ZoomView } from "@/lib/photo-zoom";

export interface ProductPhoto {
  id: string;
  url: string | null;
  alt: string;
}

const T = {
  photos: L("Product photos", "उत्पाद की फ़ोटो", "उत्पादनाचे फोटो"),
  photoN: L("Photo {n} of {total}", "फ़ोटो {n} / {total}", "फोटो {n} / {total}"),
  open: L("Tap to zoom", "बड़ा देखने के लिए टैप करें", "मोठा पाहण्यासाठी टॅप करा"),
  previous: L("Previous photo", "पिछली फ़ोटो", "मागील फोटो"),
  next: L("Next photo", "अगली फ़ोटो", "पुढील फोटो"),
  zoomIn: L("Zoom in", "बड़ा करें", "मोठे करा"),
  zoomOut: L("Zoom out", "छोटा करें", "लहान करा"),
  close: L("Close photos", "फ़ोटो बंद करें", "फोटो बंद करा"),
  hint: L("Pinch or double-tap to zoom", "ज़ूम के लिए पिंच या दो बार टैप करें", "झूमसाठी पिंच किंवा दोनदा टॅप करा"),
} as const;

/** A row of full-width slides that snaps: which one is in view, and moving to another. */
function useSlides(count: number, start = 0) {
  const ref = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(start);
  const onScroll = useCallback(() => {
    const el = ref.current;
    if (el && el.clientWidth) setIndex(Math.min(count - 1, Math.max(0, Math.round(el.scrollLeft / el.clientWidth))));
  }, [count]);
  const goTo = useCallback((n: number, smooth = true) => {
    const el = ref.current;
    if (el && n >= 0 && n < count) el.scrollTo({ left: n * el.clientWidth, behavior: smooth ? "smooth" : "instant" });
  }, [count]);
  return { ref, index, onScroll, goTo };
}

const SLIDES = "flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

export function ProductPhotos({ photos, lang = "en" }: { photos: ProductPhoto[]; lang?: Lang }) {
  const { ref, index, onScroll, goTo } = useSlides(photos.length);
  const [openAt, setOpenAt] = useState<number | null>(null);
  const many = photos.length > 1;
  const position = (n: number) => tr(T.photoN, lang).replace("{n}", String(n + 1)).replace("{total}", String(photos.length));

  return (
    <section className="w-full max-w-md" aria-label={tr(T.photos, lang)} data-testid="product-gallery">
      <div className="relative overflow-hidden rounded-2xl border border-cream-200 bg-white">
        <div ref={ref} onScroll={onScroll} className={SLIDES} data-testid="photo-slides">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              // Without a photo there is nothing to look at closer.
              disabled={!p.url}
              onClick={() => setOpenAt(i)}
              // Off-screen slides are reached with the arrows and thumbnails, not by tabbing.
              tabIndex={i === index ? 0 : -1}
              aria-label={`${p.alt} — ${position(i)}. ${tr(T.open, lang)}`}
              className="aspect-square w-full shrink-0 snap-center cursor-zoom-in focus-visible:-outline-offset-4 disabled:cursor-default"
            >
              <SafeImage src={p.url} size="large" alt="" className="h-full w-full object-contain" />
            </button>
          ))}
        </div>
        {photos[index]?.url ? (
          <span className="pointer-events-none absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 text-xs font-semibold text-white" aria-hidden>
            <Icon name="zoom-in" size={16} /> {tr(T.open, lang)}
          </span>
        ) : null}
        {many ? (
          <>
            <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/65 px-2.5 py-1 text-xs font-semibold tabular-nums text-white" role="status" aria-label={position(index)} data-testid="photo-position">
              {index + 1} / {photos.length}
            </span>
            <Arrow side="left" label={tr(T.previous, lang)} hidden={index === 0} onClick={() => goTo(index - 1)} />
            <Arrow side="right" label={tr(T.next, lang)} hidden={index === photos.length - 1} onClick={() => goTo(index + 1)} />
          </>
        ) : null}
      </div>
      {many ? (
        <ul className="mt-2 flex gap-2 overflow-x-auto p-1" data-testid="photo-thumbnails">
          {photos.map((p, i) => (
            <li key={p.id} className="shrink-0">
              <button
                type="button"
                onClick={() => goTo(i)}
                aria-label={position(i)}
                aria-current={i === index}
                className={clsx("block h-14 w-14 overflow-hidden rounded-lg border-2 bg-white", i === index ? "border-kesari-700" : "border-cream-200")}
              >
                <SafeImage src={p.url} size="thumb" alt="" className="h-full w-full object-contain" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {openAt != null ? (
        <PhotoViewer
          photos={photos}
          start={openAt}
          lang={lang}
          position={position}
          onClose={(at) => {
            setOpenAt(null);
            goTo(at, false);
          }}
        />
      ) : null}
    </section>
  );
}

function Arrow({ side, label, hidden, onClick, dark = false }: { side: "left" | "right"; label: string; hidden: boolean; onClick: () => void; dark?: boolean }) {
  if (hidden) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={clsx(
        "absolute top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full",
        // Fingers swipe: a button there would catch a swipe that starts at the edge. Screen readers keep it.
        "[@media(hover:none)]:sr-only",
        side === "left" ? "left-2" : "right-2",
        dark ? "bg-black/60 text-white ring-1 ring-white/40 hover:bg-black/80" : "border border-cream-200 bg-white/90 text-ink-900 shadow",
      )}
    >
      <Icon name={side === "left" ? "chevron-left" : "chevron-right"} size={24} />
    </button>
  );
}

const NONE: ZoomView = { scale: 1, x: 0, y: 0 };

/** The photos over the whole screen. Swiping moves between them; a zoomed photo is dragged instead. */
function PhotoViewer({ photos, start, lang, position, onClose }: { photos: ProductPhoto[]; start: number; lang: Lang; position: (n: number) => string; onClose: (at: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { ref, index, onScroll, goTo } = useSlides(photos.length, start);
  const [view, setView] = useState<ZoomView>(NONE);
  const [shown, setShown] = useState(start);
  if (shown !== index) {
    setShown(index);
    setView(NONE);
  }

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    goTo(start, false);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      el?.close();
    };
  }, [goTo, start]);

  const box = () => {
    const r = ref.current!.getBoundingClientRect();
    return { width: r.width, height: r.height, left: r.left, top: r.top };
  };
  /** Zooms about a point of the screen (the middle when none is given). */
  const zoomTo = (scale: number, clientX?: number, clientY?: number) =>
    setView((v) => {
      const b = box();
      return zoomAt(v, scale, clientX == null ? 0 : clientX - b.left - b.width / 2, clientY == null ? 0 : clientY - b.top - b.height / 2, b);
    });

  /* Fingers on the photo: two pinch, one drags a zoomed photo; two quick taps zoom in or back out. */
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const lastTap = useRef({ at: 0, x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.current.size === 1) moved.current = 0;
    if (view.scale > 1 || fingers.current.size > 1) {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    }
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const before = fingers.current.get(e.pointerId);
    if (!before) return;
    const now = { x: e.clientX, y: e.clientY };
    moved.current += Math.hypot(now.x - before.x, now.y - before.y);
    const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    fingers.current.set(e.pointerId, now);
    const b = box();
    if (other) {
      const was = Math.hypot(before.x - other.x, before.y - other.y) || 1;
      const is = Math.hypot(now.x - other.x, now.y - other.y);
      const mid = { x: (now.x + other.x) / 2 - b.left - b.width / 2, y: (now.y + other.y) / 2 - b.top - b.height / 2 };
      setView((v) => zoomAt(v, (v.scale * is) / was, mid.x, mid.y, b));
    } else if (view.scale > 1) {
      setView((v) => clampPan({ ...v, x: v.x + now.x - before.x, y: v.y + now.y - before.y }, b));
    }
  };
  const onPointerEnd = (e: ReactPointerEvent) => {
    const wasOn = fingers.current.delete(e.pointerId);
    if (fingers.current.size === 0) setDragging(false);
    if (!wasOn || e.type !== "pointerup" || fingers.current.size > 0 || moved.current > 12) return;
    const now = { at: e.timeStamp, x: e.clientX, y: e.clientY };
    const last = lastTap.current;
    if (now.at - last.at < 350 && Math.hypot(now.x - last.x, now.y - last.y) < 40) {
      lastTap.current = { at: 0, x: 0, y: 0 };
      zoomTo(view.scale > 1 ? 1 : 2.5, e.clientX, e.clientY);
    } else lastTap.current = now;
  };

  // On the document: zooming can take the focus away from what had it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") goTo(index + 1);
      else if (e.key === "ArrowLeft") goTo(index - 1);
      else if (e.key === "+" || e.key === "=") zoomTo(view.scale * 1.5);
      else if (e.key === "-") zoomTo(view.scale / 1.5);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const zoomed = view.scale > 1;
  const button = "grid h-11 w-11 place-items-center rounded-full bg-black/60 text-white ring-1 ring-white/40 hover:bg-black/80 disabled:opacity-40";

  return createPortal(
    <dialog
      ref={dialog}
      aria-label={tr(T.photos, lang)}
      data-testid="photo-viewer"
      onCancel={(e) => {
        e.preventDefault();
        onClose(index);
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none select-none overflow-hidden bg-black p-0 text-white"
    >
      <div
        ref={ref}
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) zoomTo(view.scale * Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
        }}
        // A swipe between photos is the browser's own scroll; pinching and dragging a zoomed photo are ours.
        style={{ touchAction: zoomed ? "none" : "pan-x" }}
        className={clsx(SLIDES, "h-full w-full", zoomed && "overflow-x-hidden!")}
        data-testid="viewer-slides"
      >
        {photos.map((p, i) => (
          <div key={p.id} className="flex h-full w-full shrink-0 snap-center items-center justify-center overflow-hidden" aria-hidden={i !== index}>
            <div
              className={clsx("h-full w-full py-16", !dragging && "transition-transform duration-150 motion-reduce:transition-none")}
              style={i === index ? { transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` } : undefined}
              data-testid={i === index ? "viewer-photo" : undefined}
              data-scale={i === index ? view.scale.toFixed(2) : undefined}
            >
              <SafeImage src={p.url} size="large" alt={p.alt} className="pointer-events-none h-full w-full object-contain" />
            </div>
          </div>
        ))}
      </div>

      <div className="absolute inset-x-0 top-0 flex items-center justify-between p-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <span className="rounded-full bg-black/60 px-3 py-1.5 text-sm font-semibold tabular-nums" role="status" aria-label={position(index)}>
          {index + 1} / {photos.length}
        </span>
        <div className="flex gap-2">
          <button type="button" className={button} aria-label={tr(T.zoomOut, lang)} disabled={!zoomed} onClick={() => zoomTo(view.scale / 1.5)}>
            <Icon name="zoom-out" size={24} />
          </button>
          <button type="button" className={button} aria-label={tr(T.zoomIn, lang)} disabled={view.scale >= MAX_ZOOM} onClick={() => zoomTo(view.scale * 1.5)}>
            <Icon name="zoom-in" size={24} />
          </button>
          <button type="button" className={button} aria-label={tr(T.close, lang)} onClick={() => onClose(index)}>
            <Icon name="x" size={24} />
          </button>
        </div>
      </div>
      {zoomed ? null : (
        <>
          <Arrow dark side="left" label={tr(T.previous, lang)} hidden={index === 0} onClick={() => goTo(index - 1)} />
          <Arrow dark side="right" label={tr(T.next, lang)} hidden={index === photos.length - 1} onClick={() => goTo(index + 1)} />
          <p className="pointer-events-none absolute inset-x-0 bottom-0 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-sm text-white/80">{tr(T.hint, lang)}</p>
        </>
      )}
    </dialog>,
    document.body,
  );
}
