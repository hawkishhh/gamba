// Tiny event bus so the Phaser scene and the HTML interface can talk without
// importing each other.

type Handler = (payload: any) => void;
const handlers = new Map<string, Set<Handler>>();

export const bus = {
  on(event: string, fn: Handler) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event)!.add(fn);
  },
  emit(event: string, payload?: unknown) {
    handlers.get(event)?.forEach((fn) => fn(payload));
  },
};

import type { Skills } from '../shared/economy';

/** State the scene and the interface both read. */
export const shared = {
  money: 0,
  bottles: 0,
  skills: {} as Skills,
  heat: 0,
  day: 1,
  name: '',
  /** a full game screen that is open (slots, the pickpocket wheel, the skill tree) */
  screen: null as string | null,
  /** what the action button does at the table that's open (null = nothing) */
  tableAction: null as string | null,
  /** a drink you are carrying for the waiter job (times are performance.now() values) */
  job: null as { drink: number; dest: number; q: number; parAt: number; expireAt: number } | null,
  /** while true, the money counter waits (so a spinning slot machine isn't spoiled) */
  holdStats: false,
  /** true while a dialog or the chat box has the player's attention */
  locked: false,
  dialogOpen: false,
};

/** Is something on screen that should stop the world from reacting to input? */
export const uiBusy = () => shared.dialogOpen || shared.screen !== null;
