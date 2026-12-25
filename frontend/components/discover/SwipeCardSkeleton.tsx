// Loading placeholder with SwipeCard's shape: a photo filling the card, the
// identity lines over its bottom edge, and the two action buttons. Decorative.
export default function SwipeCardSkeleton() {
  return (
    <div className="swipe-deck" aria-hidden="true">
      <div className="swipe-card-shell bg-white flex flex-col">
        <div className="relative flex-1 min-h-0">
          <div className="skeleton-block absolute inset-0" style={{ borderRadius: 0 }} />
          <div className="absolute inset-x-5 bottom-20">
            <div className="h-7 w-1/2 rounded-md bg-white/60 mb-2" />
            <div className="h-4 w-3/4 rounded-md bg-white/60" />
          </div>
        </div>
        <div className="shrink-0 px-6 py-3.5 flex items-center gap-3">
          <div className="skeleton-block" style={{ flex: 1, height: 46, borderRadius: 8 }} />
          <div className="skeleton-block" style={{ flex: 1, height: 46, borderRadius: 8 }} />
        </div>
      </div>
    </div>
  );
}
