import { notFound, redirect } from 'next/navigation';
import { isSetuChatCoreEnabled } from '@/features/setu-chat/pilot';

export default function SetuChatEntry() {
  if (!isSetuChatCoreEnabled()) notFound();
  redirect('/setu-chat/inbox');
}
