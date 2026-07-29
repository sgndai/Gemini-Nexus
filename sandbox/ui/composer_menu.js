const VIEWPORT_MARGIN = 8;
const MENU_GAP = 6;

function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(value, maximum));
}

export function calculateComposerMenuPosition({
    triggerRect,
    menuWidth,
    menuHeight,
    viewportWidth,
    viewportHeight,
    nested = false,
}) {
    const safeWidth = Math.max(1, menuWidth || 1);
    const safeHeight = Math.max(1, menuHeight || 1);
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - safeWidth - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - safeHeight - VIEWPORT_MARGIN);

    if (nested) {
        const right = triggerRect.right + MENU_GAP;
        const left = triggerRect.left - safeWidth - MENU_GAP;
        const fitsRight = right + safeWidth <= viewportWidth - VIEWPORT_MARGIN;
        const fitsLeft = left >= VIEWPORT_MARGIN;
        const resolvedLeft = fitsRight
            ? right
            : fitsLeft
              ? left
              : clamp(right, VIEWPORT_MARGIN, maxLeft);
        return {
            left: clamp(resolvedLeft, VIEWPORT_MARGIN, maxLeft),
            top: clamp(triggerRect.top, VIEWPORT_MARGIN, maxTop),
            horizontal: fitsRight ? 'right' : fitsLeft ? 'left' : 'clamped',
            vertical: 'aligned',
        };
    }

    const above = triggerRect.top - safeHeight - MENU_GAP;
    const below = triggerRect.bottom + MENU_GAP;
    const fitsAbove = above >= VIEWPORT_MARGIN;
    const fitsBelow = below + safeHeight <= viewportHeight - VIEWPORT_MARGIN;
    const resolvedTop = fitsAbove
        ? above
        : fitsBelow
          ? below
          : clamp(triggerRect.top > viewportHeight / 2 ? above : below, VIEWPORT_MARGIN, maxTop);

    const alignLeft = triggerRect.left;
    const alignRight = triggerRect.right - safeWidth;
    const resolvedLeft =
        alignLeft + safeWidth <= viewportWidth - VIEWPORT_MARGIN
            ? alignLeft
            : alignRight >= VIEWPORT_MARGIN
              ? alignRight
              : clamp(alignLeft, VIEWPORT_MARGIN, maxLeft);

    return {
        left: clamp(resolvedLeft, VIEWPORT_MARGIN, maxLeft),
        top: clamp(resolvedTop, VIEWPORT_MARGIN, maxTop),
        horizontal:
            resolvedLeft === alignLeft ? 'left' : resolvedLeft === alignRight ? 'right' : 'clamped',
        vertical: fitsAbove ? 'above' : fitsBelow ? 'below' : 'clamped',
    };
}

export function positionComposerMenu(menu, trigger, { nested = false } = {}) {
    if (!menu || !trigger) return null;
    const triggerRect = trigger.getBoundingClientRect();
    const position = calculateComposerMenuPosition({
        triggerRect,
        menuWidth: menu.offsetWidth || 220,
        menuHeight: menu.offsetHeight || 180,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        nested,
    });
    menu.style.left = `${position.left}px`;
    menu.style.top = `${position.top}px`;
    menu.dataset.horizontalPlacement = position.horizontal;
    menu.dataset.verticalPlacement = position.vertical;
    menu.dataset.nested = nested ? 'true' : 'false';
    return position;
}
