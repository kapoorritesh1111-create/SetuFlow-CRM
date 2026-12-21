import { notFound, redirect } from 'next/navigation';
import { isSetuChatPreview } from '@/features/setu-chat/pilot';

export default function SetuChatEntry() {
  if (!isSetuChatPreview()) notFound();
  redirect('/setu-chat/inbox');
}
