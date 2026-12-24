/** Explicit response projection. Internal provider IDs, host URLs/passwords,
 * response tokens, activity/CRM links, and arbitrary metadata stay server-side. */
export function standaloneCalendarEvent(event: any) {
  if (!event) return null;
  const fields = ['id','title','description','location','starts_at','ends_at','timezone','is_all_day','status','visibility','show_as','meeting_provider','recurrence_rule','recurrence_series_id','recurrence_original_start','recurrence_virtual','source_event_id','series_recurrence_rule'];
  const result = Object.fromEntries(fields.map(key=>[key,event[key]]));
  const protectedGuest=event.meeting_metadata?.crm_guest_meeting_preview===true||event.meeting_metadata?.external_guest_manual_pilot===true||event.meeting_metadata?.external_guest_email_pilot===true;
  const nativeMeet=event.mail_private===true&&event.visibility==='private'&&event.meeting_metadata?.setu_meet_v3===true&&event.meeting_provider==='custom'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(event.id)&&event.meeting_url==='/meet/event/'+event.id;
  result.meeting_url = protectedGuest?null:nativeMeet?event.meeting_url:safeCalendarUrl(event.meeting_url);
  if(nativeMeet&&!protectedGuest){result.meeting_metadata={setu_meet_v3:true};if(Number.isInteger(event.ics_sequence)&&event.ics_sequence>=0)result.ics_sequence=event.ics_sequence;}
  result.calendar_attendees = (event.calendar_attendees ?? []).map((row:any)=>({email:row.email,name:row.name,attendee_type:row.attendee_type,rsvp_status:row.rsvp_status,responded_at:row.responded_at}));
  result.calendar_reminders = (event.calendar_reminders ?? []).map((row:any)=>({minutes_before:row.minutes_before,channel:row.channel}));
  result.calendar_event_links = [];
  result.standalone_read_only = !standaloneCalendarEditable(event);
  const metadata=event.meeting_metadata;
  if (metadata?.source === 'mail_ics') result.meeting_metadata = Object.fromEntries(['source','source_message_id','source_attachment_id','source_ics_response','organizer_email','organizer_name'].map(key=>[key,metadata[key]]));
  return result;
}

export function safeCalendarUrl(value: unknown) {
  if (!value) return null;
  try { const url = new URL(String(value)); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}

export function standaloneCalendarBody(body:any) {
  // Preserve already-linked CRM metadata by omitting links entirely on edits.
  // Never accept a client attempt to link an arbitrary CRM or mailbox record.
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (body.links !== undefined && (!Array.isArray(body.links) || body.links.length)) return null;
  if (body?.meetingUrl && !safeCalendarUrl(body.meetingUrl)) return null;
  const {links:_ignored,...rest}=body;
  return {...rest,visibility:'private'};
}

export function standaloneCalendarOwner(target:any,userId:string) {
  return target?.root?.owner_user_id === userId && (!target.existing || target.existing.owner_user_id === userId);
}

/** Existing CRM events are view-only on Mail; no implicit transfer of ownership/context. */
export function standaloneCalendarEditable(event:any) {
  return event?.mail_private === true && event.visibility === 'private' &&
    Array.isArray(event.calendar_event_links) && event.calendar_event_links.length === 0 &&
    event.meeting_metadata?.source !== 'mail_ics' && !event.meeting_metadata?.sales_meeting &&
    !event.meeting_metadata?.crm_guest_meeting_preview &&
    !event.meeting_metadata?.external_guest_manual_pilot && !event.meeting_metadata?.external_guest_email_pilot;
}
export function standaloneCalendarTargetEditable(target:any) {
  return standaloneCalendarEditable(target.root) && (!target.existing || standaloneCalendarEditable(target.existing));
}
