import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';

export const CALL_KINDS = ['audio', 'video'] as const;
export type CallKind = (typeof CALL_KINDS)[number];

/**
 * A call's life (ADR 0030):
 *
 *   ringing ──accept──▶ ongoing ──hang up / drop──▶ ended
 *      │
 *      ├──decline──▶ declined
 *      ├──caller cancels, nobody answers in time, or caller drops──▶ missed
 *
 * `busy` is recorded straight away when the callee is already in a call.
 * Only `ringing` and `ongoing` are "active"; the others are final and form the call history.
 */
export const CALL_STATUSES = ['ringing', 'ongoing', 'ended', 'missed', 'declined', 'busy'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];
export const ACTIVE_CALL_STATUSES: CallStatus[] = ['ringing', 'ongoing'];

const callSchema = new Schema(
  {
    caller: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    callee: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** [caller, callee]: one multikey index answers "my calls" whichever side I was on. */
    participants: { type: [Schema.Types.ObjectId], required: true },
    kind: { type: String, enum: CALL_KINDS, required: true },
    status: { type: String, enum: CALL_STATUSES, required: true },
    /**
     * The exact socket (tab or device) on each side. Signaling messages go to that one socket,
     * not to every tab of the user, and the call ends if either socket disconnects. Socket ids are
     * internal; they never leave the server.
     */
    callerSocket: { type: String, required: true },
    calleeSocket: { type: String, default: null },
    answeredAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// Call history: my calls, newest first, cursor-paginated.
callSchema.index({ participants: 1, createdAt: -1, _id: -1 });
// "Is this person already in a call?" and "which call is this socket in?" look only at the
// few active calls, so a partial index keeps them small.
callSchema.index(
  { participants: 1, status: 1 },
  { partialFilterExpression: { status: { $in: ACTIVE_CALL_STATUSES } } },
);
callSchema.index(
  { callerSocket: 1 },
  { partialFilterExpression: { status: { $in: ACTIVE_CALL_STATUSES } } },
);
callSchema.index(
  { calleeSocket: 1 },
  { partialFilterExpression: { status: { $in: ACTIVE_CALL_STATUSES } } },
);

export type CallDoc = HydratedDocument<InferSchemaType<typeof callSchema>>;
export const Call = model('Call', callSchema);
