// Named commands: what a key, a menu item or the menu bar asks the page to do.
// Features register what they can do. Asking for a command that nothing has registered,
// or that says it cannot run just now, does nothing. Which keys ask for which command is
// in keys/keymap.js.

const table = new Map();

export const commands = {
  /**
   * @param name    e.g. 'alternatives', 'ghost', 'save'; a new one may say where it belongs, 'view.fontLarger'
   * @param run     does it, with whatever it was asked with
   * @param enabled whether it can be done just now
   * @param yields  when it cannot be done, its key is left to whatever else would have it
   *                (a command that holds in one place only: Overflow's Ctrl+Return)
   */
  register(name, run, { enabled = () => true, yields = false } = {}) {
    table.set(name, { run, enabled, yields });
  },

  /** Whether anything has registered the command. */
  has(name) {
    return table.has(name);
  },

  /** Whether the command exists and can run now. */
  can(name) {
    const command = table.get(name);
    return Boolean(command) && Boolean(command.enabled());
  },

  /** Whether the command, when it cannot run, leaves its key alone. */
  yields(name) {
    return Boolean(table.get(name)?.yields);
  },

  /** @returns {boolean} whether the command ran */
  run(name, ...args) {
    if (!commands.can(name)) return false;
    table.get(name).run(...args);
    return true;
  },

  /** Every command there is. */
  names() {
    return [...table.keys()];
  },
};
