// launch: --setting welcomed=true
await document.fonts.ready;

const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

const ALREADY = '# Already Saved\nMatches disk exactly.\n';
const DISK_OLD = '# Diverged\nOlder version on disk.\n';
const DRAFT_NEW = '# Diverged\nNewer crashed edits.\n';

await t.writeFile('already.md', base64(ALREADY));
await t.writeFile('diverged.md', base64(DISK_OLD));

await t.call('test.writeDraft', { id: 'legacy-1-untitled', name: 'Old Untitled', text: '# Old Untitled\nFrom before autosave.\n' });
await t.call('test.writeDraft', { id: 'legacy-2-saved', name: 'already', file: 'already.md', text: ALREADY });
await t.call('test.writeDraft', { id: 'legacy-3-diverged', name: 'diverged', file: 'diverged.md', text: DRAFT_NEW });

t.equal((await t.call('test.shell')).drafts.length, 3, 'three v1 drafts planted');
