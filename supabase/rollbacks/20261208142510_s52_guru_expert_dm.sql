begin;

-- Turn off the pilot in app configuration first. Do not remove access guards
-- while even one private conversation exists; legacy Chat policies are broader.
do $$
begin
  if exists (select 1 from public.chat_conversations where entity_type='guru_expert') then
    raise exception 'Private Guru conversations still exist; keep privacy guards installed';
  end if;
end;
$$;

drop function public.app_s52_guru_pilot_expert_source(uuid,uuid);
drop function public.app_s52_open_guru_expert_case(uuid,uuid,uuid,uuid,text,text);
drop function public.app_s52_reply_guru_expert_case(uuid,uuid,uuid,uuid,text);
drop function public.app_s52_list_guru_expert_cases(uuid,uuid);

drop policy guru_expert_conversations_participant_select on public.chat_conversations;
drop policy guru_expert_conversations_reserved_insert on public.chat_conversations;
drop policy guru_expert_conversations_reserved_update on public.chat_conversations;
drop policy guru_expert_conversations_reserved_delete on public.chat_conversations;
drop policy guru_expert_messages_participant_select on public.chat_messages;
drop policy guru_expert_messages_api_insert on public.chat_messages;
drop policy guru_expert_messages_api_update on public.chat_messages;
drop policy guru_expert_messages_api_delete on public.chat_messages;
drop policy guru_expert_participants_participant_select on public.chat_participants;
drop policy guru_expert_participants_api_insert on public.chat_participants;
drop policy guru_expert_participants_api_update on public.chat_participants;
drop policy guru_expert_participants_api_delete on public.chat_participants;
drop policy guru_expert_reactions_participant_gate on public.chat_reactions;
drop policy guru_expert_notification_participant_gate on public.chat_notifications;

drop trigger guru_expert_participant_guard on public.chat_participants;
drop trigger guru_expert_message_guard on public.chat_messages;
drop function guru_expert_private.guard_chat_participant();
drop function guru_expert_private.guard_chat_message();
drop function guru_expert_private.chat_reaction_conversation_visible(uuid,uuid);
drop function guru_expert_private.chat_conversation_visible(uuid,uuid);
drop function guru_expert_private.chat_conversation_is_ordinary(uuid);
drop table public.guru_expert_cases;
drop schema guru_expert_private;

commit;
