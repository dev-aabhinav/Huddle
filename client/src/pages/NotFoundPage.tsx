import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-bold">Page not found</h1>
      <Link to="/" className="link mt-4 inline-block">
        Go to your feed
      </Link>
    </div>
  );
}
