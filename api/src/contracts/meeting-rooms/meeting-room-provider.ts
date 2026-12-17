/**
 * Where Sua's lesson rooms come from (MEETING_ROOM_PROVIDER=google).
 *
 * An interface for the same reason as `PushSender` and `PayoutProvider`: the
 * one real implementation talks to Google, and every test swaps in a fake that
 * records what it was asked to do.
 */
export interface MeetingRoom {
  /** Google's id for the room, `spaces/<id>`. Needed to lock or reopen it. */
  space: string;
  /** The link people open, `https://meet.google.com/abc-mnop-xyz`. */
  uri: string;
}

export interface MeetingRoomProvider {
  /** Create a new room that anyone with the link can join. */
  create(): Promise<MeetingRoom>;
  /**
   * `true`: anyone with the link can join (OPEN). `false`: only invited people
   * can join without asking, and nobody is invited and nobody from Sua is there
   * to let anyone in — so the room is closed (RESTRICTED).
   */
  setOpen(space: string, open: boolean): Promise<void>;
  /** End the call in progress, if there is one, removing everyone from it. */
  endCall(space: string): Promise<void>;
}

export const MEETING_ROOM_PROVIDER = Symbol('MEETING_ROOM_PROVIDER');

/** A room id as Google returns it. Checked before it is put into a URL path. */
export const SPACE_NAME = /^spaces\/[A-Za-z0-9_-]{1,128}$/;
