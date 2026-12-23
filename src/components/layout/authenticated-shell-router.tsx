'use client';

import { usePathname } from 'next/navigation';
import type { ComponentProps } from 'react';
import { AppShell } from './app-shell';
import { AppEntityDiscussionBridge } from '@/components/chat/app-entity-discussion-bridge';
import { MailProductShell } from './mail-product-shell';
import styles from '@/components/chat/crm-chat-fab.module.css';

type Props = ComponentProps<typeof AppShell> & { mailOnly?: boolean; chatPilot?: boolean; chatApprovalPilot?: boolean; driveEnabled?: boolean };

export function AuthenticatedShellRouter({ mailOnly = false, chatPilot = false, chatApprovalPilot = false, driveEnabled = false, ...props }: Props) {
  const pathname = usePathname();
  const communicationsRoute = pathname === '/mail' || pathname.startsWith('/mail/') || pathname === '/calendar' || pathname.startsWith('/calendar/') || pathname === '/contacts' || pathname.startsWith('/contacts/');
  const organizationId = props.organizationId ?? props.organization?.id ?? undefined;
  const crmChatPilot = chatPilot && !communicationsRoute && !mailOnly;
  const chat = <AppEntityDiscussionBridge key={`${organizationId ?? ''}:${props.userId ?? props.profile?.id ?? ''}`} expectedOrganizationId={organizationId} chatPilot={crmChatPilot} chatApprovalPilot={crmChatPilot && chatApprovalPilot} />;
  if (communicationsRoute) {
    const profileName = props.profile?.full_name ?? props.profile?.username ?? 'Setu Communications user';
    const profileEmail = props.profile?.email ?? '';
    return (
      <>
      <MailProductShell mailOnly={mailOnly} driveEnabled={driveEnabled}
        profileName={profileName}
        profileEmail={profileEmail}
        avatarUrl={props.profile?.avatar_url}
        organizationName={props.organization?.name ?? 'Setu Flow'}
        organizationId={props.organizationId ?? props.organization?.id ?? undefined}
        userId={props.userId ?? props.profile?.id ?? undefined}
      >
        {props.children}
      </MailProductShell>
      {!mailOnly && chat}
      </>
    );
  }
  if (!chatPilot) return <><AppShell {...props} />{chat}</>;
  // Keep the quote page mounted while Chat takes its own column.
  return <div className={styles.crmDockLayout} data-crm-chat-layout>
    <div className={styles.crmDockWorkspace}><AppShell {...props} /></div>
    {chat}
  </div>;
}
