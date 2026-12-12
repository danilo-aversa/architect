// Run after npm run build to check the actual pinned browser package.
const assert=require("node:assert/strict");
const {compile}=require("../apps/desktop/prototype-compiler.cjs");
const vendor=require("../build/prototype-vendor/manifest.json");
const compilerPath=require.resolve("typescript");
function run(spec,options={}){
 const pkg=spec.split("/").slice(0,2).join("/");
 const dependencies=options.dependencies??{[pkg]:vendor.versions[pkg]};
 const manifest={entry:"start.ts",dependencies,provenance:{acquisition:"repository-v1"}};
 const files=[{path:"start.ts",hash:"fixture",bytes:Buffer.from("import "+JSON.stringify(spec)+";")}];
 return compile({files,manifest,vendor,compilerPath}).output[0][1];
}
const failures=[];
for(const [spec,file] of Object.entries(vendor.styles)){
 try{
  assert.ok(vendor.files.includes(file));
  assert.ok(run(spec).includes("/.architect/vendor/"+file+"?module"));
 }catch(error){failures.push([spec,error.message]);}
}
assert.ok(Object.keys(vendor.styles).length);
assert.deepEqual(failures,[]);
assert.throws(()=>run("@fontsource/space-grotesk/900.css"),/unavailable browser import/);
assert.throws(()=>run("@fontsource/space-grotesk/400.css",{dependencies:{}}),/undeclared browser import/);
assert.throws(()=>run("@fontsource/space-grotesk/400.css",{dependencies:{"@fontsource/space-grotesk":"0.0.0"}}),/Offline dependency unavailable/);
console.log("PASS",Object.keys(vendor.styles).length,"pinned stylesheets and unknown weight, dependency and version rejection");

// The same source can be served in several modes. Resolve only saved files,
// including entry-relative and public assets, and keep aliases project-rooted.
function resource(spec,{entry="web/entry.html",aliases={},acquired=true,priorKeys=[]}={}){
 const provenance=acquired?{acquisition:"repository-v1",aliases}:undefined;
 const manifest={entry,dependencies:{},provenance};
 const files=["index.html","web/entry.html","web/logo.svg","logo.svg","public/read me.md","web/style.css","web/app.ts"].map(path=>({
  path,hash:path,bytes:Buffer.from(path==="web/app.ts"?"export {default as asset} from "+JSON.stringify(spec)+";":"")
 }));
 return compile({files,manifest,vendor,compilerPath,priorKeys});
}
const prepared=(spec,options)=>resource(spec,options).output[0][1].split("\n")[0];
assert.match(prepared("/logo.svg?raw"),/"\.\/logo\.svg\?module=raw"/);
assert.match(prepared("/read me.md?url"),/"\.\.\/public\/read%20me\.md\?module=url"/);
assert.match(prepared("@/mark?raw",{aliases:{"web/app.ts":{"@/mark":"logo.svg"}}}),/"\.\.\/logo\.svg\?module=raw"/);
assert.match(prepared("./style.css?inline",{acquired:false}),/"\.\/style\.css\?module=inline"/);
assert.match(prepared("./style.css"),/"\.\/style\.css\?module"/);
assert.throws(()=>prepared("./logo.svg?inline"),/requires a CSS file/);
for(const invalid of ["./missing.md?raw","../../logo.svg?url","./logo.svg?unknown","./logo.svg?url?raw","https://example.test/a?raw","./logo.svg?raw&url"]){
 assert.throws(()=>prepared(invalid),/source import not found|expected local asset/);
}
const first=resource("/logo.svg?raw"),priorKeys=first.keys.map(pair=>pair[1]);
assert.equal(resource("/logo.svg?raw",{priorKeys}).output.length,0);
assert.match(prepared("/logo.svg?raw",{priorKeys,entry:"index.html"}),/"\.\.\/logo\.svg\?module=raw"/);
console.log("PASS local raw, URL and inline modes, alias, root, public fallback, cache and rejected unresolved imports");


// Two components can import the same public name. A pin keeps its own
// assets and receives none of the consuming application's VITE_ settings.
function libraryAssets({pinned=true,priorKeys=[]}={}){
 const manifest={entry:"main.js",dependencies:{},provenance:{acquisition:"repository-v1",browserEnv:{VITE_FLAGS:"consumer-only"}},
  libraryPins:pinned?[{into:"copy",module:"web/Tally.ts",acquisition:"repository-v1"}]:[]};
 const files=["main.js","public/theme.json","copy/web/Tally.ts","copy/web/public/theme.json","copy/public/theme.json"].map(path=>({
  path,hash:path,bytes:Buffer.from(path==="copy/web/Tally.ts"?'import theme from "/theme.json";console.log(import.meta.env.BASE_URL,theme)':"console.log(import.meta.env.BASE_URL)")
 }));
 return compile({files,manifest,vendor,compilerPath,priorKeys});
}
const local=libraryAssets();
assert.match(local.output[0][1],/consumer-only/);
const pin=local.output[1][1];
assert.match(pin,/"\.\/public\/theme\.json\?module"/);
assert.match(pin,/new URL\("\.\.\/",import.meta.url\)/);
assert.doesNotMatch(pin,/consumer-only/);
const depinned=libraryAssets({pinned:false,priorKeys:local.keys.map(v=>v[1])});
assert.equal(depinned.output.length,2);
assert.match(depinned.output[1][1],/"\.\.\/\.\.\/public\/theme\.json\?module"/);
assert.match(depinned.output[1][1],/consumer-only/);
console.log("PASS isolated public root and environment in a nested library copy, cache invalidation on a changed pin");


function inlineDocument({acquired=true,invalid=false}={}){
 const before='<!doctype html><title>È già pronto ☕</title><script type="module">';
 const code='const name=import.meta.env.VITE_TITLE; import data from "./data.json"; import "mapped-by-page";';
 const after='</script><script type="application/json">{"text":"import.meta.env.VITE_TITLE"}</script>';
 const bytes=Buffer.from(before+code+after);
 const html={path:"index.html",hash:"html",bytes,
  inlineModules:[[Buffer.byteLength(before),invalid?bytes.length+5:Buffer.byteLength(before+code)]]};
 const manifest={entry:html.path,provenance:acquired?{acquisition:"repository-v1",browserEnv:{VITE_TITLE:"</script><script>unexpected()"}}:undefined};
 return compile({files:[html,{path:"data.json",hash:"data"}],manifest,vendor,compilerPath});
}
const rendered=inlineDocument().output[0][1];
assert.ok(rendered.startsWith('<!doctype html><title>È già pronto ☕</title>'));
assert.equal(rendered.match(/<script/g).length,2);
assert.ok(rendered.includes("\\u003c/script>\\u003cscript>unexpected()"));
assert.ok(rendered.includes('"./data.json?module"'));
assert.ok(rendered.includes('import "mapped-by-page"'));
assert.ok(rendered.endsWith('{"text":"import.meta.env.VITE_TITLE"}</script>'));
assert.equal(inlineDocument({acquired:false}).output.length,0);
assert.throws(()=>inlineDocument({invalid:true}),/stale inline module range/);
console.log("PASS UTF-8 inline module ranges, generated literal escaping, untouched import map names, data scripts and ordinary HTML");

async function verifyKeys(){
 const {jsx,jsxs}=await import("../build/prototype-vendor/"+vendor.acquiredJsx);
 const instance="data-architect-instance";
 const props=Object.freeze({"data-architect-id":"row"});
 for(const render of [jsx,jsxs]){
  for(const order of [["first","second"],["second","first"]]){
   assert.deepEqual(order.map(key=>render("li",props,key).props[instance]),order);
  }
  assert.equal(render("tr",props,0).props[instance],"0");
  assert.equal(render("li",{...props,[instance]:"explicit"},"first").props[instance],"explicit");
  for(const key of [null,undefined,"","x".repeat(121),"a\nb"]){
   assert.equal(render("li",props,key).props[instance],undefined);
  }
  assert.equal(render("li",{...props,"aria-label":"Display"},"k").props[instance],undefined);
  assert.equal(render(()=>null,props,"key").props[instance],undefined);
  assert.equal(render("li",{},"key").props[instance],undefined);
 }
 console.log("PASS React list keys survive reordering while preserving explicit instances, labels and unannotated components");
}
verifyKeys().catch(error=>{console.error(error);process.exitCode=1;});

// Import groups are scoped to saved files, including in an ordinary consumer.
function glob(source,{entry="app/index.html",copy=false,extra=[],priorKeys=[]}={}){
 const into=copy?"pin/":"",from=into+"app/main.ts";
 const manifest={entry,dependencies:{},...copy?{
  libraryPins:[{into:"pin",module:"app/main.ts",acquisition:"repository-v1"}]
 }:{provenance:{acquisition:"repository-v1"}}};
 const paths=[entry,"pages/host.tsx","app/pages/host.tsx",...["app/main.ts","app/pages/B.tsx","app/pages/old/First.jsx",
  "app/pages/old/Ignored.test.tsx","app/pages/.private/Draft.tsx","app/pages/More.ts","app/content/a b.md",
  "app/content/en.md","shared/legal.md"].map(p=>into+p),...extra];
 const files=paths.map(path=>({path,hash:path,bytes:Buffer.from(path===from?source:"")}));
 const built=compile({files,manifest,vendor,compilerPath,priorKeys});
 return {keys:built.keys.map(v=>v[1]),code:built.output.find(v=>v[0].endsWith("."+from))?.[1].split("//# sourceMappingURL")[0]};
}
const routes='export const pages=import.meta.glob(["./pages/**/*.{tsx,jsx}","!**/*.test.tsx"],{import:"View"});';
const initial=glob(routes,{entry:"index.html",copy:true});
assert.match(initial.code,/\.\/pages\/B\.tsx/);
assert.match(initial.code,/\.\/pages\/old\/First\.jsx/);
assert.match(initial.code,/\.then\(m=>m\["View"\]\)/);
assert.doesNotMatch(initial.code,/host|Ignored|Draft|More|pin\//);
assert.equal(glob(routes,{entry:"index.html",copy:true,priorKeys:initial.keys}).code,undefined);
assert.match(glob(routes,{entry:"index.html",copy:true,priorKeys:initial.keys,extra:["pin/app/pages/New.tsx"]}).code,/New\.tsx/);
const copy=glob('const __architectGlob_0=1;export const docs=import.meta.glob("/content/*.md",{eager:true,query:"?raw",import:"default"});',{copy:true,entry:"index.html",extra:["app/content/wrong.md"]}).code;
assert.match(copy,/import \* as __architectGlob_1 from "\.\/content\/a%20b\.md\?module=raw"/);
assert.match(copy,/\["\/content\/a b.md"\]:__architectGlob_1\["default"\]/);
assert.doesNotMatch(copy,/wrong/);
assert.throws(()=>glob('export const host=import.meta.glob("../../pages/host.tsx")',{copy:true,entry:"index.html"}),/leaves the library/);
assert.match(glob('export const blobs=import.meta.glob("../shared/*.md",{query:"?url"})').code,/\.\.\/shared\/legal\.md\?module=url/);
assert.match(glob('export const pages=import.meta.glob("./missing/*.tsx")').code,/\(\{\}\)/);
for(const query of ['"../../*.ts"','"//outside/*"','"/../*.md"','"./********.ts"','["./pages/*.ts",dynamic]','pattern','"./*.ts",{eager:getValue()}','"./*.ts",{query:"?unsupported"}']){
 assert.throws(()=>glob("export const pages=import.meta.glob("+query+");"),/import\.meta\.glob/,query);
}
console.log("PASS lazy, named, eager and raw imports, exclusions, revision file changes and isolated pins");

// Module lookup is based on JS import edges, including cached importers.
// Only local files in the same revision and library copy are eligible.
function cssModules(source,{base=".base{color:red}",prior,query="",extra="",copy="pin/"}={}){
 const path=copy+"Title.module.css";
 const manifest={entry:copy+"index.ts",libraryPins:[{into:"pin",module:"index.ts",acquisition:"repository-v1"}]};
 const files=[
  [manifest.entry,'import "./Title.module.css'+query+'";'+extra],
  [path,source],[copy+"common.module.css",base],["host.module.css",".outside{color:green}"]
 ].map(([path,text])=>({path,hash:text,bytes:Buffer.from(text)}));
 return compile({files,manifest,vendor,compilerPath,priorKeys:prior?.keys.map(v=>v[1]),priorStyles:prior?.styleImports});
}
{
 const css='.title{composes: base from "./common.module.css";color:blue}.other{composes: title}.final{composes: other;composes: active from global}:global(.shell) .title{animation:pulse 1s}@keyframes pulse{from{opacity:0}to{opacity:1}}';
 const built=cssModules(css);
 const [base,title]=built.styles;
 assert.match(title.css,/\.shell \.m[a-f0-9]+_title/);
 assert.match(title.css,/@keyframes m[a-f0-9]+_pulse/);
 assert.match(title.js,/import "\.\/common\.module\.css\?module";/);
 assert.match(title.js,/_final m[a-f0-9]+_other m[a-f0-9]+_title m[a-f0-9]+_base active/);
 assert.match(title.js,/ as title\}/);
 const next=cssModules(css.replace("blue","black"),{prior:built});
 assert.equal(next.output.length,0);
 assert.equal(next.styles[1].js,title.js);
 assert.notEqual(next.styles[1].css,title.css);
 assert.equal(next.styles[0].css,base.css);
 assert.notEqual(cssModules(css,{copy:"second/"}).styles[1].css,title.css);
 for(const query of ["?url","?raw","?inline"]){
  const data=cssModules("broken} css",{query});
  assert.deepEqual(data.styles,[]);
  assert.deepEqual([...data.styleAssets],["pin/Title.module.css"]);
  const mixed=cssModules(css,{query,extra:'import "./Title.module.css";'});
  assert.equal(mixed.styles.length,2);
  assert.deepEqual([...mixed.styleAssets],["pin/Title.module.css"]);
 }
 assert.equal(cssModules(css,{query:"?raw",extra:'export const all=import.meta.glob("./Title.module.css")'}).styles.length,2);
 for(const [text,reason] of [
  ['.title{composes: other}.other{composes: title}',/Circular CSS class/],
  ['.title{composes: title from "./Title.module.css"}',/Circular CSS module/],
  ['.title{composes: missing from "./common.module.css"}',/Unknown CSS class/],
  ['.title{composes: outside from "../host.module.css"}',/Unavailable CSS module/],
  ['.title{composes: outside from "https://example.test/other.module.css"}',/Expected a relative/],
  ['.title{composes: outside from "./lost.module.css"}',/Unavailable CSS module/]
 ])assert.throws(()=>cssModules(text),reason);
 console.log("PASS CSS module isolation, composition, cached importer, glob, raw-only data, missing classes, cycles and pin boundaries");
}
