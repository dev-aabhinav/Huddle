import { useGetFeedInfiniteQuery } from '../api/postsApi';
import { Composer } from '../components/Composer';
import { PostCard } from '../components/PostCard';
import { StoryTray } from '../components/Stories';
import { EmptyState, ErrorText, LoadMore, Spinner } from '../components/ui';
import { Link } from 'react-router';

export function FeedPage() {
  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useGetFeedInfiniteQuery();
  const posts = data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <StoryTray />
      <Composer />
      {isLoading && <Spinner label="Loading feed" />}
      <ErrorText error={error} />
      {!isLoading && !error && posts.length === 0 && (
        <EmptyState>
          Nothing here yet. Write your first post, or{' '}
          <Link to="/friends" className="link">
            find friends
          </Link>
          .
        </EmptyState>
      )}
      {posts.map((post) => (
        <PostCard key={post.id} post={post} />
      ))}
      <LoadMore hasMore={hasNextPage} loading={isFetchingNextPage} onLoad={() => fetchNextPage()} />
    </div>
  );
}
