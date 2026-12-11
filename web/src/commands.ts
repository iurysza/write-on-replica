// Named commands: what a key, a menu item or the menu bar asks the page to do.
// Features register what they can do. Asking for a command that nothing has registered,
// or that says it cannot run just now, does nothing. Which keys ask for which command is
// in keys/keymap.ts.

export interface CommandOptions {
  /** Whether it can be done just now. */
  enabled?: () => boolean;
  /**
   * When it cannot be done, its key is left to whatever else would have it
   * (a command that holds in one place only: Overflow's Ctrl+Return).
   */
  yields?: boolean;
}

/**
 * What a command does when asked. Keys, menus and the palette ask by name alone, so it takes
 * nothing; whatever it returns (a promise, a flag) is not used.
 */
export type CommandRun = () => void;

interface Command {
  run: CommandRun;
  enabled: () => boolean;
  yields: boolean;
}

/** The command table every feature registers into. */
export interface Commands {
  register(name: string, run: CommandRun, options?: CommandOptions): void;
  has(name: string): boolean;
  can(name: string): boolean;
  yields(name: string): boolean;
  run(name: string): boolean;
  names(): string[];
}

const table = new Map<string, Command>();

export const commands: Commands = {
  /**
   * @param name    e.g. 'alternatives', 'ghost', 'save'; a new one may say where it belongs, 'view.fontLarger'
   * @param run     does it, with whatever it was asked with
   */
  register(name: string, run: CommandRun, { enabled = () => true, yields = false }: CommandOptions = {}): void {
    table.set(name, { run, enabled, yields });
  },

  /** Whether anything has registered the command. */
  has(name: string): boolean {
    return table.has(name);
  },

  /** Whether the command exists and can run now. */
  can(name: string): boolean {
    const command = table.get(name);

    return Boolean(command?.enabled());
  },

  /** Whether the command, when it cannot run, leaves its key alone. */
  yields(name: string): boolean {
    return Boolean(table.get(name)?.yields);
  },

  /** Whether the command ran. */
  run(name: string): boolean {
    const command = table.get(name);

    if (!command || !commands.can(name)) return false;
    command.run();

    return true;
  },

  /** Every command there is. */
  names(): string[] {
    return [...table.keys()];
  },
};
