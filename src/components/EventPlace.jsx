import React from 'react';
import { MapPin } from 'lucide-react';

/** A calendar event's calendar and location, on one line of its card. */
export default function EventPlace({ task, className = '' }) {
  if (!task.calendarName && !task.location) return null;
  return (
    <div
      data-event-place
      title={[task.calendarName, task.location].filter(Boolean).join(' · ')}
      className={`min-w-0 overflow-hidden whitespace-nowrap flex items-center gap-1 ${className}`}
    >
      {task.calendarName && <span className={`truncate ${task.location ? 'flex-shrink-0 max-w-[50%]' : ''}`}>{task.calendarName}</span>}
      {task.calendarName && task.location && <span className="opacity-50">·</span>}
      {task.location && <><MapPin size={9} className="flex-shrink-0" /><span className="truncate">{task.location}</span></>}
    </div>
  );
}
