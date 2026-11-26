import assert from 'node:assert/strict';
import test from 'node:test';
import { createFieldTestRecord } from '../field/test-record.mjs';

const clock = () => new Date('2026-11-26T08:00:00Z');

test('preserves recent field events across page reloads', () => {
    const cache = new Map();
    const storage = { getItem: key => cache.get(key), setItem: (key, value) => cache.set(key, value) };
    const first = createFieldTestRecord(storage, 'first-page', clock);
    for (let index = 0; index < 305; index++) first.add('sample', { index });
    const next = createFieldTestRecord(storage, 'second-page', clock);
    next.add('onsite_note', { note: 'tracking lost while turning' });
    const record = JSON.parse(next.export());
    assert.equal(record.schemaVersion, 1);
    assert.equal(record.events.length, 300);
    assert.equal(record.events[0].details.index, 6);
    assert.deepEqual(record.events.at(-1), { at: '2026-11-26T08:00:00.000Z', pageId: 'second-page',
        event: 'onsite_note', details: { note: 'tracking lost while turning' } });
});

test('still exports when storage reads and writes fail', () => {
    const blocked = () => { throw new Error('storage unavailable'); };
    const recorder = createFieldTestRecord({ getItem: blocked, setItem: blocked }, 'private-page', clock);
    recorder.add('ar_failed', { name: 'NotSupportedError' });
    assert.equal(JSON.parse(recorder.export()).events[0].event, 'ar_failed');
});
