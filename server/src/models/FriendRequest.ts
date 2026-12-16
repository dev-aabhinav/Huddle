import { Schema, model } from 'mongoose';

/**
 * A pending friend request. It exists only while pending: accepting turns it into a friendship
 * (ids added to both users' `friends` arrays) and deletes it; rejecting or cancelling deletes it.
 */
const friendRequestSchema = new Schema(
  {
    from: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    to: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// No duplicate requests in the same direction; the database enforces it even under races.
friendRequestSchema.index({ from: 1, to: 1 }, { unique: true });
// "My incoming requests, newest first" and "my outgoing requests, newest first".
friendRequestSchema.index({ to: 1, createdAt: -1 });
friendRequestSchema.index({ from: 1, createdAt: -1 });

export const FriendRequest = model('FriendRequest', friendRequestSchema);
