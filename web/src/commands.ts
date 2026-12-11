// Named commands: what a key, a menu item or the menu bar asks the page to do.
// Features register what they can do. Asking for a command that nothing has registered,
// or that says it cannot run just now, does nothing. Which keys ask for which command is
// in keys/keymap.ts.

export interface CommandOptions {
  /** Whether it can be done just now. */
  enabled?: () => unknown;
  /**
   * When it cannot be done, its key is left to whatever else would have it
   * (a command that holds in one place only: Overflow's Ctrl+Return).
   */
  yields?: boolean;
}

interface Command {
  run: (...args: unknown[]) => unknown;
  enabled: () => unknown;
  yields: boolean;
}

/** The command table every feature registers into. */
export interface Commands {
  register<Args extends unknown[]>(name: string, run: (...args: Args) => unknown, options?: CommandOptions): void;
  has(name: string): boolean;
  can(name: string): boolean;
  yields(name: string): boolean;
  run(name: string, ...args: unknown[]): boolean;
  names(): string[];
}

const table = new Map<string, Command>();

export const commands: Commands = {
  /**
   * @param name    e.g. 'alternatives', 'ghost', 'save'; a new one may say where it belongs, 'view.fontLarger'
   * @param run     does it, with whatever it was asked with
   */
  register<Args extends unknown[]>(name: string, run: (...args: Args) => unknown, { enabled = () => true, yields = false }: CommandOptions = {}): void {
    // A command is asked with whatever its caller passes (keys pass nothing, the menu bar its
    // own arguments): the table stores it under the widest signature, as the JS did.
    table.set(name, { run: run as (...args: unknown[]) => unknown, enabled, yields });
  },

  /** Whether anything has registered the command. */
  has(name: string): boolean {
    return table.has(name);
  },

  /** Whether the command exists and can run now. */
  can(name: string): boolean {
    const command = table.get(name);

    return Boolean(command) && Boolean(command?.enabled());
  },

  /** Whether the command, when it cannot run, leaves its key alone. */
  yields(name: string): boolean {
    return Boolean(table.get(name)?.yields);
  },

  /** Whether the command ran. */
  run(name: string, ...args: unknown[]): boolean {
    const command = table.get(name);

    if (!command || !commands.can(name)) return false;
    command.run(...args);

    return true;
  },

  /** Every command there is. */
  names(): string[] {
    return [...table.keys()];
  },
};
