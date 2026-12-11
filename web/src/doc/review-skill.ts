export const AGENT_SKILL_REPO_URL = 'https://github.com/iurysza/write-on-replica';
export const AGENT_SKILL_NAME = 'writeon';
export const AGENT_SKILL_INSTALL_CMD = `npx skills add ${AGENT_SKILL_REPO_URL} --skill ${AGENT_SKILL_NAME} -g -y`;

export const AGENT_SKILL_PROMPT = [
  'Install the Write On CLI skill so you can read and review my open Write On drafts:',
  '',
  '1. Install the `writeon` skill globally:',
  `   \`${AGENT_SKILL_INSTALL_CMD}\``,
  '2. Make sure `writeon` is runnable: if it is not on PATH, symlink `/Applications/Write_On.app/Contents/SharedSupport/bin/writeon` to `~/.local/bin/writeon` (or invoke the bundle path directly).',
  '3. Verify the connection by running `writeon windows --json` and confirm you are ready to review my open document.',
].join('\n');
