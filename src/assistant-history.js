// Past Assistant conversations, kept only in this browser's IndexedDB (never with the workspace or an export).
// Each holds its messages and action summaries as plain text and the Claude session id, so it can be read again
// and continued. Old actions are never re-applied.
const DB = "maptory-assistant", STORE = "conversations", LIMIT = 100;

let opening = null;
function open() {
  if (typeof indexedDB === "undefined") return Promise.reject(Error("History cannot be stored in this browser."));
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onerror = () => { opening = null; reject(request.error); };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); opening = null; };
      resolve(db);
    };
  });
  return opening;
}

async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = transaction.onerror = () => reject(transaction.error);
  });
}

export async function listConversations() {
  const all = await run("readonly", store => store.getAll());
  return all.sort((a, b) => b.updated - a.updated);
}

export const getConversation = id => run("readonly", store => store.get(id));

// Saving keeps the newest LIMIT conversations.
export async function saveConversation(conversation) {
  await run("readwrite", store => store.put(structuredClone(conversation)));
  const all = await listConversations();
  for (const old of all.slice(LIMIT)) await deleteConversation(old.id);
}

export const deleteConversation = id => run("readwrite", store => store.delete(id));
export const clearConversations = () => run("readwrite", store => store.clear());

export function newConversation(model) {
  const id = globalThis.crypto?.randomUUID?.() ?? String(Date.now()) + Math.random().toString(16).slice(2);
  return { id, session: null, title: "", created: Date.now(), updated: Date.now(), model: model || "", sources: [], messages: [] };
}
