import type { ComponentPropsWithoutRef, Ref } from "react";
import "../styles/tasks.css";
import "../styles/coordinator.css";
import "../styles/chronology.css";

type SurfaceProps<T extends "div" | "h2" | "article" | "time"> = Omit<ComponentPropsWithoutRef<T>, "style" | "dangerouslySetInnerHTML">;

/** Keyboard-navigable collection viewport with scroll restoration. */
export function CollectionScrollRegion({viewportRef,...props}: SurfaceProps<"div"> & {viewportRef?:Ref<HTMLDivElement>}) {
  return <div ref={viewportRef} {...props}/>;
}

/** A detail heading may receive programmatic focus after a record switch. */
export function CollectionHeading({headingRef,...props}: SurfaceProps<"h2"> & {headingRef?:Ref<HTMLHeadingElement>}) {
  return <h2 ref={headingRef} {...props}/>;
}

export function CollectionArticle(props: SurfaceProps<"article">) {
  return <article {...props}/>;
}

export function DateLabel(props: SurfaceProps<"time">) {
  return <time {...props}/>;
}
