import { type ComponentPropsWithoutRef } from "react";
import { Tooltip } from "./Tooltip.js";
import {
  PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, FolderOpen,
  Archive, Bell, BookOpen, Boxes, Brain, Check,
  ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleCheck, CircleQuestionMark,
  CircleX, Clock, CodeXml, Copy, Download, Ellipsis,
  ExternalLink, Eye, File, FlaskConical, Folder, Funnel,
  GitBranch, GripVertical, Info, Library, Link, ListChecks,
  LoaderCircle, Map, Maximize, Menu, MessagesSquare, Minimize,
  Minus, Moon, MousePointer2, Network, PanelsTopLeft, Pin,
  Play, Plus, RefreshCw, Save, Search, Settings,
  Star, Square, SquarePen, Sun, Trash2, TriangleAlert, Undo2,
  Unlink, Upload, X,
} from "lucide-react";

export const icons = {
  panelClose: PanelLeftClose, panelOpen: PanelLeftOpen,
  outlineClose: PanelRightClose, outlineOpen: PanelRightOpen,
  star: Star, grip: GripVertical, picker: MousePointer2, folder: Folder, folderOpen: FolderOpen, file: File,
  copy: Copy, save: Save, edit: SquarePen, remove: Trash2,
  success: CircleCheck, error: CircleX, help: CircleQuestionMark, bell: Bell,
  clock: Clock, map: Map, view: Eye, settings: Settings,
  search: Search, add: Plus, close: X, warning: TriangleAlert,
  info: Info, busy: LoaderCircle, expand: ChevronDown, up: ChevronUp,
  down: ChevronDown, check: Check, minus: Minus, filter: Funnel,
  next: ChevronRight, previous: ChevronLeft, menu: Menu, more: Ellipsis,
  workbench: Boxes, office: PanelsTopLeft, studio: CodeXml, lab: FlaskConical,
  library: Library, maximize: Square, restore: Copy, refresh: RefreshCw,
  download: Download, upload: Upload, link: Link, unlink: Unlink,
  play: Play, stop: Square, fullscreen: Maximize, fit: Minimize,
  undo: Undo2, external: ExternalLink, moon: Moon, sun: Sun,
  pin: Pin, github: GitBranch, archive: Archive, chat: MessagesSquare,
  tasks: ListChecks, architecture: Network, ai: Brain, document: BookOpen,
} as const;
export type IconName = keyof typeof icons;
type Tone = "info" | "success" | "warning" | "danger";

export function Icon({ name, size = "standard", tone, busy = false, instanceId }: { instanceId?:string; name: IconName; size?: "standard" | "navigation"; tone?: Tone; busy?: boolean }) {
  const Glyph = icons[name];
  return <Glyph strokeWidth={2} data-composition-id={instanceId} className="wb-icon" data-icon-name={name} data-size={size} data-tone={tone} data-busy={busy || undefined} aria-hidden="true" focusable="false" />;
}

type ButtonProps = Omit<ComponentPropsWithoutRef<"button">, "children" | "title" | "aria-label">;
export function IconButton({ name, label, tooltip = label, className = "", type = "button", ...props }: ButtonProps & { name: IconName; label: string; tooltip?: string }) {
  return <Tooltip text={tooltip} className="wb-icon-button-wrap">
    <button {...props} type={type} className={`wb-button wb-icon-button ${className}`} aria-label={label}>
      <Icon name={name} />
    </button>
  </Tooltip>;
}
