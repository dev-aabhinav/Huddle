// Shapes of the API's JSON responses (see docs/API.md). Kept in one file so a server change has
// one place to update on the client.

export interface AvatarUrls {
  small: string;
  large: string;
}

/** The logged-in user's own account. */
export interface Account {
  id: string;
  name: string;
  username: string;
  email: string;
  emailVerified: boolean;
  bio: string;
  privacy: 'public' | 'friends';
  avatar: AvatarUrls | null;
  friendCount: number;
  createdAt: string;
}

/** What anyone may see about another user. */
export interface UserSummary {
  id: string;
  name: string;
  username: string;
  avatar: AvatarUrls | null;
}

export type Relationship = 'self' | 'friends' | 'request_sent' | 'request_received' | 'none';

export interface Profile extends UserSummary {
  createdAt: string;
  detailsVisible: boolean;
  bio?: string;
  friendCount?: number;
}

export interface ProfileResponse {
  user: Profile;
  relationship: Relationship;
  requestId: string | null;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface FriendRequest {
  id: string;
  user: UserSummary;
  createdAt: string;
}

export interface Suggestion {
  user: UserSummary;
  mutualCount: number;
}

export interface PostImage {
  thumb: string;
  feed: string;
  full: string;
}

export interface Post {
  id: string;
  author: UserSummary;
  text: string;
  images: PostImage[];
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
  createdAt: string;
}

export interface Comment {
  id: string;
  author: UserSummary;
  text: string;
  createdAt: string;
}

export interface Story {
  id: string;
  image: string | null;
  caption: string;
  createdAt: string;
  expiresAt: string;
  seen: boolean;
  viewCount?: number;
}

export interface StoryGroup {
  user: UserSummary;
  stories: Story[];
  allSeen: boolean;
}

export interface Session {
  accessToken: string;
  user: Account;
}

/** Every API error body: { error: { code, message, details? } }. */
export interface ApiErrorBody {
  error: { code: string; message: string; details?: { path: string; message: string }[] };
}
