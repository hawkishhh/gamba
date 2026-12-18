// Tunable game constants shared by client and server.

export const TILE = 16;

/** Player walk speed in world pixels per second. */
export const PLAYER_SPEED = 92;
/** NPC stroll speed. */
export const NPC_SPEED = 34;

/** Server simulation / broadcast rate. */
export const TICK_MS = 100;
/** How often a moving client reports its position. */
export const MOVE_SEND_MS = 100;

/** One in-game day, in real milliseconds (20 minutes). */
export const DAY_LENGTH_MS = 20 * 60 * 1000;

export const MAX_PLAYERS = 10;
export const MAX_ACCOUNTS = 200;

export const NPC_COUNT = 34;

// --- Bottle collecting (the no-risk bottom rung of income) ---
export const BOTTLE_PRICE = 2;
export const BOTTLE_CARRY_CAP = 12;
export const RUMMAGE_MS = 1300;
export const TRASH_REFILL_MIN_MS = 3 * 60 * 1000;
export const TRASH_REFILL_MAX_MS = 5 * 60 * 1000;

/** How close (world px) you must be to interact with something. */
export const INTERACT_RANGE = 30;

export const CHAT_MAX_LEN = 120;

export const USERNAME_RE = /^[A-Za-z0-9_]{3,12}$/;
export const PIN_RE = /^[0-9]{4}$/;
