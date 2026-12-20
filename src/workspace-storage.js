import { checkWorkspace, workspace, workspaceTitle } from "./workspace.js";

// The open map is one record ("current" in "workspace"), written on every change. Other saved maps wait in two
// stores: "maps" holds a short summary of each for the map menu ({ id, title, sources, updated }), "map-data"
// the map itself ({ project, activeSourceId }). Opening a saved map moves it into "current" and the open map out,
// in one transaction, so a map is never in two places or lost halfway.
const databaseName = "maptory";
const storeName = "workspace";
const mapsStore = "maps";
const dataStore = "map-data";
const snapshotKey = "current";
const snapshotVersion = 1;
export const newMapId = () => crypto.randomUUID();

export function openWorkspaceStorage() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 2);
    let blocked = false;
    // Version 2 adds the saved maps; the open map from version 1 stays where it is and becomes the first map.
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion < 1) db.createObjectStore(storeName);
      if (!db.objectStoreNames.contains(mapsStore)) db.createObjectStore(mapsStore, { keyPath: "id" });
      if (!db.objectStoreNames.contains(dataStore)) db.createObjectStore(dataStore);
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
  // Copies saved before there were several maps have no id; they get one now.
  const mapId = typeof snapshot.mapId === "string" && snapshot.mapId ? snapshot.mapId : newMapId();
  return { project, activeSourceId, mapId };
}

export function storeWorkspace(db, project, activeSourceId, mapId) {
  // IndexedDB snapshots the value when put is called and runs these transactions
  // in creation order. A failed transaction leaves the previous record intact.
  return transact(db, "readwrite", store => store.put(snapshotOf(project, activeSourceId, mapId), snapshotKey));
}

const snapshotOf = (project, activeSourceId, mapId) => ({ version: snapshotVersion, project, activeSourceId, mapId });
const summaryOf = (project, id, updated = Date.now()) => ({ id, title: workspaceTitle(project), sources: project.sources.length, updated });

// The saved maps other than the open one, the most recently edited first.
export async function listMaps(db) {
  const maps = await new Promise((resolve, reject) => {
    const request = db.transaction(mapsStore, "readonly").objectStore(mapsStore).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return maps.sort((a, b) => b.updated - a.updated);
}

// Opens a saved map (or, with id null, a new empty one). `keep` is the open map to save first ({ project,
// activeSourceId, mapId }), or null to let it go (Delete map). Resolves to the map now open.
export function openMap(db, id, keep) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([storeName, mapsStore, dataStore], "readwrite");
    const current = transaction.objectStore(storeName), maps = transaction.objectStore(mapsStore), data = transaction.objectStore(dataStore);
    let opened, missing = false;
    const finish = (project, activeSourceId, mapId) => {
      opened = { project, activeSourceId, mapId };
      current.put(snapshotOf(project, activeSourceId, mapId), snapshotKey);
      if (keep && keep.mapId !== mapId) {
        maps.put(summaryOf(keep.project, keep.mapId));
        data.put({ project: keep.project, activeSourceId: keep.activeSourceId }, keep.mapId);
      }
    };
    if (id === null) finish(workspace([]), null, newMapId());
    else {
      const request = data.get(id);
      request.onsuccess = () => {
        const saved = request.result;
        if (!saved) {
          missing = true;
          return transaction.abort();
        }
        maps.delete(id);
        data.delete(id);
        finish(saved.project, saved.activeSourceId ?? null, id);
      };
    }
    transaction.oncomplete = () => {
      try {
        resolve({ ...opened, project: checkWorkspace(opened.project) });
      } catch (error) {
        reject(error);
      }
    };
    // A storage failure rejects with the browser's DOMException; a map deleted meanwhile with a plain Error.
    transaction.onabort = () => reject(missing ? Error("That map is no longer saved.")
      : transaction.error ?? new DOMException("The map could not be saved.", "AbortError"));
    // A saved map is read first and written in the read's callback, so only a new map may commit at once.
    if (id === null) transaction.commit?.();
  });
}

// Deletes a saved map that is not open.
export function deleteMap(db, id) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([mapsStore, dataStore], "readwrite");
    transaction.objectStore(mapsStore).delete(id);
    transaction.objectStore(dataStore).delete(id);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.commit?.();
  });
}
