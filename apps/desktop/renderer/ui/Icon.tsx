import { type ComponentPropsWithoutRef } from "react";
import { Tooltip } from "./Tooltip.js";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { config } from "@fortawesome/fontawesome-svg-core";
import "@fortawesome/fontawesome-svg-core/styles.css";
config.autoAddCss=false;
import { faFolder, faFile, faCopy, faFloppyDisk, faPenToSquare, faTrashCan, faCircleCheck, faCircleXmark, faCircleQuestion, faBell, faClock, faMap, faEye } from "@fortawesome/free-regular-svg-icons";
import { faGear, faMagnifyingGlass, faPlus, faXmark, faTriangleExclamation, faCircleInfo, faSpinner, faChevronUp, faChevronDown, faChevronLeft, faDownload, faUpload, faLink, faLinkSlash, faPlay, faStop, faMaximize, faCompress, faRotateLeft, faArrowUpRightFromSquare, faMoon, faSun, faCheck, faMinus, faFilter, faChevronRight, faBars, faEllipsis, faCubes, faTableColumns, faCode, faFlask, faBook, faWindowMaximize, faWindowRestore, faRotateRight, faThumbtack, faCodeBranch, faBoxArchive, faComments, faListCheck, faDiagramProject, faBrain, faBookOpen, faGripVertical, faArrowPointer } from "@fortawesome/free-solid-svg-icons";

// Named, individually imported Free SVGs. Prefer Regular; Solid only for
// functions lacking an appropriate Free Regular glyph or the activity spinner.
export const icons = {
  grip:faGripVertical, picker:faArrowPointer, folder: faFolder, file: faFile, copy: faCopy, save: faFloppyDisk, edit: faPenToSquare,
  remove: faTrashCan, success: faCircleCheck, error: faCircleXmark, help: faCircleQuestion,
  bell: faBell, clock: faClock, map: faMap, view: faEye,
  settings: faGear, search: faMagnifyingGlass, add: faPlus, close: faXmark,
  warning: faTriangleExclamation, info: faCircleInfo, busy: faSpinner, expand: faChevronDown, up:faChevronUp, down:faChevronDown, check: faCheck, minus: faMinus, filter: faFilter, next: faChevronRight, previous:faChevronLeft, menu: faBars, more: faEllipsis, workbench: faCubes, office: faTableColumns, studio: faCode, lab: faFlask, library: faBook, maximize: faWindowMaximize, restore:faWindowRestore, refresh:faRotateRight, download:faDownload, upload:faUpload, link:faLink, unlink:faLinkSlash,
  play:faPlay, stop:faStop, fullscreen:faMaximize, fit:faCompress, undo:faRotateLeft, external:faArrowUpRightFromSquare, moon:faMoon, sun:faSun, pin: faThumbtack, github:faCodeBranch, archive:faBoxArchive, chat:faComments, tasks:faListCheck, architecture:faDiagramProject, ai:faBrain, document:faBookOpen,
} as const;
export type IconName = keyof typeof icons;
type Tone = "info" | "success" | "warning" | "danger";

export function Icon({ name, size = "standard", tone, busy = false, instanceId }: { instanceId?:string; name: IconName; size?: "standard" | "navigation"; tone?: Tone; busy?: boolean }) {
  return <FontAwesomeIcon data-composition-id={instanceId} icon={icons[name]} className="wb-icon" data-icon-name={name} data-size={size} data-tone={tone} data-busy={busy || undefined} aria-hidden="true" focusable="false" />;
}

type ButtonProps = Omit<ComponentPropsWithoutRef<"button">, "children" | "title" | "aria-label">;
export function IconButton({ name, label, tooltip = label, className = "", type = "button", ...props }: ButtonProps & { name: IconName; label: string; tooltip?: string }) {
  return <Tooltip text={tooltip} className="wb-icon-button-wrap">
    <button {...props} type={type} className={`wb-button wb-icon-button ${className}`} aria-label={label}>
      <Icon name={name} />
    </button>
  </Tooltip>;
}
