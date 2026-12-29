import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';

/** How far the outline stands out from the card, px. */
const OUTLINE_PX = 4;

/**
 * The Trash shown while a task is dragged with the mouse, at the bottom
 * middle. With the pointer on it the card being dragged is outlined in red
 * (#2668): a long card is held anywhere along it, so the card can look well
 * clear of the Trash while a drop would still delete it. The browser draws the
 * dragged card and it cannot be changed during a drag, so the outline is a box
 * of ours behind it, a little larger, moved with the pointer.
 */
export default function DragTrash() {
  const { dragOverRecycleBin, setDragOverRecycleBin, handleDragOverRecycleBin, handleDropOnRecycleBin, dragImageBoxRef } = useDayPlannerCtx();
  const [pointer, setPointer] = useState(null);
  const box = dragImageBoxRef.current;
  return (
    <>
      <div
        data-drag-bin
        onDragOver={(e) => { handleDragOverRecycleBin(e); setPointer({ x: e.clientX, y: e.clientY }); }}
        onDragLeave={() => setDragOverRecycleBin(false)}
        onDrop={handleDropOnRecycleBin}
        className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-16 h-16 rounded-full shadow-xl flex items-center justify-center transition-all duration-150 pointer-events-auto ${dragOverRecycleBin ? 'bg-red-600 scale-110' : 'bg-red-500'}`}
      >
        {/* Not a target of its own: entering it left the button, and the
            highlight went out with the drag still over it. */}
        <Trash2 size={26} className="text-white pointer-events-none" />
      </div>
      {dragOverRecycleBin && pointer && box && (
        <div
          data-drag-delete-outline
          className="fixed z-50 pointer-events-none rounded-xl border-4 border-red-500 bg-red-500/40"
          style={{
            left: pointer.x - box.x - OUTLINE_PX,
            top: pointer.y - box.y - OUTLINE_PX,
            width: box.width + 2 * OUTLINE_PX,
            height: box.height + 2 * OUTLINE_PX,
          }}
        />
      )}
    </>
  );
}
