"use client";
/** Shared note discovery for navigation and explicit excerpt targets; selecting is delegated to the caller. */
import { useEffect, useId, useState } from "react";
import {
  IconBrandWikipedia,
  IconFolder,
  IconChevronRight,
  IconPlus,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Alert } from "@/components/ui/alert";
import { NavigationSkeleton } from "@/components/LoadingViews";
import { api, errorText } from "@/lib/api";
import type { Folder, Note } from "@/lib/types";

/** Browse the account's recent notes or directory, with literal title and body search through the existing API. */
export default function NoteBrowser({
  items,
  folders,
  disabled = false,
  onChoose,
  onCreate,
}: {
  items: Note[];
  folders: Folder[];
  disabled?: boolean;
  onChoose: (note: Note) => void;
  onCreate: (folderId: string | null) => void;
}) {
  const id = useId();
  const [mode, setMode] = useState("recent");
  const [folderId, setFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; items: Note[] } | null>(
    null,
  );
  const [failure, setFailure] = useState<{
    query: string;
    message: string;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const term = query.trim();
  // Return to the directory root if the currently browsed folder was removed elsewhere in the workspace.
  useEffect(() => {
    if (folderId && !folders.some((folder) => folder.id === folderId))
      setFolderId(null);
  }, [folderId, folders]);
  useEffect(() => {
    if (!term) return;
    let alive = true;
    setResult(null);
    setFailure(null);
    const timer = setTimeout(() => {
      void api<{ items: Note[] }>(`/notes?q=${encodeURIComponent(term)}`)
        .then((data) => {
          if (alive) setResult({ query: term, items: data.items });
        })
        .catch((error) => {
          if (alive) setFailure({ query: term, message: errorText(error) });
        });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [term, items, attempt]);
  const error = failure?.query === term ? failure.message : "";
  const searching = !!term && result?.query !== term && !error;
  const visible = term
    ? result?.query === term
      ? result.items
      : []
    : mode === "recent"
      ? items
          .filter((note) => note.lastUsedAt)
          .toSorted(
            (a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!),
          )
      : items.filter((note) => note.folderId === folderId);
  const children =
    mode === "folders" && !term
      ? folders.filter((folder) => folder.parentId === folderId)
      : [];
  const currentFolder = folders.find((folder) => folder.id === folderId);
  return (
    <section className="note-browser" aria-label="查找笔记">
      <div className="note-browser-tools">
        <label className="sr-only" htmlFor={`${id}-search`}>
          搜索笔记
        </label>
        <Input
          id={`${id}-search`}
          placeholder="搜索笔记"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          disabled={disabled}
        />
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => onCreate(mode === "folders" ? folderId : null)}
        >
          <IconPlus size={15} />
          新建笔记
        </Button>
      </div>
      {!term && (
        <div className="note-browser-navigation">
          <NativeSelect
            aria-label="笔记浏览方式"
            value={mode}
            onChange={(event) => setMode(event.target.value)}
            disabled={disabled}
          >
            <NativeSelectOption value="recent">最近使用</NativeSelectOption>
            <NativeSelectOption value="folders">文件夹</NativeSelectOption>
          </NativeSelect>
          {mode === "folders" && currentFolder && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setFolderId(currentFolder.parentId)}
              disabled={disabled}
            >
              上一级
            </Button>
          )}
          {mode === "folders" && (
            <span className="muted truncate">
              {currentFolder?.title ?? "根目录"}
            </span>
          )}
        </div>
      )}
      {searching ? (
        <NavigationSkeleton />
      ) : error ? (
        <Alert variant="destructive" className="error-bar">
          {error}
          <Button
            variant="outline"
            onClick={() => setAttempt((value) => value + 1)}
          >
            重试
          </Button>
        </Alert>
      ) : (
        <div className="note-browser-list">
          {children.map((folder) => (
            <Button
              variant="outline"
              className="note-browser-row"
              key={folder.id}
              disabled={disabled}
              onClick={() => setFolderId(folder.id)}
            >
              <IconFolder size={16} />
              <span>{folder.title}</span>
              <IconChevronRight size={14} />
            </Button>
          ))}
          {visible.map((note) => (
            <Button
              variant="outline"
              className="note-browser-row"
              key={note.id}
              disabled={disabled}
              onClick={() => onChoose(note)}
            >
              <IconBrandWikipedia size={16} />
              <span>{note.title}</span>
              {(term || mode === "recent") && (
                <small>
                  {folders.find((folder) => folder.id === note.folderId)
                    ?.title ?? "根目录"}
                </small>
              )}
            </Button>
          ))}
          {!visible.length && !children.length && (
            <Empty className="nav-empty">
              <EmptyDescription>
                {term
                  ? "没有找到笔记"
                  : mode === "recent"
                    ? "暂无最近使用的笔记"
                    : "文件夹为空"}
              </EmptyDescription>
            </Empty>
          )}
        </div>
      )}
    </section>
  );
}
