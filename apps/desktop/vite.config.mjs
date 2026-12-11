import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
const {version}=JSON.parse(readFileSync(new URL("../../package.json",import.meta.url),"utf8"));
export default defineConfig({define:{__ARCHITECT_VERSION__:JSON.stringify(version)},root:fileURLToPath(new URL("./renderer/",import.meta.url)),base:"./",build:{outDir:fileURLToPath(new URL("../../build/renderer/",import.meta.url)),emptyOutDir:true}});
