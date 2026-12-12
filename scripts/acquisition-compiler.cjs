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
