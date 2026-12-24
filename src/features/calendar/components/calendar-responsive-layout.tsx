import type {ReactNode} from 'react';
import themeStyles from '@/components/layout/communication-theme.module.css';

/** The meeting controls and calendar are siblings inside one bounded desktop
 * viewport. Only the calendar grid should scroll, not the entire timetable. */
export function CalendarResponsiveLayout({scheduler,mobile,desktop}:{scheduler?:ReactNode;mobile:ReactNode;desktop:ReactNode}) {
  return <div className="flex min-h-0 flex-col bg-surface-1 md:h-full md:overflow-hidden" data-calendar-responsive-layout>
    {scheduler?<div className={`${themeStyles.calendarScheduler} shrink-0`}>{scheduler}</div>:null}
    <div className="md:hidden">{mobile}</div>
    <div className={`${themeStyles.calendarDesktop} hidden min-h-0 flex-1 md:block`}>{desktop}</div>
  </div>;
}
