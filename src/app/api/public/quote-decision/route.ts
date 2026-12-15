import { revalidatePath } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { checkRateLimit, publicRateLimitKey } from '@/lib/rate-limit/simple';
import { sendWebPushToUsers } from '@/lib/notifications/web-push';
import { isStarkQuoteIssuanceToken, recordStarkIssuedQuoteDecision, StarkIssuedQuoteError } from '@/lib/quotes/stark-quote-issuance';

export async function POST(request: NextRequest) {
  const limit = await checkRateLimit(publicRateLimitKey('quote-decision', request), 12, 60 * 60 * 1000);
  if (!limit.allowed) return NextResponse.json({ error: 'Too many attempts. Try again later.' }, { status: 429 });

  const admin = createAdminSupabaseClient() as any;
  if (!admin) return NextResponse.json({ error: 'Service is not configured.' }, { status: 500 });

  let body: { token?: string; decision?: string; signerName?: string; comment?: string; acceptedTerms?: boolean };
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }

  const token = String(body.token ?? '').trim();
  const decision = body.decision === 'approved' || body.decision === 'revision_requested' || body.decision === 'rejected' ? body.decision : null;
  const signerName = String(body.signerName ?? '').trim().slice(0, 160);
  const comment = String(body.comment ?? '').trim().slice(0, 2500);
  if (!token || !decision) return NextResponse.json({ error: 'Missing quote link or decision.' }, { status: 400 });
  if (decision === 'approved' && (!signerName || body.acceptedTerms !== true)) {
    return NextResponse.json({ error: 'Enter your name and confirm acceptance before signing the quote.' }, { status: 400 });
  }
  if (decision === 'revision_requested' && comment.length < 3) {
    return NextResponse.json({ error: 'Please describe the revision you need.' }, { status: 400 });
  }
  if (decision === 'rejected' && comment.length < 3) {
    return NextResponse.json({ error: 'Please tell us why you are rejecting the quote.' }, { status: 400 });
  }

  // Never let a new immutable package fall through to the old quote-level
  // token flow: that flow resolves the editable current version.
  if (isStarkQuoteIssuanceToken(token)) {
    try {
      const result = await recordStarkIssuedQuoteDecision(admin, {
        token, decision, signerName, acceptedTerms: body.acceptedTerms === true, comment,
      });
      // The protected preview shares client data. Exercise their notification
      // paths against local fixtures; never send a preview Web Push to staff.
      if (process.env.VERCEL_ENV === 'production' && result.created && result.notifyUserId) {
        const title = result.decision === 'approved' ? 'Customer signed quote'
          : result.decision === 'rejected' ? 'Customer rejected quote' : 'Customer requested quote revision';
        const actionUrl = '/leads/' + result.leadId + '/quote?quoteId=' + result.quoteId;
        const notificationBody = result.decision === 'approved' ? 'The customer signed the issued quotation. Open it to review the order handoff.'
          : 'Open the issued quotation to review the customer response.';
        const organizationId = 'b97913cb-3b95-4247-8ced-ffdc0d392d2a';
        try {
          const notification = await admin.from('notifications').insert({
            organization_id: organizationId, user_id: result.notifyUserId, type: 'approval_request',
            title, body: notificationBody, icon: 'file-check', priority: 'high', entity_type: 'quote',
            entity_id: result.quoteId, entity_ref: 'Issued quotation', action_url: actionUrl, channels_sent: ['in_app','push'],
          });
          if (!notification.error) {
            await sendWebPushToUsers(admin, [result.notifyUserId], { title, body: notificationBody, action_url: actionUrl, priority: 'high', type: 'approval_request' }, organizationId);
          }
        } catch { /* Customer decision and order are already committed. Never resubmit on notification failure. */ }
      }
      try {
        revalidatePath('/leads/' + result.leadId + '/quote');
        revalidatePath('/quotes');
        revalidatePath('/orders');
      } catch { /* Cache refresh does not change a committed decision. */ }
      return NextResponse.json({ ok: true, decision: result.decision, reviewedAt: result.reviewedAt, handoffCreated: Boolean(result.orderId) });
    } catch (error) {
      const status = error instanceof StarkIssuedQuoteError ? error.status : 503;
      const message = status === 409 ? 'This quotation changed, expired, or already has a decision. Contact the seller for the current quotation.'
        : status === 404 ? 'Quote link not found.' : status === 400 ? 'Check the required quotation decision fields.'
        : 'The quotation decision could not be confirmed. Please try again.';
      return NextResponse.json({ error: message }, { status });
    }
  }

  const { data: quotes, error: lookupError } = await admin
    .from('quotes')
    .select('id,organization_id,lead_id,quote_number,status,created_by,current_version_id,sent_version_id,accepted_version_id,industry_metadata,lifecycle_outcome,archived_at')
    .contains('industry_metadata', { customer_review_token: token })
    .limit(1);
  if (lookupError || !quotes?.[0]) return NextResponse.json({ error: 'Quote review link not found.' }, { status: 404 });
  const quote = quotes[0];
  const quoteStatus=String(quote.status??'').toLowerCase();
  if ((decision === 'revision_requested' || decision === 'rejected') && !['draft','compiled','in_review','sent','revised','approved'].includes(quoteStatus)) {
    return NextResponse.json({ error: quoteStatus === 'accepted' ? 'This quote has already been accepted.' : 'This quote is not open for a customer revision or rejection.' }, { status: 409 });
  }
  const now = new Date().toISOString();
  const currentMeta = quote.industry_metadata ?? {};

  const nextMeta = {
    ...currentMeta,
    customer_quote_decision: decision,
    customer_quote_decision_at: now,
    customer_quote_signer_name: decision === 'approved' ? signerName : null,
    customer_quote_signed_at: decision === 'approved' ? now : null,
    customer_quote_revision_comment: decision === 'revision_requested' ? comment : null,
    customer_quote_revision_at: decision === 'revision_requested' ? now : null,
    customer_quote_rejection_comment: decision === 'rejected' ? comment : null,
    customer_quote_rejected_at: decision === 'rejected' ? now : null,
  };

  const quoteUpdate:any = {
    industry_metadata: nextMeta,
    last_customer_response_at: now,
    updated_at: now,
  };
  if (decision === 'revision_requested') {
    quoteUpdate.lifecycle_outcome = 'revision_requested';
    quoteUpdate.follow_up_at = null;
  }
  if (decision === 'rejected') {
    quoteUpdate.lifecycle_outcome = 'rejected_archived';
    quoteUpdate.archived_at = now;
    quoteUpdate.archive_reason = comment;
  }

  const { error: updateError } = await admin
    .from('quotes')
    .update(quoteUpdate)
    .eq('id', quote.id)
    .eq('organization_id', quote.organization_id);
  if (updateError) return NextResponse.json({ error: updateError.message }, { status: 500 });

  const outcomeVersionId = quote.accepted_version_id || quote.sent_version_id || quote.current_version_id || null;
  if (decision === 'rejected' && outcomeVersionId) {
    const { error: versionError } = await admin
      .from('quote_versions')
      .update({ status: 'rejected', updated_at: now })
      .eq('id', outcomeVersionId)
      .eq('quote_id', quote.id);
    if (versionError) return NextResponse.json({ error: versionError.message }, { status: 500 });
  }

  let handoffCreated = false;
  if (decision === 'approved' && quote.created_by && (quote.current_version_id || quote.sent_version_id || quote.accepted_version_id)) {
    let sentVersionId=quote.sent_version_id || null;
    if (!['sent','accepted'].includes(String(quote.status ?? '').toLowerCase())) {
      const versionId=quote.current_version_id;
      if (!versionId) return NextResponse.json({ error: 'Current quote version is missing.' }, { status: 409 });
      const { error: sendError } = await admin.rpc('app_send_quote_version_with_fanout_tx', {
        p_quote_version_id: versionId,
        p_actor_user_id: quote.created_by,
        p_actor_name: signerName || 'Customer',
        p_plain_notes: `Customer approved shared quote as ${signerName} at ${now}.`,
        p_approval_required: false,
        p_approval_state: 'none',
        p_action_source: 'public_quote_approval',
      });
      if (sendError) return NextResponse.json({ error: sendError.message }, { status: 500 });
      sentVersionId=versionId;
    }
    const { error: acceptError } = await admin.rpc('app_safe_accept_sent_quote_tx', {
      p_organization_id: quote.organization_id,
      p_quote_id: quote.id,
      p_actor_user_id: quote.created_by,
      p_notes: `Customer signed electronically as ${signerName} at ${now}.`,
    });
    handoffCreated = !acceptError;
  }

  const { data: lead } = quote.lead_id
    ? await admin.from('leads').select('company_name,contact_name').eq('id', quote.lead_id).eq('organization_id', quote.organization_id).maybeSingle()
    : { data: null };
  const customerName = lead?.company_name || lead?.contact_name || 'Customer';
  const title = decision === 'approved' ? 'Customer signed quote' : decision === 'rejected' ? 'Customer rejected quote' : 'Customer requested quote revision';
  const bodyText = decision === 'approved'
    ? `${customerName} approved and signed ${quote.quote_number || 'the quote'} as ${signerName}.`
    : decision === 'rejected'
      ? `${customerName} rejected ${quote.quote_number || 'the quote'}: ${comment}`
      : `${customerName} requested a revision to ${quote.quote_number || 'the quote'}: ${comment}`;
  const actionUrl = quote.lead_id ? `/leads/${quote.lead_id}/quote?quoteId=${quote.id}` : '/quotes';

  if (quote.created_by) {
    const { error: notificationError } = await admin.from('notifications').insert({
      organization_id: quote.organization_id,
      user_id: quote.created_by,
      type: 'approval_request',
      title,
      body: bodyText,
      icon: decision === 'approved' ? 'file-check' : decision === 'rejected' ? 'file-x' : 'file-pen-line',
      priority: 'high',
      entity_type: 'quote',
      entity_id: quote.id,
      entity_ref: quote.quote_number || 'Quote',
      action_url: actionUrl,
      channels_sent: ['in_app', 'push'],
    });
    if (!notificationError) {
      try { await sendWebPushToUsers(admin, [quote.created_by], { title, body: bodyText, action_url: actionUrl, priority: 'high', type: 'approval_request' }, quote.organization_id); } catch {}
    }
  }

  try {
    await admin.from('quote_lifecycle_events').insert({
      organization_id: quote.organization_id,
      quote_id: quote.id,
      lead_id: quote.lead_id ?? null,
      event_type: 'quote_outcome',
      outcome: decision === 'rejected' ? 'rejected_archived' : decision,
      actor_name: customerName,
      actor_type: 'customer',
      message: bodyText,
      metadata: {
        source: 'public_quote_review',
        decision,
        quote_version_id: outcomeVersionId,
        previous_status: quote.status ?? null,
      },
    });
  } catch {}

  if (quote.lead_id) {
    await admin.from('communications').insert({
      organization_id: quote.organization_id,
      lead_id: quote.lead_id,
      related_entity: 'quote',
      related_id: quote.id,
      communication_type: 'quote_message',
      direction: 'inbound',
      channel: 'system',
      subject: title,
      body: bodyText,
      summary: bodyText,
      draft_source: 'system',
      status: 'received',
      sent_at: now,
      metadata: { decision, signer_name: signerName || null, comment: comment || null, source: 'public_quote_review' },
    });
    revalidatePath(`/leads/${quote.lead_id}/quote`);
  }
  revalidatePath('/quotes');
  revalidatePath('/orders');

  return NextResponse.json({ ok: true, decision, reviewedAt: now, handoffCreated });
}
