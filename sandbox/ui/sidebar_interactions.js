export function handleExpandedEmptySpaceClick(controller, clickEvent) {
    const target = clickEvent.target;
    const clickedHistoryShell = target === clickEvent.currentTarget;
    const clickedHistoryListBlank = target === controller.listEl;
    const clickedOutlineBlank = target === controller.conversationOutline;

    if (!clickedHistoryShell && !clickedHistoryListBlank && !clickedOutlineBlank) return;
    controller.toggle();
}

export function handleCollapsedRailEmptySpaceClick(controller, clickEvent) {
    const target = clickEvent.target;
    const clickedRailShell = target === clickEvent.currentTarget;
    const clickedRailBlankChild =
        target instanceof Element &&
        Boolean(target.closest('.collapsed-sidebar-spacer, .collapsed-sidebar-separator'));

    if (!clickedRailShell && !clickedRailBlankChild) return;
    controller.toggle();
}

export function handleDocumentClick(controller, clickEvent) {
    const target = clickEvent.target;

    if (
        controller.activeMenuId &&
        target instanceof Node &&
        !target.closest?.('.history-item-menu') &&
        !target.closest?.('.history-menu-trigger')
    ) {
        controller.closeItemMenu();
    }

    if (
        controller.isCollapsedRecentOpen &&
        target instanceof Node &&
        !controller.collapsedRecentPopover?.contains(target) &&
        !controller.collapsedRecentBtn?.contains(target)
    ) {
        controller.closeCollapsedRecentPopover();
    }
}

export function handleDocumentKeydown(controller, keyboardEvent) {
    if (keyboardEvent.key !== 'Escape') return;

    const hadMenu = Boolean(controller.activeMenuId);
    const hadRecent = controller.isCollapsedRecentOpen === true;
    controller.closeItemMenu();
    controller.closeCollapsedRecentPopover();
    if (hadMenu || hadRecent) {
        keyboardEvent.preventDefault();
        keyboardEvent.stopPropagation();
    }
}
