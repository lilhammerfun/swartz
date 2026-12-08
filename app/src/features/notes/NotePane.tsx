"use client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { NativeSelectOption } from "@/components/ui/native-select";
import { Alert } from "@/components/ui/alert";
import { NoteSkeleton } from "@/components/LoadingViews";
/** Editor views subscribe to persistent drafts; switching or closing tabs does not own autosave. */
import { useEffect, useSyncExternalStore, useState } from "react";
import { api, errorText } from "@/lib/api";
import type { Note, Folder } from "@/lib/types";
import { notes } from "./note-store";
import MarkdownEditor from "./MarkdownEditor";
import { useConfirmation } from "@/components/ui/controls";
import { IconDots } from "@tabler/icons-react";
/** Edit a saved note while the shared draft store owns autosave beyond this tab's lifetime. */
export default function NotePane({
  id,
  folders,
  onChanged,
  onOpen,
  focus,
  onFocused,
}: {
  id: string;
  folders: Folder[];
  onChanged: () => void;
  onOpen: (note: Note) => void;
  focus?: { from: number; to: number };
  onFocused?: () => void;
}) {
  const draft = useSyncExternalStore(
    notes.subscribe,
    () => notes.get(id),
    () => undefined,
  );
  const [error, setError] = useState("");
  const [readAttempt, setReadAttempt] = useState(0);
  const confirmation = useConfirmation();
  useEffect(() => {
    let alive = true;
    setError("");
    if (!notes.get(id))
      api<Note>(`/notes/${id}`)
        .then((note) => notes.seed(note))
        .catch((e) => {
          if (alive) setError(errorText(e));
        });
    return () => {
      alive = false;
    };
  }, [id, readAttempt]);
  useEffect(() => {
    if (draft?.status === "saved") onChanged();
  }, [draft?.savedRevision, id]);
  /** Reload is explicit because replacing a conflicting draft would otherwise lose the user's writing. */
  function reload() {
    confirmation.confirm({
      title: "读取服务器版本？",
      description: "这会替换当前草稿。你也可以先复制草稿或另存为一篇新笔记。",
      label: "替换当前草稿",
      action: async () => {
        notes.reload(await api<Note>(`/notes/${id}`));
      },
    });
  }
  /** Preserve a conflicting draft as an independent new note. */
  async function saveCopy() {
    if (!draft) return;
    try {
      const note = await api<Note>("/notes", {
        method: "POST",
        body: JSON.stringify({
          ...draft.note,
          title: `${draft.note.title}（副本）`,
        }),
      });
      notes.seed(note);
      onOpen(note);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }
  if (!draft)
    return error ? (
      <Alert variant="destructive" className="error-bar">
        笔记读取失败：{error}
        <Button
          variant="ghost"
          onClick={() => setReadAttempt((value) => value + 1)}
        >
          重新加载
        </Button>
      </Alert>
    ) : (
      <NoteSkeleton />
    );
  return (
    <section className="note-pane">
      <span className="sr-only" role="status">
        {
          {
            saved: "已保存",
            saving: "保存中",
            pending: "待保存",
            error: "保存失败",
            conflict: "版本冲突",
          }[draft.status]
        }
      </span>
      {(draft.error || error) && (
        <Alert variant="destructive" className="error-bar">
          {draft.error || error}
          {draft.status === "conflict" ? (
            <>
              <Button
                variant="ghost"
                onClick={() =>
                  void navigator.clipboard.writeText(draft.note.markdown)
                }
              >
                复制草稿
              </Button>
              <Button variant="ghost" onClick={() => void saveCopy()}>
                另存副本
              </Button>
              <Button variant="ghost" onClick={() => void reload()}>
                读取服务器版本
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => void notes.flush(id)}>
              重试保存
            </Button>
          )}
        </Alert>
      )}
      <MarkdownEditor
        focus={focus}
        onFocused={onFocused}
        toolbarActions={
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label="笔记设置"
              >
                <IconDots size={16} />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              aria-label="笔记设置"
              className="note-settings"
            >
              <Label htmlFor={`note-title-${id}`}>名称</Label>
              <Input
                id={`note-title-${id}`}
                aria-label="笔记标题"
                value={draft.note.title}
                onChange={(event) =>
                  notes.edit(id, { title: event.target.value })
                }
              />
              <Label htmlFor={`note-folder-${id}`}>所在文件夹</Label>
              <NativeSelect
                id={`note-folder-${id}`}
                value={draft.note.folderId ?? ""}
                onChange={(event) =>
                  notes.edit(id, { folderId: event.target.value || null })
                }
              >
                <NativeSelectOption value="">根目录</NativeSelectOption>
                {folders.map((folder) => (
                  <NativeSelectOption key={folder.id} value={folder.id}>
                    {folder.title}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </PopoverContent>
          </Popover>
        }
        value={draft.note.markdown}
        onChange={(markdown) => notes.edit(id, { markdown })}
        onSave={() => void notes.flush(id)}
      />
      {confirmation.dialog}
    </section>
  );
}
