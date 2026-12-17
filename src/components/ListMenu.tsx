import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { Bell, Check, Layers, MessageSquareWarning, Pencil, RotateCw } from 'lucide-react';
import { useApp } from '../state/AppContext';
import { PROVIDER_CATALOG } from '../services/weather';

export interface ListMenuProps {
  open: boolean;
  onClose(): void;
  /** Positioning: 'fixed' for the phone/tablet page, 'absolute' inside the split-view sidebar. */
  position?: 'fixed' | 'absolute';
}

/** Three ascending outline bars (IMG_0092 `Units` glyph). */
function UnitsBarsIcon() {
  return (
    <svg width="26" height="22" viewBox="0 0 26 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="1.5" y="10" width="6" height="8.5" rx="1.6" />
      <rect x="10" y="6" width="6" height="12.5" rx="1.6" />
      <rect x="18.5" y="1.5" width="6" height="17" rx="1.6" />
    </svg>
  );
}

function BellWithDot() {
  return (
    <span className="relative inline-flex">
      <Bell size={22} strokeWidth={1.8} aria-hidden="true" />
      <span
        className="absolute -top-[1px] right-[1px] h-[7px] w-[7px] rounded-full bg-white"
        style={{ boxShadow: '0 0 0 1.5px rgba(56,62,70,0.95)' }}
        aria-hidden="true"
      />
    </span>
  );
}

interface ItemProps {
  icon: ReactNode;
  label: string;
  subtitle?: string;
  checked?: boolean;
  radio?: boolean;
  onSelect(): void;
}

function MenuItem({ icon, label, subtitle, checked, radio, onSelect }: ItemProps) {
  return (
    <button
      type="button"
      role={radio ? 'menuitemradio' : 'menuitem'}
      aria-checked={radio ? !!checked : undefined}
      tabIndex={-1}
      onClick={onSelect}
      className="flex min-h-12 w-full items-center gap-0 px-[18px] py-[10px] text-left text-white outline-none transition-colors hover:bg-white/[0.06] focus-visible:bg-white/[0.10] active:bg-white/[0.12]"
    >
      <span className="flex w-[22px] shrink-0 items-center justify-start" aria-hidden="true">
        {checked ? <Check size={19} strokeWidth={2.2} /> : null}
      </span>
      <span className="flex w-[38px] shrink-0 items-center justify-center" aria-hidden="true">
        {icon}
      </span>
      <span className="ml-[12px] min-w-0 flex-1">
        <span className="block text-[20px] font-normal leading-[1.2]">{label}</span>
        {subtitle ? (
          <span className="mt-[2px] block truncate text-[13px] leading-[1.2] text-white/65">{subtitle}</span>
        ) : null}
      </span>
    </button>
  );
}

function Divider() {
  return <div role="separator" className="mx-4 h-px bg-white/[0.12]" />;
}

/**
 * `...` overflow popover (spec §5.3, IMG_0092). 252px liquid-glass menu anchored top-right,
 * scale-in from the top-right corner, transparent scrim dismisses, Back closes (priority 50).
 */
export function ListMenu({ open, onClose, position = 'fixed' }: ListMenuProps) {
  const { settings, updateSettings, setEditMode, openSheet, pwa } = useApp();
  const menuRef = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  // Back handler (priority 50) is registered eagerly in ListPage so Back during lazy chunk load still works.

  useEffect(() => {
    if (!open) {
      setShown(false);
      return;
    }
    const raf = requestAnimationFrame(() => {
      setShown(true);
      const first = menuRef.current?.querySelector<HTMLElement>('[role^="menuitem"]');
      first?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  if (!open) return null;

  const providerName = PROVIDER_CATALOG.find((p) => p.id === settings.defaultProvider)?.name ?? settings.defaultProvider;
  const tempUnit = settings.units.temperature;

  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };

  const setTemp = (t: 'C' | 'F') => {
    if (settings.units.temperature !== t) updateSettings({ units: { ...settings.units, temperature: t } });
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(idx + 1) % items.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      onClose();
    }
  };

  const posClass = position === 'fixed' ? 'fixed' : 'absolute';

  return (
    <>
      {/* Scrim is always viewport-fixed so a tap on the split-view detail pane also dismisses the menu. */}
      <div className="fixed inset-0 z-[59]" aria-hidden="true" onClick={onClose} onContextMenu={(e) => e.preventDefault()} />
      <div
        ref={menuRef}
        role="menu"
        aria-label="Weather options"
        onKeyDown={onKeyDown}
        className={`${posClass} liquid-glass-menu z-[60] overflow-x-hidden overflow-y-auto overscroll-contain py-[10px]`}
        style={{
          top: 'var(--safe-top-pad)',
          right: position === 'fixed' ? 'max(20px, env(safe-area-inset-right, 0px))' : 16,
          width: 252,
          maxWidth: 'calc(100% - 32px)',
          // Landscape phones (≈390px tall): scroll inside the menu instead of running off-screen.
          maxHeight:
            position === 'fixed'
              ? 'calc(100dvh - var(--safe-top-pad) - var(--safe-bottom-pad, 0px) - 12px)'
              : 'calc(100% - var(--safe-top-pad) - 12px)',
          borderRadius: 32,
          transformOrigin: 'top right',
          transform: shown ? 'scale(1)' : 'scale(0.88)',
          opacity: shown ? 1 : 0,
          transition: 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <div role="group">
          <MenuItem
            icon={<Pencil size={22} strokeWidth={1.8} />}
            label="Edit List"
            onSelect={run(() => setEditMode(true))}
          />
          <MenuItem icon={<BellWithDot />} label="Notifications" onSelect={run(() => openSheet({ kind: 'notifications' }))} />
        </div>
        <Divider />
        <div role="group" aria-label="Temperature unit">
          <MenuItem
            radio
            checked={tempUnit === 'C'}
            icon={<span className="text-[22px] font-medium leading-none">°C</span>}
            label="Celsius"
            onSelect={run(() => setTemp('C'))}
          />
          <MenuItem
            radio
            checked={tempUnit === 'F'}
            icon={<span className="text-[22px] font-medium leading-none">°F</span>}
            label="Fahrenheit"
            onSelect={run(() => setTemp('F'))}
          />
        </div>
        <Divider />
        <div role="group">
          <MenuItem icon={<UnitsBarsIcon />} label="Units" onSelect={run(() => openSheet({ kind: 'units' }))} />
          <MenuItem
            icon={<Layers size={22} strokeWidth={1.8} />}
            label="Data Source"
            subtitle={providerName}
            onSelect={run(() => openSheet({ kind: 'dataSource' }))}
          />
        </div>
        <Divider />
        <div role="group">
          <MenuItem
            icon={<MessageSquareWarning size={22} strokeWidth={1.8} />}
            label="Report an Issue"
            onSelect={run(() => openSheet({ kind: 'report' }))}
          />
          <MenuItem
            icon={<RotateCw size={20} strokeWidth={1.8} />}
            label={pwa.updateAvailable ? 'Update App' : 'Force Refresh'}
            subtitle={
              pwa.updateAvailable
                ? `New version ready · v${pwa.appVersion}`
                : pwa.versionStatus === 'latest'
                  ? `v${pwa.appVersion} · Latest`
                  : pwa.versionLabel
            }
            onSelect={run(() => (pwa.updateAvailable ? pwa.applyUpdate() : pwa.forceRefresh()))}
          />
        </div>
      </div>
    </>
  );
}
