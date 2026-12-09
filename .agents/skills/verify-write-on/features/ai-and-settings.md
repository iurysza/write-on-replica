# AI and Settings

AI alternatives, the client that speaks to the service (OpenAI's way and Anthropic's),
and the Settings window: key, address, format, model, sound, automatic updates.

## Sub-features

- AI alternatives against a scripted provider (`ai-alts`)
- A paragraph's existing versions are listed in the prompt (`ai-paragraph-alts`)
- The real client over HTTP against a stand-in gateway, and Settings (`ai-gateway`, `ai-anthropic`)
- A scripted run cannot reach a real service (`ai-guard`)
- The real service, only when asked: `scripts/ui-test.sh ai-live --ai live` (never by `verify.sh`)

## How to get to it (user POV)

Ctrl+Shift+G on a word or selection, or Tools ▸ AI Alternatives. Write On ▸ Settings…
(Cmd+,) for the key, address, format, model, sound and updates.

## Driving it with the --ui-test harness

```js
// launch line 1 or the command line: --ai mock
await t.call('test.ai', { /* what to answer next; see ai-alts.js */ });
await t.chord('Ctrl+Shift+G');

// Settings: each change is made as a person makes it; the window is never put up.
const s = await t.call('test.settings', { sound: true, picture: 'settings' });
t.equal(s.sound, true, 'sound is on');   // also keyNote, address, format, model, models, updates, testNote
```

For the client itself, put `// gateway: tests/ui/support/fake-gateway.mjs` on the
scenario's second line. Proof: what the stand-in was asked (`gateway.log` in the results
folder), the notes Settings shows, the picture of the Settings window, and the page.
`scripts/verify.sh ai --evidence DIR`.

## Gotchas

- Settings live in memory in a run. A run fails if the saved settings changed while it ran,
  whoever changed them: a real copy of Write On that is open can cause this. Run it again.
- A key given in a run is kept in memory, never in the keychain. Use fake keys only.
- `ui-test.sh` drops `WRITEON_API_KEY` and its neighbours from the environment unless the
  run is `--ai live`.
- `lab-trim` and `ai-alts` are the slow ones (about 45 s and 15 s).
