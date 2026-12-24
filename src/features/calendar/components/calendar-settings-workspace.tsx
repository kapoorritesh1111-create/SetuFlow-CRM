'use client';

import themeStyles from '@/components/layout/communication-theme.module.css';
import { CommunicationAppearanceControl } from '@/components/layout/communication-appearance-control';

import { useEffect, useMemo, useRef, useState } from 'react';
import { calendarTimeZoneOptions, safeCalendarTimeZone } from '@/lib/calendar/display-timezone';
import { Bell, CalendarClock, CheckCircle2, ExternalLink, Mail, RefreshCw, Save, Video, XCircle } from 'lucide-react';

type AvailabilityRow = { weekday: number; start_time: string; end_time: string; timezone: string; is_active?: boolean };
type DayModel = { weekday: number; enabled: boolean; startTime: string; endTime: string };
type ZoomState = { configured: boolean; connected: boolean; accountEmail?: string | null; status?: string };
type PreferencesPayload = {
  preferences?: { timezone?: string; timezoneConfigured?:boolean; defaultReminderMinutes?: number; defaultReminderChannels?: string[] };
  communications?: { enabled?: boolean; canManage?: boolean; adminUrl?: string };
};

const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const defaultDays = (): DayModel[] => DAYS.map((_, weekday) => ({ weekday, enabled: weekday >= 1 && weekday <= 5, startTime: '09:00', endTime: '17:00' }));

export function CalendarSettingsWorkspace({mailOnly=false}:{mailOnly?:boolean}={}) {
  const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const [days, setDays] = useState<DayModel[]>(defaultDays);
  const [timezone, setTimezone] = useState(browserTimezone);
  const [defaultReminder, setDefaultReminder] = useState(15);
  const [emailReminder, setEmailReminder] = useState(false);
  const [communications, setCommunications] = useState<PreferencesPayload['communications'] | null>(null);
  const [zoom, setZoom] = useState<ZoomState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [zoneSaving, setZoneSaving] = useState(false);
  const [zoneNotice, setZoneNotice] = useState('');
  const savedPreferences = useRef({ timezone: browserTimezone, defaultReminderMinutes:15, defaultReminderChannels:['in_app'] });
  const requestBusy = useRef(false);
  const configuredZone = useRef(true);

  async function load() {
    setLoading(true); setNotice('');
    try {
      const [availabilityResponse, zoomResponse, preferenceResponse] = await Promise.all([
        fetch('/api/calendar/availability', { cache: 'no-store' }),
        mailOnly ? Promise.resolve(new Response('{}',{status:200})) : fetch('/api/calendar/zoom', { cache: 'no-store' }),
        fetch('/api/calendar/preferences', { cache: 'no-store' }),
      ]);
      const availabilityPayload = await availabilityResponse.json();
      const zoomPayload = await zoomResponse.json();
      const preferencePayload = await preferenceResponse.json() as PreferencesPayload;
      if (!availabilityResponse.ok) throw new Error(availabilityPayload.error || 'Unable to load working hours.');
      if (!preferenceResponse.ok) throw new Error((preferencePayload as any).error || 'Unable to load Calendar preferences.');
      const rows = Array.isArray(availabilityPayload.availability) ? availabilityPayload.availability as AvailabilityRow[] : [];
      if (rows.length) {
        const byDay = new Map(rows.map(row => [row.weekday, row]));
        setDays(DAYS.map((_, weekday) => {
          const row = byDay.get(weekday);
          return { weekday, enabled: Boolean(row && row.is_active !== false), startTime: row?.start_time?.slice(0,5) || '09:00', endTime: row?.end_time?.slice(0,5) || '17:00' };
        }));
      }
      const preference = preferencePayload.preferences;
      configuredZone.current = preference?.timezoneConfigured !== false;
      const savedZone = safeCalendarTimeZone(configuredZone.current?preference?.timezone || rows[0]?.timezone:null, browserTimezone);
      savedPreferences.current = { timezone:savedZone, defaultReminderMinutes:Number(preference?.defaultReminderMinutes ?? 15), defaultReminderChannels:preference?.defaultReminderChannels?.length ? preference.defaultReminderChannels : ['in_app'] };
      setTimezone(savedZone);
      setDefaultReminder(Number(preference?.defaultReminderMinutes ?? 15));
      setEmailReminder(Boolean(preference?.defaultReminderChannels?.includes('email')));
      setCommunications(preferencePayload.communications || null);
      setZoom(zoomResponse.ok ? { configured: Boolean(zoomPayload.configured), connected: Boolean(zoomPayload.connected), accountEmail: zoomPayload.accountEmail || null, status: zoomPayload.status } : { configured: false, connected: false });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to load Calendar settings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const timezoneOptions = useMemo(() => calendarTimeZoneOptions(timezone,browserTimezone),[timezone,browserTimezone]);
  const enabledCount = useMemo(() => days.filter(day => day.enabled).length, [days]);

  async function saveTimezone(nextZone:string) {
    if (requestBusy.current || (nextZone === savedPreferences.current.timezone && configuredZone.current)) return;
    requestBusy.current = true; setTimezone(nextZone); setZoneSaving(true); setZoneNotice('Saving time zone…');
    try {
      const response = await fetch('/api/calendar/preferences', { method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({...savedPreferences.current,timezone:nextZone}),keepalive:true });
      const result = await response.json().catch(()=>({}));
      if (!response.ok || result.preferences?.timezone !== nextZone) throw new Error(result.error || 'Time zone could not be confirmed. Please try again.');
      savedPreferences.current = {...savedPreferences.current,timezone:nextZone};configuredZone.current=true;
      setZoneNotice(`Saved · Calendar now uses ${nextZone}.`);
    } catch(error) {setTimezone(savedPreferences.current.timezone);setZoneNotice(error instanceof Error?error.message:'Unable to save time zone. Try again.');}
    finally {requestBusy.current=false;setZoneSaving(false);}
  }
  async function saveCalendarSettings() {
    if (requestBusy.current) return;
    const enabled = days.filter(day => day.enabled);
    if (!enabled.length) { setNotice('Choose at least one work day.'); return; }
    if (enabled.some(day => !day.startTime || !day.endTime || day.endTime <= day.startTime)) { setNotice('Each work day needs a valid start and end time.'); return; }
    requestBusy.current=true;setSaving(true); setNotice('');
    try {
      const [availabilityResponse, preferenceResponse] = await Promise.all([
        fetch('/api/calendar/availability', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ timezone, days: enabled.map(day => ({ weekday: day.weekday, startTime: day.startTime, endTime: day.endTime })) }),
        }),
        fetch('/api/calendar/preferences', {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ timezone, defaultReminderMinutes: defaultReminder, defaultReminderChannels: emailReminder ? ['in_app','email'] : ['in_app'] }),
        }),
      ]);
      const availabilityPayload = await availabilityResponse.json().catch(() => ({}));
      const preferencePayload = await preferenceResponse.json().catch(() => ({}));
      if (!availabilityResponse.ok) throw new Error(availabilityPayload.error || 'Unable to save working hours.');
      if (!preferenceResponse.ok) throw new Error(preferencePayload.error || 'Unable to save Calendar preferences.');
      configuredZone.current=true;savedPreferences.current={timezone,defaultReminderMinutes:defaultReminder,defaultReminderChannels:emailReminder?['in_app','email']:['in_app']};
      setNotice('Calendar settings saved. New events will use this time zone and reminder default.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to save Calendar settings.');
    } finally {
      requestBusy.current=false;setSaving(false);
    }
  }

  if (loading) return <div className="grid min-h-[60vh] place-items-center text-sm font-semibold text-content-muted">Loading Calendar settings…</div>;

  return <div className={`${themeStyles.scope} h-full overflow-y-auto bg-surface-app p-5 md:p-8`}>
    <div className="mx-auto max-w-5xl">
      <div className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-3 bg-surface-app py-2">
        <div><div className="text-[11px] font-bold uppercase tracking-[.14em] text-content-accent">Setu Calendar</div><h1 className="mt-1 text-2xl font-bold text-content-primary">Calendar settings</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-content-muted">Set your canonical time zone, work week, reminder defaults and meeting-provider readiness for Setu Communications.</p></div>
        <div className="flex flex-wrap gap-2"> <button onClick={() => void saveCalendarSettings()} disabled={saving || zoneSaving || !communications?.enabled} className="inline-flex items-center gap-2 rounded-lg bg-brand-800 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"><Save size={15}/>{saving ? 'Saving…' : 'Save settings'}</button>{!mailOnly?<a href="/calendar/booking" className="rounded-lg border border-line border-line bg-surface-1 px-4 py-2 text-xs font-bold text-content-secondary">Booking page</a>:null}<a href="/calendar" aria-disabled={zoneSaving||saving} onClick={e=>{if(zoneSaving||saving)e.preventDefault();}} className="rounded-lg border border-line border-line bg-surface-1 px-4 py-2 text-xs font-bold text-content-secondary">Back to calendar</a></div>
      </div>

      {notice ? <div className={`mt-5 rounded-xl border border-line p-3 text-sm font-bold ${notice.includes('saved') ? 'border-success-border bg-success-bg text-success-fg' : 'border-warning-border bg-warning-bg text-warning-fg'}`}>{notice}</div> : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-[1fr_330px]">
        <section className="rounded-2xl border border-line border-line bg-surface-1 p-5 shadow-sm">
          <div className="flex items-start justify-between gap-4"><div><CalendarClock size={22} className="text-content-accent"/><h2 className="mt-3 text-base font-bold text-content-primary">Time zone & working hours</h2><p className="mt-1 text-xs leading-5 text-content-muted">Events are stored in UTC with this source time zone so wall-clock schedules stay predictable across daylight-saving changes.</p></div><span className="rounded-full bg-surface-2 px-3 py-1 text-[10px] font-bold text-content-accent">{enabledCount} WORK DAYS</span></div>
          <label className="mt-5 block text-xs font-bold text-content-secondary">Calendar time zone<select aria-label="Calendar time zone" value={timezone} disabled={zoneSaving||saving||!communications?.enabled} onChange={event => void saveTimezone(event.target.value)} className="mt-1 w-full rounded-xl border border-line bg-surface-1 p-3 text-sm outline-none focus:border-accent-500">{timezoneOptions.map(value => <option value={value} key={value}>{value.replaceAll('_',' ')}</option>)}</select></label>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-content-muted"><span>Time zone saves automatically. Existing meeting times are unchanged.</span><button type="button" disabled={zoneSaving||saving||(timezone===browserTimezone&&configuredZone.current)||!communications?.enabled} onClick={()=>void saveTimezone(browserTimezone)} className="rounded-md border border-line px-2.5 py-1.5 font-bold text-content-accent disabled:opacity-50">Use device time zone ({browserTimezone})</button></div>{zoneNotice?<p role="status" className={`mt-2 text-xs font-semibold ${zoneNotice.startsWith('Saved')?'text-success-fg':zoneSaving?'text-content-muted':'text-danger-fg'}`}>{zoneNotice}</p>:null}
          <div className="mt-5 overflow-hidden rounded-xl border border-line border-line">
            {days.map(day => <div key={day.weekday} className="grid grid-cols-2 items-center gap-2 border-b border-line border-line p-2 last:border-b-0 sm:grid-cols-[130px_1fr_1fr]">
              <label className="col-span-2 flex items-center gap-2 text-xs font-bold text-content-secondary sm:col-span-1"><input type="checkbox" checked={day.enabled} onChange={event => setDays(current => current.map(item => item.weekday === day.weekday ? { ...item, enabled: event.target.checked } : item))} className="h-4 w-4"/>{DAYS[day.weekday]}</label>
              {day.enabled ? <><input type="time" aria-label={`${DAYS[day.weekday]} start time`} value={day.startTime} onChange={event => setDays(current => current.map(item => item.weekday === day.weekday ? { ...item, startTime: event.target.value } : item))} className="rounded-lg border border-line border-line p-2 text-xs font-semibold"/><input type="time" aria-label={`${DAYS[day.weekday]} end time`} value={day.endTime} onChange={event => setDays(current => current.map(item => item.weekday === day.weekday ? { ...item, endTime: event.target.value } : item))} className="rounded-lg border border-line border-line p-2 text-xs font-semibold"/></> : <span className="col-span-2 text-xs font-semibold text-content-muted">Not a working day</span>}
            </div>)}
          </div>

          <div className="mt-5 rounded-xl border border-line border-line bg-surface-2 p-4">
            <div className="flex items-center gap-2"><Bell size={17} className="text-content-accent"/><div className="text-sm font-bold text-content-primary">Default reminder</div></div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold text-content-secondary">Remind me<select value={defaultReminder} onChange={event => setDefaultReminder(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-line border-line bg-surface-1 p-2.5 text-xs font-semibold"><option value={5}>5 minutes before</option><option value={10}>10 minutes before</option><option value={15}>15 minutes before</option><option value={30}>30 minutes before</option><option value={60}>1 hour before</option><option value={1440}>1 day before</option></select></label><label className="flex items-end gap-2 pb-2 text-xs font-bold text-content-secondary"><input type="checkbox" checked={emailReminder} onChange={event => setEmailReminder(event.target.checked)} className="h-4 w-4"/>Also send by email</label></div>
            <p className="mt-2 text-[11px] leading-5 text-content-muted">In-app reminders are always enabled. This default applies to new events and can still be changed per event.</p>
          </div>

          <div className="mt-5 flex justify-end"><button onClick={() => void saveCalendarSettings()} disabled={saving || zoneSaving || !communications?.enabled} className="inline-flex items-center gap-2 rounded-xl bg-brand-800 px-5 py-3 text-sm font-bold text-white disabled:opacity-50"><Save size={16}/>{saving ? 'Saving…' : 'Save working hours & reminders'}</button></div>
        </section>

        <aside className="space-y-4"><section className="rounded-panel border border-line bg-surface-1 p-5"><CommunicationAppearanceControl/></section>
          <section className="rounded-2xl border border-line border-line bg-surface-1 p-5 shadow-sm"><Mail size={22} className="text-content-accent"/><h2 className="mt-3 text-base font-bold text-content-primary">Setu Communications</h2>{communications?.enabled ? <><div className="mt-3 flex items-center gap-2 text-xs font-bold text-success-fg"><CheckCircle2 size={16}/>Enabled for this organization</div><p className="mt-2 text-xs leading-5 text-content-muted">Calendar, invitations and email reminders are operating under the organization Communications entitlement.</p></> : <><div className="mt-3 flex items-center gap-2 text-xs font-bold text-warning-fg"><XCircle size={16}/>Not enabled</div><p className="mt-2 text-xs leading-5 text-content-muted">An owner or admin must enable Setu Communications before Calendar can save settings or send invitations.</p></>}{!mailOnly&&communications?.canManage ? <a href={communications.adminUrl || '/admin/mail'} className="mt-4 inline-flex items-center gap-2 text-xs font-bold text-content-accent">Manage Communications <ExternalLink size={13}/></a> : null}</section>
          {!mailOnly?<><section className="rounded-2xl border border-line border-line bg-surface-1 p-5 shadow-sm"><Video size={22} className="text-content-accent"/><h2 className="mt-3 text-base font-bold text-content-primary">Zoom</h2>{!zoom?.configured ? <><div className="mt-3 flex items-center gap-2 text-xs font-bold text-warning-fg"><XCircle size={16}/>Integration setup required</div><p className="mt-2 text-xs leading-5 text-content-muted">Zoom OAuth is not configured for this Setu environment yet.</p></> : zoom.connected ? <><div className="mt-3 flex items-center gap-2 text-xs font-bold text-success-fg"><CheckCircle2 size={16}/>Connected</div>{zoom.accountEmail ? <p className="mt-2 break-all text-xs font-semibold text-content-muted">{zoom.accountEmail}</p> : null}<a href="/api/calendar/zoom/connect" className="mt-4 inline-flex items-center gap-2 rounded-lg border border-line border-line px-3 py-2 text-xs font-bold text-content-secondary"><RefreshCw size={14}/>Reconnect Zoom</a></> : <><div className="mt-3 flex items-center gap-2 text-xs font-bold text-warning-fg"><XCircle size={16}/>Not connected</div><p className="mt-2 text-xs leading-5 text-content-muted">Connect your own Zoom account so Setu can create, update and cancel meetings for you.</p><a href="/api/calendar/zoom/connect" className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand-800 px-3 py-2 text-xs font-bold text-white"><Video size={14}/>Connect Zoom</a></>}</section>
          <section className="rounded-2xl border border-line border-line bg-surface-1 p-5 shadow-sm"><h2 className="text-sm font-bold text-content-primary">Public booking</h2><p className="mt-2 text-xs leading-5 text-content-muted">Configure duration, buffer, minimum notice, booking window and meeting type on your booking page.</p><a href="/calendar/booking" className="mt-4 inline-flex items-center gap-2 text-xs font-bold text-content-accent">Open booking settings <ExternalLink size={13}/></a></section></>:null}
        </aside>
      </div>
    </div>
  </div>;
}
