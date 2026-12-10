// launch: --setting welcomed=true
// Old-format (v1) drafts setup: writes three v1 drafts (no `closed` field, no session.json):
// 1. An old untitled draft -> must open at launch
// 2. An old file-backed draft whose file on disk already matches -> must be discarded, NOT offered back
// 3. An old file-backed draft whose file on disk differs -> must recover without overwriting disk
await document.fonts.ready;

const base64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

const ALREADY = '# Already Saved\nMatches disk exactly.\n';
const DISK_OLD = '# Diverged\nOlder version on disk.\n';
const DRAFT_NEW = '# Diverged\nNewer crashed edits.\n';

await t.writeFile('already.md', base64(ALREADY));
await t.writeFile('diverged.md', base64(DISK_OLD));

// Write v1 JSON drafts (no `closed` property, no session.json written).
await t.call('test.writeDraft', { id: 'legacy-1-untitled', name: 'Old Untitled', text: '# Old Untitled\nFrom before autosave.\n' });
await t.call('test.writeDraft', { id: 'legacy-2-saved', name: 'already', file: 'already.md', text: ALREADY });
await t.call('test.writeDraft', { id: 'legacy-3-diverged', name: 'diverged', file: 'diverged.md', text: DRAFT_NEW });

t.equal((await t.call('test.shell')).drafts.length, 3, 'three v1 drafts planted');
