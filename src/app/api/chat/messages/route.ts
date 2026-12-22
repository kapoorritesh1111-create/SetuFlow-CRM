import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import {
  createEntityConversation,
  ensureConversationAccess,
  ensureParticipant,
  extractIssueRefs,
  getAuthenticatedChatUser,
  getConversationByChannel,
  getDisplayName,
  getUserOrganizationId,
  GURU_EXPERT_ENTITY_TYPE,
} from "@/lib/chat/api-helpers";
import { offersStarkSupportGroup, resolveStarkSupportRecipients } from "@/lib/chat/stark-support-mention";
import { sendWebPushToUsers } from "@/lib/notifications/web-push";
import { sendSetuChatMessagePush } from "@/lib/notifications/setu-chat-push.server";

export const dynamic = "force-dynamic";

type AttachmentInput = {
  name?: unknown;
  url?: unknown;
  size?: unknown;
  type?: unknown;
  storage_path?: unknown;
};

function sanitizeAttachments(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 10).map((item: AttachmentInput) => ({
    name: typeof item?.name === "string" ? item.name.slice(0, 180) : "Attachment",
    url: typeof item?.url === "string" ? item.url : "",
    size: typeof item?.size === "number" ? item.size : 0,
    type: typeof item?.type === "string" ? item.type.slice(0, 120) : "application/octet-stream",
    storage_path: typeof item?.storage_path === "string" ? item.storage_path : "",
  })).filter((item) => item.url && item.storage_path);
}

function uuid(value: string | null) {
  return value && /^[0-9a-fA-F-]{36}$/.test(value) ? value : null;
}

export async function GET(request: NextRequest) {
  try {
    const user = await getAuthenticatedChatUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const admin = createServiceRoleClient();
    if (!admin) return NextResponse.json({ messages: [], conversation_id: null });

    const { searchParams } = new URL(request.url);
    const conversationIdParam = searchParams.get("conversation_id");
    const parentMessageId = uuid(searchParams.get("parent_message_id"));
    const channelKey = searchParams.get("channel");
    const entityType = searchParams.get("entity_type");
    const entityId = searchParams.get("entity_id");
    const requestedOrgId = searchParams.get("organization_id");

    let organizationId: string | null = null;
    let conversationId: string | null = conversationIdParam;

    if (conversationId) {
      organizationId = await ensureConversationAccess(admin, user.id, conversationId);
      if (!organizationId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    } else {
      organizationId = await getUserOrganizationId(admin, user.id, requestedOrgId);
      if (!organizationId) return NextResponse.json({ error: "No active organization" }, { status: 403 });

      if (entityType && entityId) {
        const title = searchParams.get("auto_create_title") ?? `${entityType} discussion`;
        const enroll = searchParams.getAll("auto_enroll_users");
        const conv = await createEntityConversation(admin, {
          organizationId,
          entityType,
          entityId,
          title,
          createdBy: user.id,
          autoEnrollUsers: enroll,
        });
        conversationId = conv.id;
      } else {
        const conv = await getConversationByChannel(admin, organizationId, channelKey ?? "general");
        conversationId = conv?.id ?? null;
      }
    }

    if (!conversationId || !organizationId) {
      return NextResponse.json({ messages: [], conversation_id: null });
    }

    await ensureParticipant(admin, conversationId, organizationId, user.id);

    let messageQuery = admin
      .from("chat_messages")
      .select("*")
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (parentMessageId) {
      messageQuery = messageQuery.eq("parent_message_id", parentMessageId);
    }

    const { data } = await messageQuery;
    const messages = (data ?? []).reverse();
    const parentIds = messages.filter((item: any) => !item.parent_message_id).map((item: any) => item.id).filter(Boolean);

    let replyCounts: Record<string, number> = {};
    if (!parentMessageId && parentIds.length > 0) {
      const { data: replies } = await admin
        .from("chat_messages")
        .select("parent_message_id")
        .eq("organization_id", organizationId)
        .eq("conversation_id", conversationId)
        .in("parent_message_id", parentIds);
      replyCounts = (replies ?? []).reduce((acc: Record<string, number>, row: any) => {
        if (row.parent_message_id) acc[row.parent_message_id] = (acc[row.parent_message_id] ?? 0) + 1;
        return acc;
      }, {});
    }

    const { data: conversation } = await admin
      .from("chat_conversations")
      .select("id, conversation_type, entity_type, channel_key, archived_at")
      .eq("id", conversationId)
      .eq("organization_id", organizationId)
      .maybeSingle();

    const { data: participants } = await admin
      .from("chat_participants")
      .select("user_id, last_read_at")
      .eq("conversation_id", conversationId)
      .eq("organization_id", organizationId);

    await admin
      .from("chat_participants")
      .update({ last_read_at: new Date().toISOString() })
      .eq("conversation_id", conversationId)
      .eq("user_id", user.id);

    return NextResponse.json({
      messages: messages.map((item: any) => ({ ...item, reply_count: replyCounts[item.id] ?? 0 })),
      conversation_id: conversationId,
      organization_id: organizationId,
      conversation_type: conversation?.entity_type === GURU_EXPERT_ENTITY_TYPE ? "dm" : conversation?.conversation_type ?? null,
      guru_expert: conversation?.entity_type === GURU_EXPERT_ENTITY_TYPE,
      support_group_available: offersStarkSupportGroup(organizationId, conversation),
      participants: participants ?? [],
      parent_message_id: parentMessageId,
    });
  } catch (err) {
    console.error("Chat messages GET error:", err);
    return NextResponse.json({ messages: [], conversation_id: null }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedChatUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const admin = createServiceRoleClient();
    if (!admin) return NextResponse.json({ error: "Service unavailable" }, { status: 500 });

    const body = await request.json();
    const { content, channel, conversation_id, mentions, mention_support, sender_name, organization_id, parent_message_id } = body;
    const attachments = sanitizeAttachments(body.attachments);
    const trimmedContent = typeof content === "string" ? content.trim() : "";

    if (!trimmedContent && attachments.length === 0) {
      return NextResponse.json({ error: "Message required" }, { status: 400 });
    }

    let orgId: string | null = null;
    let convId = conversation_id as string | undefined;

    if (convId) {
      orgId = await ensureConversationAccess(admin, user.id, convId);
    } else {
      orgId = await getUserOrganizationId(admin, user.id, organization_id);
      if (orgId && channel) {
        const conv = await getConversationByChannel(admin, orgId, channel);
        convId = conv?.id;
      }
    }

    if (!orgId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (!convId) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });

    await ensureParticipant(admin, convId, orgId, user.id);

    const { data: conversation } = await admin
      .from("chat_conversations")
      .select("id, title, conversation_type, channel_key, entity_type, archived_at")
      .eq("id", convId)
      .eq("organization_id", orgId)
      .maybeSingle();

    if (!conversation) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    const guruExpert = conversation.entity_type === GURU_EXPERT_ENTITY_TYPE;
    if (guruExpert && (attachments.length || !trimmedContent || trimmedContent.length > 5000)) {
      return NextResponse.json({ error: "Private Guru replies require text under 5,001 characters. Use Teach Guru for voice notes." }, { status: 400 });
    }

    const parentId = uuid(parent_message_id ?? null);
    let parentAuthor: string | null = null;
    if (parentId) {
      const { data: parent } = await admin
        .from("chat_messages")
        .select("id,sender_id")
        .eq("id", parentId)
        .eq("organization_id", orgId)
        .eq("conversation_id", convId)
        .maybeSingle();
      if (!parent) return NextResponse.json({ error: "Parent message not found" }, { status: 404 });
      parentAuthor = parent.sender_id ?? null;
    }

    const requestedMentions = !guruExpert && Array.isArray(mentions)
      ? new Set(mentions.flatMap((value: unknown) => typeof value === "string" && uuid(value) ? [value.toLowerCase()] : []))
      : new Set<string>();
    const isDm = guruExpert || conversation.conversation_type === "dm";
    const supportGroup = mention_support === true;
    if (supportGroup && (!offersStarkSupportGroup(orgId, conversation) || !/(^|\s)@support(?=\s|[,.!?;:]|$)/i.test(trimmedContent))) {
      return NextResponse.json({ error: "Select the @Support group in a Stark Packmate team channel." }, { status: 422 });
    }
    if (supportGroup && !(await getUserOrganizationId(admin, user.id, orgId))) {
      return NextResponse.json({ error: "Active workspace membership is required." }, { status: 403 });
    }
    const { data: participantRows, error: participantsError } = isDm || parentAuthor || requestedMentions.size || supportGroup
      ? await admin.from("chat_participants").select("user_id, muted")
          .eq("conversation_id", convId).eq("organization_id", orgId).neq("user_id", user.id)
      : { data: [], error: null };
    if (participantsError) console.error("Chat notification recipients unavailable:", participantsError.code);
    const participants = participantsError ? [] : participantRows ?? [];
    if (supportGroup) {
      const supportRecipients = await resolveStarkSupportRecipients(admin, orgId, user.id, participants);
      if (!supportRecipients) {
        return NextResponse.json({ error: "Both approved Support accounts must have access to this channel. Remove the group mention to send without it." }, { status: 409 });
      }
      for (const id of supportRecipients) requestedMentions.add(id);
    }
    const validMentions = participants.map((row) => row.user_id)
      .filter((id: string) => !!id && id !== user.id && requestedMentions.has(id.toLowerCase()));

    const displayName = guruExpert ? getDisplayName(user, "Team member") : sender_name ?? getDisplayName(user, "Unknown");
    const { data, error } = await admin
      .from("chat_messages")
      .insert({
        conversation_id: convId,
        organization_id: orgId,
        sender_id: user.id,
        sender_name: displayName,
        content: trimmedContent,
        message_type: "user",
        mentions: validMentions,
        entity_refs: guruExpert ? [] : extractIssueRefs(trimmedContent),
        attachments,
        parent_message_id: parentId,
      })
      .select("*")
      .single();

    if (error) {
      console.error("Chat message insert error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const now = new Date().toISOString();
    await admin
      .from("chat_conversations")
      .update({ updated_at: now })
      .eq("id", convId);

    await admin
      .from("chat_participants")
      .update({ last_read_at: now })
      .eq("conversation_id", convId)
      .eq("organization_id", orgId)
      .eq("user_id", user.id);

    const notificationUserIds = new Set<string>(validMentions);
    for (const row of participants) {
      if (row.user_id && row.user_id !== user.id && !row.muted && (isDm || row.user_id === parentAuthor)) {
        notificationUserIds.add(row.user_id);
      }
    }

    if (notificationUserIds.size > 0) {
      const recipientIds = Array.from(notificationUserIds);
      const notificationBody = guruExpert ? "Open Setu Chat to read the reply." : supportGroup ? "Open Setu Chat to view the Support mention." : trimmedContent ? trimmedContent.slice(0, 140) : "Attachment";
      const notificationLink = guruExpert
        ? `/setu-guru?chat=open&conversation_id=${encodeURIComponent(convId)}`
        : `/dashboard?mode=all&chat=open&conversation_id=${encodeURIComponent(convId)}`;
      const notifs = recipientIds.map((userId) => {
        return {
          organization_id: orgId,
          user_id: userId,
          conversation_id: convId,
          message_id: data.id,
          type: isDm || parentId ? "reply" : "mention",
          title: guruExpert ? "Private Guru reply" : isDm ? `${displayName} sent you a direct message` : parentId ? `${displayName} replied in Chat` : `${displayName} mentioned you in ${conversation?.channel_key ? `#${conversation.channel_key}` : "chat"}`,
          content: notificationBody,
          link: notificationLink,
        };
      });
      try {
        const { error: notificationError } = await admin.from("chat_notifications").insert(notifs);
        if (notificationError) console.error("Chat notification record failed:", notificationError.code);
        if (!guruExpert) {
          const [pushResult] = await Promise.all([sendWebPushToUsers(admin, recipientIds, {
            id: data.id,
            type: "chat_message",
            title: notifs[0].title,
            body: notificationBody,
            action_url: notificationLink,
            priority: "normal",
            icon: "/icons/icon-192.png",
            badge: "/icons/icon-192.png",
          }, orgId), sendSetuChatMessagePush(admin, { organizationId: orgId, actorId: user.id, recipientIds, conversationId: convId, messageId: data.id }).catch(() => {})]);
          if (pushResult.sent === 0) {
            console.warn("Chat push had no device delivery", { organizationId: orgId, recipientCount: recipientIds.length, skipped: pushResult.skipped ?? null, pruned: pushResult.pruned });
          }
        }
      } catch (notifyErr) {
        // Chat delivery is best-effort and must never roll back the saved message.
        console.error("Chat notification delivery error:", notifyErr);
      }
    }

    return NextResponse.json({ message: { ...data, reply_count: 0 } }, { status: 201 });
  } catch (err) {
    console.error("Chat messages POST error:", err);
    return NextResponse.json({ error: "Failed to send" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const chatUser = await getAuthenticatedChatUser();
    if (!chatUser) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const admin = createServiceRoleClient();
    if (!admin) return NextResponse.json({ error: "Service unavailable" }, { status: 503 });

    const body = await request.json();
    const msgId = uuid(body.id ?? null);
    const content = typeof body.content === "string" ? body.content.trim() : "";

    if (!msgId) return NextResponse.json({ error: "Message ID required" }, { status: 400 });
    if (!content) return NextResponse.json({ error: "Message content required" }, { status: 400 });

    const { data: msg } = await admin
      .from("chat_messages")
      .select("id, sender_id, content, original_content, conversation_id")
      .eq("id", msgId)
      .maybeSingle();

    if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    if (msg.sender_id !== chatUser.id) return NextResponse.json({ error: "Can only edit your own messages" }, { status: 403 });

    const organizationId = await ensureConversationAccess(admin, chatUser.id, msg.conversation_id);
    if (!organizationId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { data, error } = await admin
      .from("chat_messages")
      .update({
        content,
        original_content: msg.original_content ?? msg.content,
        edited_at: new Date().toISOString(),
      })
      .eq("id", msgId)
      .eq("organization_id", organizationId).eq("conversation_id", msg.conversation_id)
      .select("*")
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ message: data });
  } catch (err) {
    console.error("Chat messages PATCH error:", err);
    return NextResponse.json({ error: "Failed to edit message" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const chatUser = await getAuthenticatedChatUser();
    if (!chatUser) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const msgId = uuid(request.nextUrl.searchParams.get("id"));
    if (!msgId) return NextResponse.json({ error: "Message ID required" }, { status: 400 });

    const admin = createServiceRoleClient();
    if (!admin) return NextResponse.json({ error: "Service unavailable" }, { status: 503 });

    const { data: msg } = await admin
      .from("chat_messages")
      .select("id, sender_id, conversation_id")
      .eq("id", msgId)
      .maybeSingle();

    if (!msg) return NextResponse.json({ error: "Message not found" }, { status: 404 });
    if (msg.sender_id !== chatUser.id) return NextResponse.json({ error: "Can only delete your own messages" }, { status: 403 });

    const organizationId = await ensureConversationAccess(admin, chatUser.id, msg.conversation_id);
    if (!organizationId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    const { error: deleteError } = await admin.from("chat_messages").delete()
      .eq("id", msgId).eq("organization_id", organizationId).eq("conversation_id", msg.conversation_id);
    if (deleteError?.code === "23503") return NextResponse.json({ error: "This message is still referenced and cannot be deleted." }, { status: 409 });
    if (deleteError) return NextResponse.json({ error: "Failed to delete message" }, { status: 500 });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("Chat messages DELETE error:", err);
    return NextResponse.json({ error: "Failed to delete message" }, { status: 500 });
  }
}
