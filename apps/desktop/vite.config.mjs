import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import ts from "typescript";
const {version}=JSON.parse(readFileSync(new URL("../../package.json",import.meta.url),"utf8"));
const require=createRequire(import.meta.url);
const mermaidLayout={
  name:"architect-mermaid-layout",
  generateBundle(){
    const engine=readFileSync(require.resolve("mermaid/dist/mermaid.min.js"),"utf8");
    const driver=readFileSync(new URL("./renderer/mermaid-layout.js",import.meta.url),"utf8");
    const svgSource=readFileSync(new URL("./renderer/ui/svg-image-url.ts",import.meta.url),"utf8");
    // The opaque document receives the shared sanitizer as part of its single hashed script.
    const svgModule=ts.transpileModule(svgSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const sanitizer="const svgImageUrl=(()=>{const exports={};\n"+svgModule+"\nreturn exports.svgImageUrl;})();";
    const script=[engine,sanitizer,driver].join("\n").replace(/\r\n?/g,"\n");
    if(/<\/script/i.test(script))throw Error("Mermaid layout contains an unexpected script terminator");
    const hash=createHash("sha256").update(script).digest("base64");
    const policy="default-src 'none'; script-src 'sha256-"+hash+"'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
    // The opaque frame cannot read local file resources. Only the pinned script can execute.
    const source='<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>Diagram layout</title><body><script>'+script+'</script></body></html>';
    this.emitFile({type:"asset",fileName:"mermaid-layout.html",source});
  },
};
export default defineConfig({plugins:[mermaidLayout],define:{__ARCHITECT_VERSION__:JSON.stringify(version)},root:fileURLToPath(new URL("./renderer/",import.meta.url)),base:"./",build:{outDir:fileURLToPath(new URL("../../build/renderer/",import.meta.url)),emptyOutDir:true}});
