import { useParams } from 'react-router';
import { ChatList } from '../components/chat/ChatList';
import { Conversation } from '../components/chat/Conversation';
import { EmptyState } from '../components/ui';

/**
 * /chats and /chats/:id. Wide screens show the list and the open chat side by side; phones show
 * one at a time (the list at /chats, the conversation at /chats/:id with a back arrow).
 */
export function ChatsPage() {
  const { id } = useParams();
  return (
    <div className="grid h-[calc(100dvh-9rem)] gap-4 md:grid-cols-[20rem_1fr]">
      <div className={`min-h-0 ${id ? 'hidden md:block' : ''}`}>
        <ChatList />
      </div>
      <div className={`min-h-0 ${id ? '' : 'hidden md:block'}`}>
        {/* key: a different chat is a fresh component (scroll position, composer text). */}
        {id ? <Conversation key={id} chatId={id} /> : <EmptyState>Choose a chat.</EmptyState>}
      </div>
    </div>
  );
}
