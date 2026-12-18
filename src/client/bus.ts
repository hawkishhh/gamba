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

/** State the scene and the interface both read. */
export const shared = {
  money: 0,
  bottles: 0,
  name: '',
  /** true while a dialog or the chat box has the player's attention */
  locked: false,
  dialogOpen: false,
};
