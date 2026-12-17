"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { TableKit } from "@tiptap/extension-table";
import { TaskList } from "@tiptap/extension-task-list";
import { TaskItem } from "@tiptap/extension-task-item";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Markdown } from "@tiptap/markdown";
import {
  Bold,
  CodeXml,
  Columns3,
  Heading2,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Rows3,
  Table2,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { sameMarkdown } from "@/lib/markdown";

/** Éditeur Markdown WYSIWYG entièrement embarqué : aucun appel réseau externe. */
export default function RichTextEditor({
  value,
  onChange,
  onCommit,
  onFocus,
  onBlur,
  editable,
  placeholder = "Décrivez la tâche en Markdown…",
}: {
  value: string;
  onChange: (markdown: string) => void;
  onCommit?: (markdown: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  editable: boolean;
  placeholder?: string;
}) {
  const [tableOpen, setTableOpen] = useState(false);
  const [grid, setGrid] = useState({ rows: 3, cols: 3 });
  const tableRef = useRef<HTMLDivElement>(null);

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    editable,
    extensions: [
      StarterKit.configure({
        link: {
          openOnClick: false,
          autolink: true,
          HTMLAttributes: {
            rel: "noopener noreferrer nofollow",
            target: "_blank",
          },
          protocols: ["http", "https", "mailto"],
          isAllowedUri: (url, ctx) => {
            try {
              const parsed = url.includes(":") ? new URL(url) : new URL(`https://${url}`);
              const protocol = parsed.protocol.replace(":", "").toLowerCase();
              return ["http", "https", "mailto"].includes(protocol) && ctx.defaultValidate(url);
            } catch {
              return false;
            }
          },
        },
      }),
      TableKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder }),
      Markdown,
    ],
    content: value || "",
    contentType: "markdown",
    onUpdate: ({ editor: instance }) => onChange(instance.getMarkdown()),
    onFocus: () => onFocus?.(),
    onBlur: ({ editor: instance }) => {
      onBlur?.();
      onCommit?.(instance.getMarkdown());
    },
  });

  // Synchronise les changements distants (SSE) sans boucle de mise à jour.
  useEffect(() => {
    if (!editor) return;
    if (!sameMarkdown(value, editor.getMarkdown())) {
      editor.commands.setContent(value || "", { contentType: "markdown", emitUpdate: false });
    }
  }, [editor, value]);

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (!tableOpen) return;
    const close = (e: MouseEvent) => {
      if (!tableRef.current?.contains(e.target as Node)) setTableOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTableOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [tableOpen]);

  const inTable = !!editor?.isActive("table");

  return (
    <div className="rounded-md border border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-900">
      {editable && (
        <div className="flex flex-wrap items-center gap-0.5 border-b border-zinc-200 p-1 dark:border-zinc-700" role="toolbar" aria-label="Mise en forme">
          <Tool label="Titre" shortcut="Ctrl+Alt+2" icon={<Heading2 size={15} />} active={editor?.isActive("heading", { level: 2 })} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} />
          <Tool label="Gras" shortcut="Ctrl+B" icon={<Bold size={15} />} active={editor?.isActive("bold")} onClick={() => editor?.chain().focus().toggleBold().run()} />
          <Tool label="Italique" shortcut="Ctrl+I" icon={<Italic size={15} />} active={editor?.isActive("italic")} onClick={() => editor?.chain().focus().toggleItalic().run()} />
          <Separator />
          <Tool label="Liste à puces" shortcut="Ctrl+Maj+8" icon={<List size={15} />} active={editor?.isActive("bulletList")} onClick={() => editor?.chain().focus().toggleBulletList().run()} />
          <Tool label="Liste numérotée" shortcut="Ctrl+Maj+7" icon={<ListOrdered size={15} />} active={editor?.isActive("orderedList")} onClick={() => editor?.chain().focus().toggleOrderedList().run()} />
          <Tool label="Checklist" shortcut="Ctrl+Maj+9" icon={<ListChecks size={15} />} active={editor?.isActive("taskList")} onClick={() => editor?.chain().focus().toggleTaskList().run()} />
          <Separator />
          <Tool label="Bloc de code" shortcut="Ctrl+Alt+C" icon={<CodeXml size={15} />} active={editor?.isActive("codeBlock")} onClick={() => editor?.chain().focus().toggleCodeBlock().run()} />
          <Tool label="Citation" shortcut="Ctrl+Maj+B" icon={<Quote size={15} />} active={editor?.isActive("blockquote")} onClick={() => editor?.chain().focus().toggleBlockquote().run()} />
          <div className="relative" ref={tableRef}>
            <Tool label="Insérer un tableau" icon={<Table2 size={15} />} active={tableOpen || inTable} onClick={() => setTableOpen((open) => !open)} />
            {tableOpen && (
              <div className="absolute left-0 top-full z-30 mt-1 w-max rounded-md border border-zinc-200 bg-white p-2 shadow-lg dark:border-zinc-700 dark:bg-zinc-800" role="menu" aria-label="Taille du tableau">
                <div className="grid w-max grid-cols-8 gap-1">
                  {Array.from({ length: 64 }, (_, i) => {
                    const row = Math.floor(i / 8) + 1;
                    const col = (i % 8) + 1;
                    const picked = row <= grid.rows && col <= grid.cols;
                    return (
                      <button
                        key={i}
                        type="button"
                        role="menuitem"
                        title={`${col} colonne${col > 1 ? "s" : ""} × ${row} ligne${row > 1 ? "s" : ""}`}
                        aria-label={`Insérer un tableau de ${col} colonnes et ${row} lignes`}
                        onMouseEnter={() => setGrid({ rows: row, cols: col })}
                        onFocus={() => setGrid({ rows: row, cols: col })}
                        onClick={() => {
                          editor?.chain().focus().insertTable({ rows: row, cols: col, withHeaderRow: true }).run();
                          setTableOpen(false);
                        }}
                        className={cn(
                          "h-4 w-4 shrink-0 rounded-[2px] border p-0",
                          picked
                            ? "border-zinc-700 bg-zinc-300 dark:border-zinc-300 dark:bg-zinc-600"
                            : "border-zinc-200 bg-white dark:border-zinc-600 dark:bg-zinc-900",
                        )}
                      />
                    );
                  })}
                </div>
                <p className="mt-1.5 whitespace-nowrap text-center text-[11px] text-zinc-500 dark:text-zinc-400">
                  {grid.cols} × {grid.rows} · cliquer pour insérer
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {editable && inTable && (
        <div className="flex flex-wrap items-center gap-0.5 border-b border-zinc-200 bg-zinc-50 p-1 dark:border-zinc-700 dark:bg-zinc-800/50" role="toolbar" aria-label="Outils de tableau">
          <Tool label="Ajouter une ligne après" icon={<Rows3 size={15} />} onClick={() => editor?.chain().focus().addRowAfter().run()} />
          <Tool label="Supprimer la ligne" icon={<Minus size={15} />} onClick={() => editor?.chain().focus().deleteRow().run()} />
          <Separator />
          <Tool label="Ajouter une colonne après" icon={<Columns3 size={15} />} onClick={() => editor?.chain().focus().addColumnAfter().run()} />
          <Tool label="Supprimer la colonne" icon={<Minus size={15} />} onClick={() => editor?.chain().focus().deleteColumn().run()} />
          <Separator />
          <Tool label="Supprimer le tableau" icon={<Trash2 size={15} />} onClick={() => editor?.chain().focus().deleteTable().run()} />
        </div>
      )}

      <EditorContent editor={editor} className="task-editor px-3 py-2 text-zinc-800 dark:text-zinc-100" />
    </div>
  );
}

function Separator() {
  return <span aria-hidden="true" className="mx-1 h-5 w-px bg-zinc-200 dark:bg-zinc-700" />;
}

function Tool({
  label,
  shortcut,
  icon,
  active,
  onClick,
}: {
  label: string;
  shortcut?: string;
  icon: ReactNode;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={!!active}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cn(
        "inline-flex h-7 w-7 items-center justify-center rounded text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-white",
        active && "bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-white",
      )}
    >
      {icon}
    </button>
  );
}
