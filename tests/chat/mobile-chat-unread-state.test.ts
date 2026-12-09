import assert from 'node:assert/strict';
import test from 'node:test';
import { clearChatUnread, getChatUnread, publishChatUnread, subscribeChatUnread } from '../../src/components/notifications/chat-unread-state';

test('unread subscribers are scoped to their organization and recipient and reset on clear', () => {
  const updates: number[] = [];
  const unsubscribe = subscribeChatUnread('workspace-a', 'user-a', () => updates.push(getChatUnread('workspace-a', 'user-a')));
  publishChatUnread('workspace-b', 'user-a', 5);
  publishChatUnread('workspace-a', 'user-b', 6);
  assert.equal(getChatUnread('workspace-a', 'user-a'), 0);
  assert.deepEqual(updates, []);

  publishChatUnread('workspace-a', 'user-a', 2);
  publishChatUnread('workspace-a', 'user-a', 2);
  publishChatUnread('workspace-a', 'user-a', Number.NaN);
  publishChatUnread('workspace-a', 'user-a', 101);
  clearChatUnread('workspace-a', 'user-a');
  assert.deepEqual(updates, [2, 0, 101, 0]);
  assert.equal(getChatUnread('workspace-a', 'user-b'), 6);
  unsubscribe();
  publishChatUnread('workspace-a', 'user-a', 1);
  assert.deepEqual(updates, [2, 0, 101, 0]);
  clearChatUnread('workspace-a', 'user-a');
  clearChatUnread('workspace-b', 'user-a');
  clearChatUnread('workspace-a', 'user-b');
});
