// Named commands: what a key, a menu item or the menu bar asks the page to do.
// Features register what they can do. Asking for a command that nothing has registered,
// or that says it cannot run just now, does nothing. Which keys ask for which command is
// in keys/keymap.ts.

export interface CommandOptions {
  enabled?: () => boolean;
  /**
   * When it cannot be done, its key is left to whatever else would have it
   * (a command that holds in one place only: Overflow's Ctrl+Return).
   */
  yields?: boolean;
}

export type CommandRun = () => void;

interface Command {
  run: CommandRun;
  enabled: () => boolean;
  yields: boolean;
}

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
  register(name: string, run: CommandRun, { enabled = () => true, yields = false }: CommandOptions = {}): void {
    table.set(name, { run, enabled, yields });
  },

  has(name: string): boolean {
    return table.has(name);
  },

  can(name: string): boolean {
    const command = table.get(name);

    return Boolean(command?.enabled());
  },

  yields(name: string): boolean {
    return Boolean(table.get(name)?.yields);
  },

  run(name: string): boolean {
    const command = table.get(name);

    if (!command || !commands.can(name)) return false;
    command.run();

    return true;
  },

  names(): string[] {
    return [...table.keys()];
  },
};
