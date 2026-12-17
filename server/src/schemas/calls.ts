import { z } from 'zod';
import { CALL_KINDS } from '../models/Call.js';
import { objectIdField } from './users.js';

export const callInviteSchema = z.object({
  calleeId: objectIdField,
  kind: z.enum(CALL_KINDS),
});

export const callIdSchema = z.object({ callId: objectIdField });

/**
 * What the two browsers exchange to set up WebRTC (ADR 0008). The server never interprets it,
 * only checks its shape and size and forwards it. Real SDP is a few kilobytes; the caps stop a
 * client from using the relay to push large payloads to someone else.
 */
export const signalDataSchema = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().min(1).max(20_000) }),
  z.object({
    type: z.literal('candidate'),
    candidate: z.object({
      candidate: z.string().max(2_000),
      sdpMid: z.string().max(64).nullable().optional(),
      sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
      usernameFragment: z.string().max(256).nullable().optional(),
    }),
  }),
]);

export const callSignalSchema = z.object({ callId: objectIdField, data: signalDataSchema });

export const authRefreshSchema = z.object({ token: z.string().min(1).max(4_000) });
