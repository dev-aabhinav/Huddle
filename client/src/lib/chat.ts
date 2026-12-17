import type { Chat, UserSummary } from '../api/types';

/** The other person in a direct chat (null for groups, or if they deleted their account). */
export function chatPeer(chat: Chat, myId: string): UserSummary | null {
  if (chat.type !== 'direct') return null;
  return chat.members.find((m) => m.user.id !== myId)?.user ?? null;
}

/** What to call a chat: the group's name, or the other person's name. */
export function chatTitle(chat: Chat, myId: string): string {
  if (chat.type === 'group') return chat.name ?? 'Group';
  return chatPeer(chat, myId)?.name ?? 'Deleted user';
}
