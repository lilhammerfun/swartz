"use client";
/** Shared note controls for regular, stacked and expanded editors. Format actions use
 * the mounted editor's selection; opening a menu never replaces the editor instance. */
import { useTranslation } from "react-i18next";
import { useRef, useState, type RefObject } from "react";
import { EditorView } from "@codemirror/view";
import { type StateCommand } from "@codemirror/state";
import {
  IconHeading,
  IconBold,
  IconItalic,
  IconStrikethrough,
  IconQuote,
  IconList,
  IconListNumbers,
  IconListCheck,
  IconIndentDecrease,
  IconIndentIncrease,
  IconLink,
  IconCode,
  IconSourceCode,
  IconSeparatorHorizontal,
  IconRowInsertTop,
  IconRowInsertBottom,
  IconTable,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconMoodSmile,
  IconListTree,
  IconArrowsMaximize,
  IconArrowsMinimize,
  IconDownload,
  IconPhoto,
  IconPencilPlus,
  type Icon,
} from "@tabler/icons-react";
import { IconButton } from "@/components/ui/controls";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { commands, insertText } from "./commands";
import { cellCommands, formatCell } from "./TableEditor";
import { outline } from "./preview";

type Action = readonly [string, Icon, StateCommand];
const groups: Action[][] = [
  [
    ["Cycle heading", IconHeading, commands.heading],
    ["Bold", IconBold, commands.bold],
    ["Italic", IconItalic, commands.italic],
    ["Strikethrough", IconStrikethrough, commands.strike],
    ["Link", IconLink, commands.link],
  ],
  [
    ["Bulleted list", IconList, commands.bullet],
    ["Numbered list", IconListNumbers, commands.ordered],
    ["Task list", IconListCheck, commands.task],
    ["Outdent", IconIndentDecrease, commands.outdent],
    ["Indent", IconIndentIncrease, commands.indent],
  ],
  [
    ["Block quote", IconQuote, commands.quote],
    ["Horizontal rule", IconSeparatorHorizontal, commands.rule],
    ["Code block", IconSourceCode, commands.codeBlock],
    ["Inline code", IconCode, commands.inlineCode],
    ["Insert line before", IconRowInsertTop, commands.before],
    ["Insert line after", IconRowInsertBottom, commands.after],
  ],
];
const emoji = Array.from("😀😊😂😍🤔😎🥳😅👍👏🙌💡🚀🔥🎉💯✅❌⭐📌📚📝🎯🔍");

/** Read headings only when opening the outline, including edits not yet saved. */
export function EditorToolbar({
  editor,
  editingCell,
  expanded,
  onExpand,
  onImage,
  onDraw,
  onDownload,
}: {
  editor: RefObject<EditorView | null>;
  editingCell: boolean;
  expanded: boolean;
  onExpand: () => void;
  onImage: (file: File) => void;
  onDraw: () => void;
  onDownload: (type: "md" | "docx") => void;
}) {
  const { t: tr } = useTranslation();

  const picker = useRef<HTMLInputElement>(null);
  const [emojis, setEmojis] = useState(false);
  const [entries, setEntries] = useState<ReturnType<typeof outline> | null>(
    null,
  );
  /** Preserve the CodeMirror selection when applying any toolbar command. */
  function run(command: StateCommand) {
    const view = editor.current;
    if (!view || formatCell(view, command)) return;
    command(view);
    view.focus();
  }
  /** Render identical pointer and keyboard action targets for each command. */
  function action([label, Symbol, command]: Action) {
    return (
      <IconButton
        key={label}
        label={tr(label)}
        disabled={editingCell && !cellCommands.has(command)}
        side="bottom"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => run(command)}
      >
        <Symbol size={16} />
      </IconButton>
    );
  }
  return (
    <div
      className="editor-toolbar"
      data-expanded={expanded}
      role="toolbar"
      aria-label={tr("Markdown formatting")}
    >
      {groups.map((group, index) => (
        <div className="editor-format-actions" key={group[0][0]}>
          {index === 0 && (
            <Popover open={emojis} onOpenChange={setEmojis}>
              <PopoverTrigger asChild>
                <IconButton
                  label={tr("Emoji")}
                  side="bottom"
                  disabled={editingCell}
                >
                  <IconMoodSmile />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                aria-label={tr("Insert emoji")}
                className="grid w-fit grid-cols-6 gap-1 p-2"
                onCloseAutoFocus={(event) => event.preventDefault()}
              >
                {emoji.map((value) => (
                  <Button
                    key={value}
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => {
                      setEmojis(false);
                      run(insertText(value));
                    }}
                  >
                    {value}
                  </Button>
                ))}
              </PopoverContent>
            </Popover>
          )}
          {group.map(action)}
        </div>
      ))}
      <div className="editor-format-actions">
        <input
          ref={picker}
          type="file"
          hidden
          accept="image/png,image/jpeg,image/gif,image/webp"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) onImage(file);
            event.currentTarget.value = "";
          }}
        />
        <IconButton
          label={tr("Insert image")}
          disabled={editingCell}
          side="bottom"
          onClick={() => picker.current?.click()}
        >
          <IconPhoto />
        </IconButton>
        {action(["Insert table", IconTable, commands.table])}
        <IconButton
          label={tr("Draw with Excalidraw")}
          side="bottom"
          disabled={editingCell}
          onClick={onDraw}
        >
          <IconPencilPlus />
        </IconButton>
      </div>
      <div className="editor-format-actions">
        {action(["Undo", IconArrowBackUp, commands.undo])}
        {action(["Redo", IconArrowForwardUp, commands.redo])}
      </div>
      <div className="editor-format-actions">
        <IconButton
          label={expanded ? tr("Exit full screen") : tr("Full screen")}
          side="bottom"
          aria-pressed={expanded}
          onClick={onExpand}
        >
          {expanded ? <IconArrowsMinimize /> : <IconArrowsMaximize />}
        </IconButton>
        <Popover
          open={entries !== null}
          onOpenChange={(open) =>
            setEntries(
              open && editor.current ? outline(editor.current.state) : null,
            )
          }
        >
          <PopoverTrigger asChild>
            <IconButton label={tr("Outline")} side="bottom">
              <IconListTree />
            </IconButton>
          </PopoverTrigger>
          <PopoverContent
            aria-label={tr("Document outline")}
            className="max-h-[60dvh] overflow-auto p-1"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              editor.current?.focus();
            }}
          >
            {entries?.length ? (
              entries.map(({ from, title, level }) => (
                <Button
                  key={from}
                  variant="ghost"
                  title={title}
                  className={"md-h" + level + " w-full justify-start"}
                  style={{ paddingInlineStart: 8 * level }}
                  onClick={() => {
                    const view = editor.current;
                    if (!view) return;
                    view.dispatch({
                      selection: { anchor: from },
                      effects: EditorView.scrollIntoView(from, { y: "center" }),
                    });
                    setEntries(null);
                  }}
                >
                  <span className="truncate">{title}</span>
                </Button>
              ))
            ) : (
              <p className="p-2 text-sm text-muted-foreground">
                {tr("No headings")}
              </p>
            )}
          </PopoverContent>
        </Popover>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={tr("Download")} side="bottom">
              <IconDownload />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onDownload("md")}>
              {tr("Markdown (.md)")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onDownload("docx")}>
              {tr("Word (.docx)")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
