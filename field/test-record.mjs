const storageKey = 'webxr-field-test-events-v1';
const maxEntries = 300;

export function createFieldTestRecord(storage, pageId, clock = () => new Date()) {
    let events = [];
    try {
        const saved = JSON.parse(storage?.getItem(storageKey) ?? '[]');
        if (Array.isArray(saved)) events = saved.slice(-maxEntries);
    } catch {
        // A blocked or corrupt local cache still allows an in-memory export.
    }

    return {
        add(event, details = {}) {
            events.push({ at: clock().toISOString(), pageId, event, details });
            if (events.length > maxEntries) events.shift();
            try { storage?.setItem(storageKey, JSON.stringify(events)); } catch { /* in-memory fallback */ }
        },
        export() {
            return JSON.stringify({ schemaVersion: 1, exportedAt: clock().toISOString(), events }, null, 2);
        },
    };
}
