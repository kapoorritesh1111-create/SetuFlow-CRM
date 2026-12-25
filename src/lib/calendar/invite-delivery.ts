import {calendarGuestEmailLink,calendarGuestEmailLinkWithShare} from './calendar-guest-email-link';
import { buildIcs, type IcsAttendee, type IcsPartStat } from '@/lib/calendar/ics';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';

export type InviteAction = 'request' | 'update' | 'cancel';
export type InviteResult = { ok: boolean; sent: number; skipped: number; failed: number; partial: boolean; error?: string; outsideSubmissionAttempted?:boolean };

const RESEND_API = 'https://api.resend.com/emails';
const MAX_ATTENDEES = 100;

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function partStat(value: unknown): IcsPartStat {
  const normalized = String(value ?? 'needs_action').toLowerCase();
  if (normalized === 'accepted') return 'ACCEPTED';
  if (normalized === 'tentative') return 'TENTATIVE';
  if (normalized === 'declined') return 'DECLINED';
  return 'NEEDS-ACTION';
}

function formatWhen(event: any) {
  if (event.is_all_day) {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: event.timezone || 'UTC',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(event.starts_at));
  }
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone: event.timezone || 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(event.starts_at));
  const start = new Intl.DateTimeFormat('en-US', {
    timeZone: event.timezone || 'UTC',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(event.starts_at));
  const end = new Intl.DateTimeFormat('en-US', {
    timeZone: event.timezone || 'UTC',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(event.ends_at));
  return `${date} · ${start} – ${end}`;
}

function nativeRescheduleWhen(event: any) {
  const timezone = event.timezone || 'UTC';
  const start = new Date(event.starts_at), end = new Date(event.ends_at);
  const date = new Intl.DateTimeFormat('en-US', {timeZone:timezone,weekday:'short',year:'numeric',month:'short',day:'numeric'});
  const time = new Intl.DateTimeFormat('en-US', {timeZone:timezone,hour:'numeric',minute:'2-digit'});
  const offset = new Intl.DateTimeFormat('en-US', {timeZone:timezone,timeZoneName:'shortOffset'});
  const zone = (value:Date) => offset.formatToParts(value).find(part=>part.type==='timeZoneName')?.value;
  if (date.format(start)===date.format(end) && zone(start)===zone(end)) {
    return `${date.format(start)} · ${time.format(start)} – ${time.format(end)} ${zone(end)} (${timezone})`;
  }
  const formatter = new Intl.DateTimeFormat('en-US', {timeZone:timezone,weekday:'short',
    year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'shortOffset'});
  return `${formatter.format(start)} to ${formatter.format(end)} (${timezone})`;
}

/** Only new native guest emails; the secure direct action remains in the href. */
function nativeGuestInvitationHtml(event:any, organizerName:string, responseBase:string, updated:boolean) {
  const action=(label:string,response:string)=>`<a href="${escapeHtml(responseBase+'?response='+response)}" class="setu-rsvp" style="display:inline-block;box-sizing:border-box;min-height:44px;line-height:22px;padding:11px 13px;margin:0 4px 6px 0;background:#eef2f7;color:#16334f;text-decoration:none;border-radius:8px;font-size:14px;font-weight:bold">${label}</a>`;
  return `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(event.title)}</title>
<style>
@media only screen and (max-width:480px){.setu-card{padding:20px 16px!important}.setu-join{display:block!important;text-align:center!important}.setu-rsvp{padding-left:10px!important;padding-right:10px!important}}
@media(prefers-color-scheme:dark){.setu-bg{background-color:#111827!important}.setu-card{background-color:#1e293b!important;color:#f8fafc!important}.setu-muted{color:#cbd5e1!important}.setu-brand{color:#93c5fd!important}.setu-rsvp{background:#334155!important;color:#f8fafc!important}}
</style></head>
<body class="setu-bg" style="margin:0;padding:0;background-color:#f1f5f9;color:#0f172a;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%;table-layout:fixed"><tr><td align="center" style="padding:12px 8px"><table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%;max-width:560px"><tr><td class="setu-card" style="background-color:#ffffff;border-radius:16px;padding:28px;color:#0f172a;font-size:16px;line-height:1.5;overflow-wrap:anywhere;word-break:break-word">
<p class="setu-brand" style="margin:0 0 18px;color:#194a78;font-size:13px;font-weight:bold;letter-spacing:1.1px">SETU MEET</p>
<p class="setu-muted" style="margin:0 0 4px;color:#475569;font-size:14px">${updated?'Updated meeting invitation':'Meeting invitation'}</p>
<h1 style="font-size:24px;line-height:1.25;margin:0 0 12px;font-weight:bold">${escapeHtml(event.title)}</h1>
<p class="setu-muted" style="margin:0 0 8px;color:#475569"><strong style="font-weight:bold">When:</strong> ${escapeHtml(nativeRescheduleWhen(event))}</p>
<p class="setu-muted" style="margin:0 0 8px;color:#475569"><strong>Organizer:</strong> ${escapeHtml(organizerName)}</p>
${event.location?`<p class="setu-muted" style="margin:0 0 8px;color:#475569"><strong>Location:</strong> ${escapeHtml(event.location)}</p>`:''}
<table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="width:100%;margin:22px 0 12px"><tr><td align="center" bgcolor="#0B2E4A" style="background-color:#0B2E4A;border-radius:8px"><a href="${escapeHtml(event.meeting_url)}" class="setu-join" style="display:block;padding:14px 22px;color:#fff;background-color:#0B2E4A;text-decoration:none;border-radius:8px;font-size:17px;font-weight:bold;line-height:22px">Join meeting</a></td></tr></table>
<p class="setu-muted" style="margin:0 0 22px;color:#475569;font-size:14px">No SETU account needed. Open the meeting in your browser, check your camera and microphone, then wait for the host. Use this private button the first time or when switching browsers.</p>
<p style="margin:0 0 8px;font-size:15px;font-weight:bold">Will you attend?</p>
<div style="margin:0 0 5px">${action('Accept','accepted')}${action('Tentative','tentative')}${action('Decline','declined')}</div>
<p class="setu-muted" style="margin:0;color:#475569;font-size:13px">You can also respond or add this event with the attached Calendar invitation. Its Join link works after you verify in your browser.</p>
<p class="setu-muted" style="margin:22px 0 0;color:#64748b;font-size:12px">SETU Calendar · This invitation is personal to you.</p>
</td></tr></table></td></tr></table></body></html>`;
}

function invitationHtml(event: any, attendee: any, organizerName: string, origin: string, method: 'REQUEST' | 'CANCEL', guestOnly=false, native=false, updated=false) {
  const responseBase = `${origin}/rsvp/${attendee.response_token}`;
  if (native && guestOnly && method==='REQUEST') return nativeGuestInvitationHtml(event,organizerName,responseBase,updated);
  const responses = guestOnly && !native ? '<p style="color:#475569">Open the link in your browser, check your camera and microphone, and wait for the host to admit you. No SETU account is needed.</p>' : method === 'REQUEST'
    ? `<div style="margin:22px 0 8px"><a href="${responseBase}?response=accepted" style="display:inline-block;margin-right:8px;padding:9px 13px;background:#0B2E4A;color:#fff;text-decoration:none;border-radius:7px;font-weight:700">Accept</a><a href="${responseBase}?response=tentative" style="display:inline-block;margin-right:8px;padding:9px 13px;background:#f1f5f9;color:#0f172a;text-decoration:none;border-radius:7px;font-weight:700">Tentative</a><a href="${responseBase}?response=declined" style="display:inline-block;padding:9px 13px;background:#f1f5f9;color:#0f172a;text-decoration:none;border-radius:7px;font-weight:700">Decline</a></div><p style="margin:6px 0;color:#64748b;font-size:12px">You can also respond from Outlook, Google Calendar or Apple Calendar using the attached calendar invitation.</p>`
    : '<p style="margin:16px 0;color:#b91c1c;font-weight:700">This meeting has been cancelled.</p>';
  const location = event.location ? `<p style="margin:6px 0;color:#475569"><strong>Location:</strong> ${escapeHtml(event.location)}</p>` : '';
  const join = event.meeting_url && method === 'REQUEST'
    ? `<p style="margin:20px 0"><a href="${escapeHtml(event.meeting_url)}" style="display:inline-block;padding:11px 16px;background:#0B2E4A;color:white;text-decoration:none;border-radius:8px;font-weight:700">Join meeting</a></p>`
    : '';
  const guidance = native && method === 'REQUEST' ? '<p style="color:#475569">Join directly from this email. Check your camera and microphone, then wait for the host to admit you. No SETU account is required. Your Calendar link can reopen the meeting in this verified browser; use this private email link the first time or if you switch browsers.</p>' : '';
  const title = escapeHtml(event.title);
  return `<div style="font-family:Arial,sans-serif;max-width:620px;color:#0f172a"><h2 style="margin-bottom:10px">${method === 'CANCEL' ? `Cancelled: ${title}` : updated ? `Updated: ${title}` : title}</h2><p style="margin:6px 0;color:#475569">${escapeHtml(native ? nativeRescheduleWhen(event) : formatWhen(event))}</p>${location}${join}${guidance}${responses}<p style="margin-top:22px;color:#64748b">Organized by ${escapeHtml(organizerName)}</p><p style="color:#94a3b8;font-size:12px">Setu Calendar · Calendar invitation attached.</p></div>`;
}

async function sendOne(apiKey: string, payload: Record<string, unknown>, idempotencyKey?:string) {
  const response = await fetch(RESEND_API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json',
      ...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{}) },
    ...(idempotencyKey?{redirect:'error' as const,cache:'no-store' as const}:{}),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({})) as any;
  if (!response.ok) throw new Error(data?.message || data?.error || `Resend returned ${response.status}.`);
  return data;
}

function monthStart() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

async function providerAllowance(admin: any, organizationId: string, pending: number, required = false): Promise<{ ok: boolean; error?: string }> {
  const unavailable = { ok: false, error: 'Setu Communications monthly email allowance is unavailable.' };
  if (pending <= 0) return { ok: true };
  if (!admin) return required ? unavailable : { ok: true };
  const [{ data: entitlement, error: entitlementError }, { data: usage, error: usageError }] = await Promise.all([
    admin.from('mail_entitlements').select('status,monthly_message_limit,current_period_messages').eq('organization_id', organizationId).maybeSingle(),
    admin.from('mail_usage_monthly_rollups').select('resend_inbound_messages,resend_outbound_messages').eq('organization_id', organizationId).eq('period_start', monthStart()).maybeSingle(),
  ]);
  if (!entitlement || entitlement.status !== 'active' || required && (entitlementError || usageError)) return required ? unavailable : { ok: true };
  const limit = Number(entitlement.monthly_message_limit ?? 0);
  if (!limit) return { ok: false, error: 'Setu Communications monthly email allowance is unavailable.' };
  const used = usage
    ? Number(usage.resend_inbound_messages ?? 0) + Number(usage.resend_outbound_messages ?? 0)
    : Number(entitlement.current_period_messages ?? 0);
  if (required && (!Number.isSafeInteger(limit) || !Number.isSafeInteger(used) || used < 0)) return unavailable;
  return used + pending <= limit
    ? { ok: true }
    : { ok: false, error: 'Calendar invitations would exceed the organization’s monthly Setu Communications email allowance.' };
}

async function resolveCalendarSender(admin: any, event: any, organizerName: string, standaloneSender?: {mailboxId:string;address:string}) {
  if (admin && event?.organization_id && event?.owner_user_id) {
    let query = admin
      .from('mail_mailbox_access')
      .select('mailbox_id,is_primary,can_send')
      .eq('organization_id', event.organization_id)
      .eq('user_id', event.owner_user_id)
      .eq('can_send', true);
    if (standaloneSender) query = query.eq('mailbox_id',standaloneSender.mailboxId).eq('can_read',true);
    const {data:accessRows,error:accessError}=await query
      .order('is_primary', { ascending: false })
      .limit(10);

    const mailboxIds = (accessRows ?? []).map((row: any) => row.mailbox_id).filter(Boolean);
    if (mailboxIds.length) {
      const { data: mailboxes } = await admin
        .from('mail_mailboxes')
        .select('id,address,status')
        .eq('organization_id', event.organization_id)
        .in('id', mailboxIds)
        .eq('status', 'active');
      const mailbox = (accessRows ?? [])
        .map((access: any) => (mailboxes ?? []).find((item: any) => item.id === access.mailbox_id))
        .find((item: any) => item?.address);
      if (mailbox?.address && !accessError && (!standaloneSender || String(mailbox.address).toLowerCase()===standaloneSender.address.toLowerCase())) {
        const safeName = String(organizerName || 'Setu Calendar').replace(/[<>]/g, '').trim().slice(0, 120) || 'Setu Calendar';
        const address=String(mailbox.address).trim().toLowerCase();
        return {from:`${safeName} <${address}>`,address,authorized:true};
      }
    }
  }

  if (standaloneSender) return null;
  const configured = String(process.env.RESEND_FROM_EMAIL || '').trim();
  return configured?{from:configured,address:null,authorized:false}:null;
}

// Read-only: confirm the same mailbox selection and allowance as the actual
// sender. A fallback/from address is never enough for an outside guest pilot.
export async function preflightScopedCalendarSender(scope:{organization_id:string;owner_user_id:string},
    organizerName:string, verifySender:(address:string)=>Promise<boolean>) {
  const admin = createAdminSupabaseClient() as any;
  if (!admin) return null;
  const sender = await resolveCalendarSender(admin, scope, organizerName);
  if (!sender?.authorized || !sender.address || !await verifySender(sender.address)) return null;
  const allowance = await providerAllowance(admin, scope.organization_id, 1, true);
  return allowance.ok ? sender.address : null;
}

async function meterInvitation(admin: any, event: any, attendee: any, sequence: number, method: string) {
  if (!admin) return;
  const result = await admin.from('mail_usage_events').insert({
    organization_id: event.organization_id,
    mailbox_id: null,
    provider: 'resend',
    metric: 'resend_outbound_message',
    quantity: 1,
    provider_reference: `calendar_invite:${attendee.id}:${sequence}:${method}`,
    metadata: { source: 'calendar_invitation', event_id: event.id, attendee_id: attendee.id, sequence, method },
    occurred_at: new Date().toISOString(),
  });
  if (result.error && result.error.code !== '23505') {
    console.warn('[setu-calendar:usage] invitation metering failed', {
      eventId: event.id,
      attendeeId: attendee.id,
      error: result.error.message,
    });
  }
}

export async function deliverCalendarInvitations(options: {
  db: any;
  event: any;
  organizerEmail: string;
  organizerName: string;
  origin: string;
  action?: InviteAction;
  force?: boolean;
  /** Server-verified mailbox assignment for standalone Calendar. Never accept from a client body. */
  standaloneSender?: {mailboxId:string;address:string};
  // Server binding only. Never pass a client-supplied URL, origin or recipient
  // flag. Existing Calendar sender and provider allowance checks still apply.
  outsideMeet?: {
    approvedGuestOrigin:string;
    verifiedGuestPreviewShare?:URL;
    productionMultiMeet?:true;
    /** Verified original organizer; matches both sender selection and historical iTIP identity. */
    originalOrganizer?:string;
    nativeReschedule?:true;
    outsideAttendeeIds:ReadonlySet<string>;
    clickTrackingDisabled:(senderAddress:string)=>Promise<boolean>;
    perRecipientLink?:(eventId:string,recipient:string)=>Promise<string|null>;
  };
}): Promise<InviteResult> {
  const { db, event, organizerEmail, organizerName, origin, force = false } = options;
  if(event.meeting_metadata?.external_guest_manual_pilot===true)
    return {ok:false,sent:0,skipped:0,failed:0,partial:false,error:'No Calendar email can be sent for this manual guest-link pilot.'};
  const action = options.action ?? 'request';
  const apiKey = String(process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) return { ok: false, sent: 0, skipped: 0, failed: 0, partial: false, error: 'Calendar email delivery is not configured.' };

  const attendees = Array.isArray(event.calendar_attendees) ? event.calendar_attendees : [];
  if (attendees.length > MAX_ATTENDEES) {
    return { ok: false, sent: 0, skipped: 0, failed: attendees.length, partial: false, error: `Calendar invitations support up to ${MAX_ATTENDEES} attendees per event.` };
  }
  if (!attendees.length) return { ok: true, sent: 0, skipped: 0, failed: 0, partial: false };

  const method: 'REQUEST' | 'CANCEL' = action === 'cancel' || event.status === 'cancelled' ? 'CANCEL' : 'REQUEST';
  if (method === 'REQUEST' && event.meeting_provider === 'zoom' && !event.meeting_url) {
    return { ok: false, sent: 0, skipped: 0, failed: attendees.length, partial: false, error: 'Create the Zoom meeting before sending invitations.' };
  }

  const pilot=event.meeting_metadata?.external_guest_email_pilot===true;
  const multi=event.meeting_metadata?.setu_meet_v3===true;
  const scoped=pilot||multi;
  const nativeReschedule=multi&&options.outsideMeet?.nativeReschedule===true;
  if (nativeReschedule && (!options.outsideMeet?.originalOrganizer || !Number.isInteger(event.ics_sequence) ||
    event.ics_sequence < 1 || typeof event.updated_at !== 'string' || !Number.isFinite(Date.parse(event.updated_at)) ||
    attendees.some((a:any)=>!Number.isInteger(a.last_invited_sequence)||a.last_invitation_method!=='REQUEST'))) {
    return {ok:false,sent:0,skipped:0,failed:attendees.length,partial:false,error:'The original invitation cannot be verified.'};
  }
  // No generic invite/re-send/cancel path may email an ordinary Workspace
  // link for this special event, or send to a different recipient set.
  if(scoped!==Boolean(options.outsideMeet)||scoped&&(method!=='REQUEST'||action!==(nativeReschedule?'update':'request')||
    (pilot&&(multi||options.outsideMeet?.productionMultiMeet===true||attendees.length!==1||!options.outsideMeet?.verifiedGuestPreviewShare))||
    (multi&&(options.outsideMeet?.productionMultiMeet!==true||attendees.length<1||attendees.length>4))||
    attendees.some((a:any)=>!options.outsideMeet?.outsideAttendeeIds.has(String(a.id))))){
    return {ok:false,sent:0,skipped:0,failed:attendees.length,partial:false,error:'This protected meeting can only be sent through its Calendar guest invitation.'};
  }
  const admin = createAdminSupabaseClient() as any;
  const sender = await resolveCalendarSender(admin, event, organizerName, options.standaloneSender);
  if (!sender || (scoped||options.standaloneSender)&&(!sender.authorized||!sender.address)||
      options.outsideMeet?.originalOrganizer&&sender.address!==options.outsideMeet.originalOrganizer) {
    return { ok: false, sent: 0, skipped: 0, failed: attendees.length, partial: false, error: 'No verified Setu sending mailbox is available for Calendar invitations.' };
  }

  const from=scoped?`SETU Calendar <${sender.address}>`:sender.from;
  const replyTo=(scoped||options.standaloneSender)?sender.address!:organizerEmail;
  const icsAttendees: IcsAttendee[] = attendees.map((attendee: any) => ({
    email: String(attendee.email || '').trim().toLowerCase(),
    name: attendee.name || null,
    role: attendee.attendee_type === 'optional' ? 'OPT-PARTICIPANT' : 'REQ-PARTICIPANT',
    partstat: partStat(attendee.rsvp_status),
  }));
  const sequence = Number(event.ics_sequence ?? 0);
  const seriesId = event.recurrence_series_id || event.id;
  const calendarDefinition = {
    uid: seriesId,
    title: event.title,
    description: event.description,
    location: event.location,
    startsAt: event.starts_at,
    endsAt: event.ends_at,
    timezone: event.timezone,
    isAllDay: Boolean(event.is_all_day),
    organizerEmail:replyTo,
    organizerName,
    attendees: icsAttendees,
    meetingUrl: event.meeting_url,
    sequence,
    revisionTimestamp:nativeReschedule?event.updated_at:undefined,
    showAs: event.show_as,
    recurrenceRule: event.recurrence_series_id ? null : event.recurrence_rule,
    recurrenceId: event.recurrence_series_id ? event.recurrence_original_start : null,
  };
  const ics = buildIcs(calendarDefinition,method);

  const pending = attendees.filter((attendee: any) => (force&&!scoped) || Number(attendee.last_invited_sequence ?? -1) !== sequence || attendee.last_invitation_method !== method);
  const skipped = attendees.length - pending.length;
  const allowance = await providerAllowance(admin, event.organization_id, pending.length, scoped||Boolean(options.standaloneSender));
  if (!allowance.ok) return { ok: false, sent: 0, skipped, failed: pending.length, partial: false, error: allowance.error };

  let outsideSubmissionAttempted=false;
  const results: Array<{ ok: boolean }> = [];
  for (let index = 0; index < pending.length; index += 8) {
    const batch = pending.slice(index, index + 8);
    const settled = await Promise.all(batch.map(async (attendee: any) => {
      const email = String(attendee.email || '').trim().toLowerCase();
      if (!email || !attendee.response_token) return { ok: false };
      const subjectPrefix = method === 'CANCEL' ? 'Cancelled' : action === 'update' || sequence > 0 ? 'Updated invitation' : 'Invitation';
      const outside=method==='REQUEST'&&options.outsideMeet?.outsideAttendeeIds.has(String(attendee.id))
        ?options.outsideMeet:null;
      try {
        let mailEvent=event,mailIcs=ics;
        if(outside){
          if(!sender.address||!await outside.clickTrackingDisabled(sender.address))return {ok:false};
          {
            const raw=await outside.perRecipientLink?.(String(event.id),email) ?? null;
            const meetingUrl=multi?calendarGuestEmailLink(raw,outside.approvedGuestOrigin,String(event.id)):
              outside.verifiedGuestPreviewShare?calendarGuestEmailLinkWithShare(raw,outside.approvedGuestOrigin,String(event.id),outside.verifiedGuestPreviewShare):null;
            if(!meetingUrl)return {ok:false};
            mailEvent={...event,meeting_url:meetingUrl};
          }
          // Keep the bearer exclusively in the direct email action. For
          // production native meetings, the already-validated guest link also
          // supplies a non-secret Calendar URL (only origin and event path).
          // Opening this link still requires an independently redeemed guest
          // session. Never copy the guest fragment, query, RSVP token or host URL.
          const verifiedGuestUrl=multi?new URL(mailEvent.meeting_url):null;
          const calendarJoinUrl=verifiedGuestUrl?verifiedGuestUrl.origin+verifiedGuestUrl.pathname:null;
          const calendarJoinGuidance=calendarJoinUrl
            ?'Joining for the first time, or from a different browser? Use the private Join meeting button in your original invitation email to verify your invitation. Then you can return via this Calendar link.'
            :null;
          mailIcs=buildIcs({...calendarDefinition,meetingUrl:calendarJoinUrl,description:calendarJoinGuidance,location:null,
            attendees:icsAttendees.filter(a=>a.email===email)},method);
        }
        if(outside)outsideSubmissionAttempted=true;
        const response = await sendOne(apiKey, {
          from,
          to: [email],
          reply_to: replyTo,
          subject: `${subjectPrefix}: ${event.title}`,
          html: invitationHtml(mailEvent, attendee, organizerName, origin, method,Boolean(outside),multi,nativeReschedule),
          ...(multi&&outside?{text:[nativeReschedule?'Updated: '+mailEvent.title:mailEvent.title,nativeRescheduleWhen(mailEvent),
            'Join meeting\n'+mailEvent.meeting_url,
            'Use this private email link the first time, or when joining from a different browser. The Calendar link reopens the meeting in your verified browser.',
            'To Accept, Tentative or Decline, use the attached calendar invitation.',
            'Organized by '+organizerName].join('\n\n')}:{}),
          attachments: [{
            filename: method === 'CANCEL' ? 'cancelled-event.ics' : 'invite.ics',
            content: Buffer.from(mailIcs).toString('base64'),
            content_type: `text/calendar; method=${method}; charset=UTF-8`,
          }],
        },outside?`calendar-guest/${event.id}/${attendee.id}/${sequence}`:undefined);
        if(outside&&(typeof response?.id!=='string'||!response.id.trim()))return {ok:false};
        await meterInvitation(admin, event, attendee, sequence, method);
        const mark=db.from('calendar_attendees').update({
          last_invited_at: new Date().toISOString(),
          last_invited_sequence: sequence,
          last_invitation_method: method,
        }).eq('id', attendee.id).eq('organization_id', event.organization_id);
        if (nativeReschedule) {
          const marked=await mark.eq('event_id',event.id).eq('last_invited_sequence',attendee.last_invited_sequence).select('id').maybeSingle();
          if (marked.error || marked.data?.id!==attendee.id) return {ok:false};
        } else await mark;
        return { ok: true };
      } catch (error) {
        console.warn('[setu-calendar:invite] delivery failed', {
          eventId: event.id,
          attendeeId: attendee.id,
          error: outside?'Unable to deliver scoped guest invitation.':error instanceof Error ? error.message : 'Unknown invitation delivery error',
        });
        return { ok: false };
      }
    }));
    results.push(...settled);
  }

  const sent = results.filter(result => result.ok).length;
  const failed = results.length - sent;
  return {
    ok: failed === 0,
    sent,
    skipped,
    failed,
    partial: sent > 0 && failed > 0,
    ...(scoped?{outsideSubmissionAttempted}:{}),
    ...(sent === 0 && failed > 0 ? { error: 'Unable to send calendar invitations.' } : {}),
  };
}
