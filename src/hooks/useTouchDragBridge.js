import { useEffect } from 'react';
import { canBridgeTouchDrag, installTouchDragBridge } from '../utils/touchDragBridge.js';

// Drag by touch in the wide layout on a touch screen (utils/touchDragBridge.js).
// A phone and the tablet layout keep their own long-press drag (useDragDrop),
// whose cards are not marked draggable, so the bridge would find nothing there
// anyway; it is left off so the two never meet.
export const touchDragBridgeEnabled = ({ touchPrimary, isMobile, isTablet }) => (
  !!touchPrimary && !isMobile && !isTablet
);

export default function useTouchDragBridge(enabled) {
  useEffect(() => {
    if (!enabled || typeof document === 'undefined' || !canBridgeTouchDrag(window)) return undefined;
    return installTouchDragBridge(document, window);
  }, [enabled]);
}
