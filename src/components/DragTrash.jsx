import React, { useEffect } from 'react';
import { Trash2 } from 'lucide-react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { setGhostDeleting } from '../utils/dragGhost.js';

/**
 * The Trash shown while a task is dragged with the mouse, at the bottom
 * middle. With the pointer on it the card being dragged is outlined in red
 * (#2668): a long card is held anywhere along it, so the card can look well
 * clear of the Trash while a drop would still delete it. The card in hand is
 * ours, so the outline is drawn on it (utils/dragGhost.js).
 */
export default function DragTrash() {
  const { dragOverRecycleBin, setDragOverRecycleBin, handleDragOverRecycleBin, handleDropOnRecycleBin } = useDayPlannerCtx();
  useEffect(() => { setGhostDeleting(dragOverRecycleBin); }, [dragOverRecycleBin]);
  return (
    <div
      data-drag-bin
      onDragOver={handleDragOverRecycleBin}
      onDragLeave={() => setDragOverRecycleBin(false)}
      onDrop={handleDropOnRecycleBin}
      className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-16 h-16 rounded-full shadow-xl flex items-center justify-center transition-all duration-150 pointer-events-auto ${dragOverRecycleBin ? 'bg-red-600 scale-110' : 'bg-red-500'}`}
    >
      {/* Not a target of its own: entering it left the button, and the
          highlight went out with the drag still over it. */}
      <Trash2 size={26} className="text-white pointer-events-none" />
    </div>
  );
}
