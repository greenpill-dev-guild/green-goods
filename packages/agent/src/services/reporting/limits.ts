/**
 * What one person may ask of the Agent through chat (Afo, 2026-12-25, PRD-1089). Chats
 * linked to the same participant count together as one person. Past a message limit a message is
 * still stored, but shed: it is never read, and the chat is told once per window. STOP, DELETE, CANCEL, START and HELP always pass (`passesIntakeLimits`).
 */

/** The sliding window messages are counted over, and how often a chat is told it is over. */
export const INTAKE_WINDOW_MS = 10 * 60 * 1000;
/** Messages taken from one person per window; shed ones do not count against the next window. */
export const MAX_MESSAGES_PER_WINDOW = 30;
/**
 * Messages of one person the Agent has still to read. One already read and held until its sender
 * answers the consent notice does not count, or holding ten would block the answer itself.
 */
export const MAX_MESSAGES_WAITING = 10;
/** The part of the shared daily model cap one person may use. */
export const PERSON_SHARE_OF_DAILY_MODEL_CAP = 0.25;
