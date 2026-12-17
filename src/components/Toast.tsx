import { useApp } from '../state/AppContext';

/**
 * Floating Liquid Glass status / Undo toast. Reads `useApp().toast` (auto-dismisses after 5s).
 * Sits above the floating bottom toolbar / search pill.
 */
export function Toast() {
  const { toast, dismissToast } = useApp();
  if (!toast) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 z-[80] flex justify-center px-4"
      style={{ bottom: 'calc(var(--safe-bottom-pad) + 68px)' }}
      role="status"
      aria-live="polite"
    >
      <div
        key={toast.id}
        className="toast-in liquid-glass-menu pointer-events-auto flex w-full max-w-[420px] items-center gap-3 rounded-full py-2 pr-2 pl-5 text-white"
      >
        <p className="min-w-0 flex-1 truncate text-[15px] font-medium">{toast.message}</p>
        {toast.action ? (
          <button
            type="button"
            onClick={() => {
              toast.action?.onClick();
              dismissToast();
            }}
            className="shrink-0 rounded-full bg-white/18 px-4 py-2 text-[15px] font-semibold text-[#54DFFF] transition hover:bg-white/26 active:scale-95"
          >
            {toast.action.label}
          </button>
        ) : (
          <button
            type="button"
            onClick={dismissToast}
            className="shrink-0 rounded-full px-3 py-2 text-[14px] font-semibold text-white/70 transition hover:bg-white/10"
          >
            OK
          </button>
        )}
      </div>
    </div>
  );
}
