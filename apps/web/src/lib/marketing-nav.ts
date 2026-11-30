type DropdownParts = {
  item: HTMLElement;
  trigger: HTMLButtonElement;
  panel: HTMLElement;
  links: HTMLElement[];
};

type TimerMap = Map<HTMLElement, number>;

const DESKTOP_QUERY = '(min-width: 1024px)';
const HOVER_QUERY = '(hover: hover) and (pointer: fine)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

const OPEN_DELAY_MS = 180;
const CLOSE_DELAY_MS = 150;
const PANEL_EXIT_MS = 150;
const MOBILE_EXIT_MS = 180;

function matches(query: string): boolean {
  return window.matchMedia(query).matches;
}

function motionExitDuration(duration: number): number {
  return matches(REDUCED_MOTION_QUERY) ? 0 : duration;
}

function focusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.hidden && element.getAttribute('aria-hidden') !== 'true');
}

function getDropdownParts(item: HTMLElement): DropdownParts | null {
  const trigger = item.querySelector<HTMLButtonElement>('[data-mega-trigger]');
  const panel = item.querySelector<HTMLElement>('[data-mega-panel]');
  if (!trigger || !panel) return null;
  return {
    item,
    trigger,
    panel,
    links: Array.from(panel.querySelectorAll<HTMLElement>('a[href]')),
  };
}

export function initMarketingNav(): void {
  const header = document.querySelector<HTMLElement>('[data-mkt-header]');
  if (!header) return;

  const desktopMedia = window.matchMedia(DESKTOP_QUERY);
  const items = Array.from(header.querySelectorAll<HTMLElement>('[data-mega-item]'));
  const dropdowns = items
    .map(getDropdownParts)
    .filter((parts): parts is DropdownParts => parts !== null);

  const openTimers: TimerMap = new Map();
  const closeTimers: TimerMap = new Map();
  const hideTimers: TimerMap = new Map();
  let openItem: HTMLElement | null = null;

  const clearTimer = (map: TimerMap, item: HTMLElement) => {
    const timer = map.get(item);
    if (timer !== undefined) window.clearTimeout(timer);
    map.delete(item);
  };

  const finishClose = ({ item, trigger, panel }: DropdownParts) => {
    panel.dataset.state = 'closed';
    item.dataset.state = 'closed';
    trigger.setAttribute('aria-expanded', 'false');
    clearTimer(hideTimers, item);
    hideTimers.set(
      item,
      window.setTimeout(() => {
        if (panel.dataset.state === 'closed') panel.hidden = true;
        hideTimers.delete(item);
      }, motionExitDuration(PANEL_EXIT_MS)),
    );
  };

  const closeDropdown = (parts: DropdownParts, immediate = false) => {
    clearTimer(openTimers, parts.item);
    clearTimer(closeTimers, parts.item);
    if (openItem === parts.item) openItem = null;
    if (immediate || motionExitDuration(PANEL_EXIT_MS) === 0) {
      finishClose(parts);
      return;
    }
    closeTimers.set(
      parts.item,
      window.setTimeout(() => {
        finishClose(parts);
        closeTimers.delete(parts.item);
      }, CLOSE_DELAY_MS),
    );
  };

  const closeOthers = (except?: HTMLElement) => {
    for (const parts of dropdowns) {
      if (parts.item !== except) closeDropdown(parts, true);
    }
  };

  const revealPanel = (parts: DropdownParts) => {
    closeOthers(parts.item);
    openItem = parts.item;
    clearTimer(hideTimers, parts.item);
    parts.panel.hidden = false;
    parts.panel.dataset.state = 'closed';
    parts.item.dataset.state = 'closed';
    parts.trigger.setAttribute('aria-expanded', 'true');
    // Let the browser paint the closed state before opening so enter animation retargets cleanly.
    void parts.panel.offsetWidth;
    parts.panel.dataset.state = 'open';
    parts.item.dataset.state = 'open';
  };

  const openDropdown = (parts: DropdownParts, immediate = false) => {
    clearTimer(closeTimers, parts.item);
    clearTimer(openTimers, parts.item);
    if (openItem === parts.item && parts.panel.dataset.state === 'open') return;
    if (immediate || openItem !== null) {
      revealPanel(parts);
      return;
    }
    openTimers.set(
      parts.item,
      window.setTimeout(() => {
        revealPanel(parts);
        openTimers.delete(parts.item);
      }, OPEN_DELAY_MS),
    );
  };

  const closeAll = () => {
    for (const parts of dropdowns) closeDropdown(parts, true);
  };

  const desktopPointer = () => matches(HOVER_QUERY) && desktopMedia.matches;
  const topLevelTriggers = Array.from(header.querySelectorAll<HTMLElement>('.mkt-nav .mkt-trigger'));

  for (const navTrigger of topLevelTriggers) {
    navTrigger.addEventListener('keydown', (event) => {
      if (!desktopMedia.matches) return;
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      const index = topLevelTriggers.indexOf(navTrigger);
      let nextIndex = index;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % topLevelTriggers.length;
      if (event.key === 'ArrowLeft') nextIndex = (index - 1 + topLevelTriggers.length) % topLevelTriggers.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = topLevelTriggers.length - 1;
      const next = topLevelTriggers[nextIndex];
      if (next && next !== navTrigger) {
        event.preventDefault();
        next.focus();
      }
    });
  }

  for (const parts of dropdowns) {
    const { item, trigger, panel, links } = parts;

    item.addEventListener('pointerenter', () => {
      if (desktopPointer()) openDropdown(parts);
    });

    item.addEventListener('pointerleave', () => {
      if (desktopPointer()) closeDropdown(parts);
    });

    item.addEventListener('focusin', () => {
      if (desktopMedia.matches) openDropdown(parts, openItem !== null);
    });

    item.addEventListener('focusout', () => {
      window.requestAnimationFrame(() => {
        if (!item.contains(document.activeElement)) closeDropdown(parts);
      });
    });

    trigger.addEventListener('click', () => {
      if (!desktopMedia.matches) return;
      if (openItem === item && panel.dataset.state === 'open') closeDropdown(parts, true);
      else openDropdown(parts, true);
    });

    trigger.addEventListener('keydown', (event) => {
      if (!desktopMedia.matches) return;
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openDropdown(parts, true);
        window.requestAnimationFrame(() => links[0]?.focus());
      }
    });

    panel.addEventListener('keydown', (event) => {
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const index = active ? links.indexOf(active) : -1;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        event.preventDefault();
        links[(index + 1 + links.length) % links.length]?.focus();
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        event.preventDefault();
        links[(index - 1 + links.length) % links.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        links[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        links[links.length - 1]?.focus();
      }
    });
  }

  document.addEventListener('pointerdown', (event) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (!dropdowns.some((parts) => parts.item.contains(target))) closeAll();
  });

  const updateScrollState = () => {
    header.classList.toggle('is-scrolled', window.scrollY > 4);
  };
  updateScrollState();
  window.addEventListener('scroll', updateScrollState, { passive: true });

  const burger = header.querySelector<HTMLButtonElement>('[data-mobile-open]');
  const overlay = header.querySelector<HTMLElement>('[data-mobile-menu]');
  const card = overlay?.querySelector<HTMLElement>('[data-mobile-card]') ?? null;
  const closeButton = overlay?.querySelector<HTMLButtonElement>('[data-mobile-close]') ?? null;
  const accordionGroups = overlay ? Array.from(overlay.querySelectorAll<HTMLElement>('[data-mobile-group]')) : [];
  let mobileOpen = false;
  let mobileHideTimer: number | undefined;
  let restoreOverflow: string | null = null;

  const setAccordion = (group: HTMLElement, open: boolean) => {
    const button = group.querySelector<HTMLButtonElement>('[data-mobile-accordion-trigger]');
    if (!button) return;
    button.setAttribute('aria-expanded', String(open));
    if (open) group.dataset.open = '';
    else delete group.dataset.open;
  };

  const setMobileMenu = (open: boolean, returnFocus = false) => {
    if (!burger || !overlay || !card) return;
    mobileOpen = open;
    burger.setAttribute('aria-expanded', String(open));
    burger.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    if (mobileHideTimer !== undefined) {
      window.clearTimeout(mobileHideTimer);
      mobileHideTimer = undefined;
    }

    if (open) {
      closeAll();
      restoreOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      overlay.hidden = false;
      overlay.dataset.state = 'closed';
      card.dataset.state = 'closed';
      void card.offsetWidth;
      overlay.dataset.state = 'open';
      card.dataset.state = 'open';
      window.requestAnimationFrame(() => closeButton?.focus());
      return;
    }

    if (restoreOverflow !== null) {
      document.documentElement.style.overflow = restoreOverflow;
      restoreOverflow = null;
    } else {
      document.documentElement.style.overflow = '';
    }
    overlay.dataset.state = 'closed';
    card.dataset.state = 'closed';
    mobileHideTimer = window.setTimeout(() => {
      if (!mobileOpen) overlay.hidden = true;
      mobileHideTimer = undefined;
    }, motionExitDuration(MOBILE_EXIT_MS));
    if (returnFocus) burger.focus();
  };

  burger?.addEventListener('click', () => setMobileMenu(!mobileOpen));
  closeButton?.addEventListener('click', () => setMobileMenu(false, true));

  overlay?.addEventListener('click', (event) => {
    if (event.target === overlay) setMobileMenu(false, true);
  });

  overlay?.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || !card) return;
    const focusable = focusableElements(card);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  for (const group of accordionGroups) {
    const button = group.querySelector<HTMLButtonElement>('[data-mobile-accordion-trigger]');
    button?.addEventListener('click', () => {
      const willOpen = button.getAttribute('aria-expanded') !== 'true';
      for (const other of accordionGroups) setAccordion(other, other === group ? willOpen : false);
    });
  }

  overlay?.addEventListener('click', (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest('a[href]')) setMobileMenu(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (mobileOpen) {
      setMobileMenu(false, true);
      return;
    }
    if (openItem) {
      const active = document.activeElement;
      const activeDropdown = active instanceof Node
        ? dropdowns.find((parts) => parts.item.contains(active))
        : undefined;
      closeAll();
      activeDropdown?.trigger.focus();
    }
  });

  desktopMedia.addEventListener('change', () => {
    closeAll();
    if (desktopMedia.matches && mobileOpen) setMobileMenu(false);
  });
}
