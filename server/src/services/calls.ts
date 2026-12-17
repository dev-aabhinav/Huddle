import { Types } from 'mongoose';
import { decodeCursor, encodeCursor } from '../lib/cursor.js';
import { AppError, badRequest, forbidden, notFoundError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';
import { afterTimeCursor, timeCursorOf } from '../lib/timeCursor.js';
import {
  ACTIVE_CALL_STATUSES,
  Call,
  type CallDoc,
  type CallKind,
  type CallStatus,
} from '../models/Call.js';
import { SUMMARY_FIELDS, toUserSummary, User, type UserSummary } from '../models/User.js';
import type { Hub } from '../realtime/hub.js';
import { timeCursor } from '../schemas/posts.js';
import type { ImageUrls } from './media/urls.js';
import type { NotificationService } from './notifications.js';

/** How long a call rings before it counts as missed. */
export const DEFAULT_RING_MS = 30_000;

/** Why a call stopped, so each side can show the right message. */
export type CallEndReason =
  | 'declined' // the callee pressed Decline
  | 'cancelled' // the caller hung up while it was ringing
  | 'timeout' // nobody answered in time
  | 'hangup' // someone hung up an ongoing call
  | 'disconnected' // a device in the call lost its connection
  | 'answered_elsewhere'; // sent to the callee's OTHER tabs: stop ringing here

/** WebRTC setup data relayed between the two browsers (validated in schemas/calls.ts). */
export type SignalData =
  | { type: 'offer' | 'answer'; sdp: string }
  | {
      type: 'candidate';
      candidate: {
        candidate: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
        usernameFragment?: string | null;
      };
    };

/** A call as one participant sees it. `direction` and `peer` depend on who is asking. */
export interface CallView {
  id: string;
  kind: CallKind;
  status: CallStatus;
  direction: 'outgoing' | 'incoming';
  /** The other person; null if they deleted their account. */
  peer: UserSummary | null;
  createdAt: string;
  answeredAt: string | null;
  endedAt: string | null;
}

type SummarySource = Parameters<typeof toUserSummary>[0];

/**
 * Call signaling state (ADR 0030). The call document in MongoDB is the single source of truth:
 * every transition is ONE atomic findOneAndUpdate whose filter includes the status it expects,
 * so two things happening at once (the callee accepting as the caller cancels, two tabs
 * accepting) can't both win. Whoever's update matches first decides; the other finds nothing
 * and gets an error or does nothing.
 *
 * Hostel analogy: the warden (server) only passes messages between the two windows and keeps
 * the register of who is on a call. The voices (media) go window to window (WebRTC), never
 * through the warden.
 */
export function createCallService(deps: {
  images: ImageUrls;
  hub: Hub;
  logger: Logger;
  notifications: NotificationService;
  ringMs?: number;
}) {
  const { images, hub, logger, notifications } = deps;
  const ringMs = deps.ringMs ?? DEFAULT_RING_MS;
  /** Ring timers on THIS instance. If the instance dies, the stale check below cleans up. */
  const ringTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** The call as `viewerId` sees it (outgoing/incoming, the other person as `peer`). */
  function viewOf(call: CallDoc, viewerId: string, peer: UserSummary | null): CallView {
    return {
      id: call._id.toString(),
      kind: call.kind,
      status: call.status,
      direction: call.caller.equals(viewerId) ? 'outgoing' : 'incoming',
      peer,
      createdAt: call.createdAt.toISOString(),
      answeredAt: call.answeredAt?.toISOString() ?? null,
      endedAt: call.endedAt?.toISOString() ?? null,
    };
  }

  const peerOf = (call: CallDoc, viewerId: string) =>
    call.caller.equals(viewerId) ? call.callee : call.caller;

  async function toView(call: CallDoc, viewerId: string): Promise<CallView> {
    const peer = await User.findById(peerOf(call, viewerId))
      .select(SUMMARY_FIELDS)
      .lean<SummarySource>();
    return viewOf(call, viewerId, peer ? toUserSummary(peer, images) : null);
  }

  /**
   * Move a call from `from` to a final status, if it is still in `from`. Returns false if
   * something else already moved it (then nothing is sent: the winner already told everyone).
   */
  async function finish(
    callId: Types.ObjectId | string,
    from: CallStatus,
    to: CallStatus,
    reason: CallEndReason,
  ): Promise<boolean> {
    const call = await Call.findOneAndUpdate(
      { _id: callId, status: from },
      { $set: { status: to, endedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!call) return false;
    clearTimeout(ringTimers.get(call._id.toString()));
    ringTimers.delete(call._id.toString());
    hub.toUsers([call.caller.toString(), call.callee.toString()], 'call:ended', {
      callId: call._id.toString(),
      status: to,
      reason,
    });
    if (to === 'missed') {
      await notifications.notify({ user: call.callee, type: 'call_missed', actor: call.caller });
    }
    return true;
  }

  /**
   * Is this active call still real? A ringing call needs its calling tab; an ongoing call needs
   * both tabs. If a server crashed mid-call, nobody ran the "disconnect" handler, so the call
   * stays "ongoing" in the database; without this check both people would be "busy" forever.
   */
  async function isLive(call: CallDoc): Promise<boolean> {
    if (call.status === 'ringing') {
      const expired = Date.now() - call.createdAt.getTime() > ringMs + 10_000;
      return !expired && (await hub.socketAlive(call.callerSocket));
    }
    return (
      (await hub.socketAlive(call.callerSocket)) &&
      typeof call.calleeSocket === 'string' &&
      (await hub.socketAlive(call.calleeSocket))
    );
  }

  /** The user's live active call, cleaning up stale ones on the way. */
  async function activeCallOf(userId: string | Types.ObjectId): Promise<CallDoc | null> {
    const calls = await Call.find({ participants: userId, status: { $in: ACTIVE_CALL_STATUSES } });
    for (const call of calls) {
      if (await isLive(call)) return call;
      await finish(
        call._id,
        call.status,
        call.status === 'ringing' ? 'missed' : 'ended',
        'disconnected',
      );
    }
    return null;
  }

  async function areFriends(a: string, b: string) {
    return (await User.exists({ _id: a, friends: b })) !== null;
  }

  /** The call, if `userId` takes part in it; otherwise the same 404 as a missing one. */
  async function loadCall(callId: string, userId: string): Promise<CallDoc> {
    const call = await Call.findOne({ _id: callId, participants: userId });
    if (!call) throw notFoundError('CALL_NOT_FOUND', 'Call not found');
    return call;
  }

  return {
    /**
     * Start a call. Rings every tab of the callee; the calling tab (socketId) is the one that
     * will do the WebRTC setup.
     */
    async invite(
      userId: string,
      socketId: string,
      input: { calleeId: string; kind: CallKind },
    ): Promise<CallView> {
      if (input.calleeId === userId)
        throw badRequest('CANNOT_CALL_SELF', 'You cannot call yourself');
      if (!(await areFriends(userId, input.calleeId))) {
        throw forbidden('NOT_FRIENDS', 'You can only call your friends');
      }
      if (await activeCallOf(userId)) {
        throw new AppError(409, 'ALREADY_IN_CALL', 'You are already in a call');
      }
      const base = {
        caller: userId,
        callee: input.calleeId,
        participants: [userId, input.calleeId],
        kind: input.kind,
        callerSocket: socketId,
      };

      // Busy or unreachable: the attempt is still recorded (history + a missed-call note),
      // and the caller gets an error to show.
      if (await activeCallOf(input.calleeId)) {
        const call = await Call.create({ ...base, status: 'busy', endedAt: new Date() });
        await notifications.notify({ user: call.callee, type: 'call_missed', actor: call.caller });
        throw new AppError(409, 'BUSY', 'They are on another call');
      }
      if (!(await hub.userConnected(input.calleeId))) {
        const call = await Call.create({ ...base, status: 'missed', endedAt: new Date() });
        await notifications.notify({ user: call.callee, type: 'call_missed', actor: call.caller });
        throw new AppError(409, 'UNAVAILABLE', 'They are offline right now');
      }

      const call = await Call.create({ ...base, status: 'ringing' });
      const id = call._id.toString();
      const timer = setTimeout(() => {
        ringTimers.delete(id);
        finish(id, 'ringing', 'missed', 'timeout').catch((err: unknown) =>
          logger.error({ err, callId: id }, 'Ring timeout failed'),
        );
      }, ringMs);
      timer.unref();
      ringTimers.set(id, timer);

      hub.toUsers([input.calleeId], 'call:incoming', await toView(call, input.calleeId));
      return toView(call, userId);
    },

    /** Answer on this tab. The caller's tab is told to start WebRTC; my other tabs stop ringing. */
    async accept(userId: string, socketId: string, callId: string): Promise<void> {
      const call = await Call.findOneAndUpdate(
        { _id: callId, callee: userId, status: 'ringing' },
        { $set: { status: 'ongoing', calleeSocket: socketId, answeredAt: new Date() } },
        { returnDocument: 'after' },
      );
      if (!call) {
        await loadCall(callId, userId); // 404 if not mine
        throw new AppError(409, 'CALL_NOT_RINGING', 'This call is no longer ringing');
      }
      clearTimeout(ringTimers.get(callId));
      ringTimers.delete(callId);
      hub.toSocket(call.callerSocket, 'call:accepted', { callId });
      hub.toUserExcept(userId, socketId, 'call:ended', {
        callId,
        status: 'ongoing',
        reason: 'answered_elsewhere',
      });
    },

    async decline(userId: string, callId: string): Promise<void> {
      const call = await loadCall(callId, userId);
      if (!call.callee.equals(userId)) throw forbidden('NOT_CALLEE', 'Only the callee can decline');
      await finish(call._id, 'ringing', 'declined', 'declined');
    },

    /**
     * Hang up. While ringing: the caller cancels (missed for the callee) or the callee declines.
     * Once ongoing: either side ends it. Already over: nothing to do.
     */
    async hangup(userId: string, callId: string): Promise<void> {
      const call = await loadCall(callId, userId);
      if (call.status === 'ringing') {
        if (call.caller.equals(userId)) await finish(call._id, 'ringing', 'missed', 'cancelled');
        else await finish(call._id, 'ringing', 'declined', 'declined');
      } else if (call.status === 'ongoing') {
        await finish(call._id, 'ongoing', 'ended', 'hangup');
      }
    },

    /**
     * Relay WebRTC setup data to the other device. Only the two sockets of an ongoing call may
     * use it, and only towards each other: the server is a warden passing notes between exactly
     * two windows, never a general-purpose relay.
     */
    async signal(socketId: string, callId: string, data: SignalData): Promise<void> {
      const call = await Call.findOne({
        _id: callId,
        status: 'ongoing',
        $or: [{ callerSocket: socketId }, { calleeSocket: socketId }],
      })
        .select('callerSocket calleeSocket')
        .lean();
      if (!call) throw notFoundError('CALL_NOT_FOUND', 'Call not found');
      const to = call.callerSocket === socketId ? call.calleeSocket : call.callerSocket;
      if (to) hub.toSocket(to, 'call:signal', { callId, data });
    },

    /** A socket disconnected: end any call it was part of. */
    async socketGone(socketId: string): Promise<void> {
      const calls = await Call.find({
        status: { $in: ACTIVE_CALL_STATUSES },
        $or: [{ callerSocket: socketId }, { calleeSocket: socketId }],
      });
      for (const call of calls) {
        if (call.status === 'ringing') await finish(call._id, 'ringing', 'missed', 'cancelled');
        else await finish(call._id, 'ongoing', 'ended', 'disconnected');
      }
    },

    /** Call history, newest first. */
    async list(userId: string, limit: number, cursor?: string) {
      const after = cursor ? decodeCursor(cursor, timeCursor) : null;
      const rows = await Call.find({ participants: userId, ...afterTimeCursor(after, 'desc') })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items.at(-1);
      // One query for every peer's name and avatar (no query per row).
      const peerIds = items.map((c) => peerOf(c, userId));
      const people = await User.find({ _id: { $in: peerIds } })
        .select(SUMMARY_FIELDS)
        .lean<SummarySource[]>();
      const byId = new Map(people.map((p) => [p._id.toString(), toUserSummary(p, images)]));
      return {
        items: items.map((c) => viewOf(c, userId, byId.get(peerOf(c, userId).toString()) ?? null)),
        nextCursor: hasMore && last ? encodeCursor(timeCursorOf(last)) : null,
      };
    },

    /** Stop ring timers (graceful shutdown and tests). */
    close() {
      for (const timer of ringTimers.values()) clearTimeout(timer);
      ringTimers.clear();
    },
  };
}

export type CallService = ReturnType<typeof createCallService>;

/** Account deletion: remove the user's call history (both sides lose the entry, like chats). */
export async function deleteCallsOf(userId: Types.ObjectId | string): Promise<void> {
  await Call.deleteMany({ participants: new Types.ObjectId(userId.toString()) });
}
