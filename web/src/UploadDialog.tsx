import { useEffect, useRef, useState } from "react";
import { ApiError, getIndexStatus, getMe, getStoredKey, setStoredKey, uploadDocument, type Me } from "./api";

const ACCEPT = ".pdf,.md,.txt";

interface Item {
  id: string;
  name: string;
  status: "uploading" | "indexing" | "done" | "failed";
  note?: string;
}

/**
 * Add documents. Needs an admin key, which is checked against the API and then kept in this browser only.
 * Each file is uploaded, then polled until the background worker has indexed it.
 */
export function UploadDialog({
  open,
  onClose,
  me,
  onKeyChange,
  onIndexed,
}: {
  open: boolean;
  onClose: () => void;
  me: Me | null;
  onKeyChange: () => void;
  onIndexed: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const update = (id: string, patch: Partial<Item>) =>
    setItems((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)));

  async function saveKey(e: React.FormEvent) {
    e.preventDefault();
    setKeyError(null);
    const previous = getStoredKey();
    setStoredKey(key.trim());
    try {
      const who = await getMe();
      if (!who.canUpload) {
        setStoredKey(previous);
        setKeyError("That key can ask questions but can't add documents. Use an admin key.");
        return;
      }
      setKey("");
      onKeyChange();
    } catch (err) {
      setStoredKey(previous);
      setKeyError(err instanceof ApiError && err.status === 401 ? "That key isn't valid. Check it and try again." : String((err as Error).message));
    }
  }

  async function addFiles(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const id = `${file.name}-${Date.now()}-${Math.random()}`;
      setItems((list) => [{ id, name: file.name, status: "uploading" }, ...list]);
      try {
        const jobId = await uploadDocument(file);
        update(id, { status: "indexing" });
        void poll(id, jobId);
      } catch (err) {
        update(id, { status: "failed", note: (err as Error).message });
      }
    }
  }

  async function poll(id: string, jobId: string) {
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      try {
        const s = await getIndexStatus(jobId);
        if (s.state === "completed" && s.result) {
          update(id, { status: "done", note: `${s.result.chunks.toLocaleString()} passages from ${s.result.pages} page(s)` });
          onIndexed();
          return;
        }
        if (s.state === "failed") {
          update(id, { status: "failed", note: s.error ?? "Indexing failed." });
          return;
        }
        if (s.attemptsMade) update(id, { note: `Retrying (attempt ${s.attemptsMade + 1})` });
      } catch (err) {
        update(id, { status: "failed", note: (err as Error).message });
        return;
      }
    }
  }

  function signOut() {
    setStoredKey(null);
    setItems([]);
    onKeyChange();
  }

  const canUpload = me?.canUpload ?? false;

  return (
    <dialog ref={ref} className="upload" onClose={onClose} aria-labelledby="upload-title">
      <header>
        <h2 id="upload-title">Add documents</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>

      {!canUpload ? (
        <form onSubmit={saveKey} className="key-form">
          <p>Adding documents needs an admin key. It stays in this browser and is sent only to this site.</p>
          <label htmlFor="admin-key">Admin key</label>
          <input
            id="admin-key"
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-invalid={!!keyError}
            aria-describedby={keyError ? "key-error" : undefined}
            required
          />
          {keyError && (
            <p id="key-error" className="field-error">
              {keyError}
            </p>
          )}
          <button type="submit" className="primary">
            Use this key
          </button>
        </form>
      ) : (
        <>
          <label
            className={`drop${dragging ? " over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void addFiles(e.dataTransfer.files);
            }}
          >
            <input type="file" accept={ACCEPT} multiple onChange={(e) => e.target.files && void addFiles(e.target.files)} />
            <strong>Drop files here or choose files</strong>
            <span className="muted">PDF, Markdown or plain text, up to 25 MB each. A file with the same name replaces the old one.</span>
          </label>
          {items.length > 0 && (
            <ul className="upload-list" aria-live="polite">
              {items.map((it) => (
                <li key={it.id} className={it.status}>
                  <span className="up-name">{it.name}</span>
                  <span className="up-status">
                    {it.status === "uploading" && "Uploading…"}
                    {it.status === "indexing" && (it.note ?? "Indexing…")}
                    {it.status === "done" && `Added: ${it.note}`}
                    {it.status === "failed" && `Not added: ${it.note}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="signed-in muted">
            Signed in as admin for “{me?.tenant}”.{" "}
            <button type="button" className="link" onClick={signOut}>
              Forget key
            </button>
          </p>
        </>
      )}
    </dialog>
  );
}
