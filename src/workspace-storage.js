import { checkWorkspace } from "./workspace.js";

const databaseName = "maptory";
const storeName = "workspace";
const snapshotKey = "current";
const snapshotVersion = 1;

export function openWorkspaceStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      request.result.createObjectStore(storeName);
    };
    request.onblocked = () => {
      blocked = true;
      reject(Error("The workspace store is open in another tab."));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function transact(db, mode, action) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = action(transaction.objectStore(storeName));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
    // Start committing without waiting for a request event in the page.
    if (mode === "readwrite") transaction.commit?.();
  });
}

export async function restoreWorkspace(db) {
  const snapshot = await transact(db, "readonly", store => store.get(snapshotKey));
  if (snapshot === undefined) return null;
  if (snapshot?.version !== snapshotVersion)
    throw Error("Unsupported local copy version.");
  const project = checkWorkspace(snapshot.project);
  const { activeSourceId } = snapshot;
  if (project.sources.length
    ? !project.sources.some(source => source.id === activeSourceId)
    : activeSourceId !== null)
    throw Error("The active source in the local copy is invalid.");
  return { project, activeSourceId };
}

export function storeWorkspace(db, project, activeSourceId) {
  // IndexedDB snapshots the value when put is called and runs these transactions
  // in creation order. A failed transaction leaves the previous record intact.
  return transact(db, "readwrite", store => store.put({
    version: snapshotVersion,
    project,
    activeSourceId,
  }, snapshotKey));
}
