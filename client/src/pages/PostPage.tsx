import { useParams } from 'react-router';
import { useGetPostQuery } from '../api/postsApi';
import { Comments } from '../components/Comments';
import { PostCard } from '../components/PostCard';
import { EmptyState, ErrorText, Spinner } from '../components/ui';
import { errorCode } from '../lib/errors';

export function PostPage() {
  const { id = '' } = useParams();
  const { data, isLoading, error } = useGetPostQuery(id);
  if (isLoading) return <Spinner label="Loading post" />;
  // 404 covers both "deleted" and "not allowed to see": the server doesn't say which, on purpose.
  if (errorCode(error) === 'POST_NOT_FOUND' || errorCode(error) === 'VALIDATION_FAILED') {
    return <EmptyState>This post isn’t available.</EmptyState>;
  }
  if (error || !data) return <ErrorText error={error} />;
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PostCard post={data.post} showCommentLink={false} />
      <Comments post={data.post} />
    </div>
  );
}
