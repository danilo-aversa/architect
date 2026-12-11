import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
const {version}=JSON.parse(readFileSync(new URL("../../package.json",import.meta.url),"utf8"));
const rendererPath=name=>fileURLToPath(new URL("./renderer/"+name,import.meta.url));
export default defineConfig({
 define:{__ARCHITECT_VERSION__:JSON.stringify(version)},
 root:rendererPath(""),
 base:"./",
 build:{
  outDir:fileURLToPath(new URL("../../build/renderer/",import.meta.url)),
  emptyOutDir:true,
  rolldownOptions:{input:[rendererPath("index.html"),rendererPath("mermaid-frame.html")]}
 }
});
