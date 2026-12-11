// Static renderer-wide boundary: no legacy baseline or directory-wide exemptions.
import ts from "typescript";
import { readFileSync,readdirSync,statSync,existsSync } from "node:fs";
import { resolve,relative,dirname,join,extname,sep } from "node:path";
import { pathToFileURL } from "node:url";
const root=resolve("apps/desktop/renderer");
const contract=JSON.parse(readFileSync(join(root,"ui/contract.json"),"utf8"));
const publicEntry=join(root,"ui/index.ts");
const components=new Set(contract.components),values=new Set(contract.publicValues),layouts=new Set(contract.layoutClasses);
const libraryFiles=new Set(contract.libraryFiles.map(name=>join(root,"ui",name)));
const styles=new Set(contract.styles.map(name=>join(root,name)));
const code=/\.(tsx?|jsx?|mjs|cjs)$/;
const hooks=new Set(["useState","useEffect","useLayoutEffect","useRef","useMemo","useCallback","useId","useReducer","useTransition","useDeferredValue","useSyncExternalStore","useContext","useImperativeHandle","useDebugValue","useActionState","useOptimistic","use","startTransition","type"]);
const forbiddenFactory=new Set(["createElement","createElementNS","cloneElement","createPortal","jsx","jsxs","jsxDEV","insertAdjacentHTML","appendChild","insertBefore","replaceChild","replaceChildren","setAttribute","innerHTML","outerHTML","adoptNode","importNode","createTextNode","insertAdjacentElement","insertAdjacentText","setAttributeNS","attachShadow","replaceWith","setProperty","write","writeln"]);
const structural=new Set(["Layout","Text","ConnectionDot","GridHead","GridBody","GridRow","GridHeader","GridCell","EditableGrid"]);
const structuralRoles=new Set(["status","alert","group","region","separator","log","presentation","none"]);
function walk(dir){return readdirSync(dir).flatMap(name=>{const p=join(dir,name);return statSync(p).isDirectory()?walk(p):[p];});}
function parse(path,source){return ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true,/\.tsx$/.test(path)?ts.ScriptKind.TSX:/\.jsx$/.test(path)?ts.ScriptKind.JSX:undefined);}
function resolveModule(path,specifier){
 if(!specifier.startsWith("."))return null;
 const bare=resolve(dirname(path),specifier), stem=bare.replace(/\.(?:mjs|cjs|js|jsx|tsx?)$/,"");
 return [bare,stem+".ts",stem+".tsx",stem+".js",stem+".jsx",join(bare,"index.ts")].find(p=>existsSync(p)&&statSync(p).isFile())||bare;
}
const isWithin=(p,dir)=>p===dir||p.startsWith(dir+sep);
function literalClasses(node){
 if(!node)return null;
 if(ts.isStringLiteral(node)||ts.isNoSubstitutionTemplateLiteral(node))return [node.text];
 if(ts.isJsxExpression(node)||ts.isParenthesizedExpression(node))return literalClasses(node.expression);
 if(ts.isConditionalExpression(node)){const a=literalClasses(node.whenTrue),b=literalClasses(node.whenFalse);return a&&b?[...a,...b]:null;}
 if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.PlusToken){const a=literalClasses(node.left),b=literalClasses(node.right);return a&&b?a.flatMap(x=>b.map(y=>x+y)):null;}
 return null;
}
function nameOf(node){return ts.isIdentifier(node)||ts.isStringLiteral(node)?node.text:null;}
export function checkSource(path,source,{resolveImport=resolveModule,knownComposition=new Set(contract.featureComposition)}={}){
 const sf=parse(path,source),errors=[],bindings=new Map(),locals=new Set();
 const report=(node,rule,message)=>{const line=sf.getLineAndCharacterOfPosition(node.getStart(sf)).line+1;errors.push({file:relative(root,path),line,rule,message});};
 for(const diagnostic of sf.parseDiagnostics||[])errors.push({file:relative(root,path),line:sf.getLineAndCharacterOfPosition(diagnostic.start||0).line+1,rule:"syntax",message:ts.flattenDiagnosticMessageText(diagnostic.messageText,"\n")});
 // Local compositions must be actual function declarations or arrow/function
 // expressions, never tag-name aliases or arbitrary factories.
 for(const node of sf.statements){
  if(ts.isFunctionDeclaration(node)&&node.name&&node.body&&knownComposition.has(node.name.text))locals.add(node.name.text);
  if(ts.isVariableStatement(node))for(const d of node.declarationList.declarations)if(ts.isIdentifier(d.name)&&knownComposition.has(d.name.text)&&d.initializer&&(ts.isArrowFunction(d.initializer)||ts.isFunctionExpression(d.initializer)))locals.add(d.name.text);
  if(!ts.isImportDeclaration(node))continue;
  const spec=node.moduleSpecifier.text,clause=node.importClause,target=resolveImport(path,spec);
  if(target===publicEntry){
   if(!clause||clause.name||!clause.namedBindings||!ts.isNamedImports(clause.namedBindings)){report(node,"public-import","Use named imports from ui/index.js");continue;}
   for(const e of clause.namedBindings.elements){const original=(e.propertyName||e.name).text;if(!e.isTypeOnly&&!clause.isTypeOnly&&!values.has(original))report(e,"public-import","Unknown public UI export "+original);if(components.has(original)&&!e.isTypeOnly&&!clause.isTypeOnly)bindings.set(e.name.text,original);}
  }else if(target&&isWithin(target,join(root,"ui"))){report(node,"private-import","Import shared UI only from ui/index.js");}
  else if(spec==="react"){
   if(clause?.name||!clause?.namedBindings||!ts.isNamedImports(clause.namedBindings))report(node,"react-factory","Use named React hooks/types, not a namespace/default factory");
   else for(const e of clause.namedBindings.elements){const original=(e.propertyName||e.name).text;if(!e.isTypeOnly&&!clause.isTypeOnly&&!hooks.has(original))report(e,"react-factory","Unapproved React API "+original);}
  }else if(spec==="react-dom/client"&&path===join(root,"main.tsx")){
   if(!clause?.namedBindings||!ts.isNamedImports(clause.namedBindings)||clause.namedBindings.elements.some(e=>(e.propertyName||e.name).text!=="createRoot"))report(node,"bootstrap","Only createRoot is allowed in the entry");
  }else if(target&&isWithin(target,root)&&code.test(target)&&!libraryFiles.has(target)){
   if(!clause||clause.name||!clause.namedBindings||!ts.isNamedImports(clause.namedBindings)){report(node,"feature-import","Feature compositions require named imports");continue;}
   for(const e of clause.namedBindings.elements){const original=(e.propertyName||e.name).text;if(!e.isTypeOnly&&!clause.isTypeOnly&&knownComposition.has(original))bindings.set(e.name.text,"feature");}
  }else report(node,"dependency","Renderer dependency outside approved UI/React/feature modules: "+spec);
 }
 function visit(node){
  if(ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)){
   const tag=node.tagName.getText(sf),component=bindings.get(tag);
   if(["Disclosure","DisclosureTitle"].includes(component))report(node,"legacy-disclosure","Use the shared Accordion or AccordionSection");
   if(component==="WorkspacePage"&&node.attributes.properties.some(a=>ts.isJsxAttribute(a)&&a.name.getText(sf)==="closeLabel"))report(node,"page-close","Workspace pages use navigation, never a close button");
   if(/^[a-z]/.test(tag)||!ts.isIdentifier(node.tagName)||!component&&!locals.has(tag))report(node,"element","Only public library components or registered audited feature compositions: "+tag);
   for(const attr of node.attributes.properties){
    if(ts.isJsxSpreadAttribute(attr)){report(attr,"prop-spread","Explicit props are required at UI boundaries");continue;}
    const name=attr.name.getText(sf);
    if(name==="style"||name==="dangerouslySetInnerHTML"||name==="classList")report(attr,"visual-override","Visual styling/HTML belongs to library");
    if(name==="className"){
     const classes=literalClasses(attr.initializer);
     if(!component||!contract.classNameComponents.includes(component)||!classes||classes.some(v=>v.split(/\s+/).filter(Boolean).some(c=>!layouts.has(c))))report(attr,"class","Only registered shared layout class variants are allowed");
    }
    if(component&&structural.has(component)){
     if(/^on[A-Z]/.test(name)||["tabIndex","contentEditable","href","src"].includes(name))report(attr,"interactive-layout","Use an interactive shared component, not a structural wrapper");
     if(name==="role"&&(!attr.initializer||!ts.isStringLiteral(attr.initializer)||!structuralRoles.has(attr.initializer.text)))report(attr,"interactive-layout","Unapproved structural role");
    }
    if(name==="as"){
     const v=attr.initializer;
     const allowed=component==="Layout"?["div","section","aside","header","footer","main"]:component==="Text"?["span","p","strong","small","b","code","pre","h1","h2","h3"]:[];
     if(!v||!ts.isStringLiteral(v)||!allowed.includes(v.text))report(attr,"polymorphic","Only registered static semantic elements");
    }
   }
  }
  if(ts.isNewExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==="Function")report(node,"dynamic-import","Dynamic functions are forbidden");
  if(ts.isBindingElement(node)&&ts.isObjectBindingPattern(node.parent)){
   const key=(node.propertyName||node.name).getText(sf);
   if(forbiddenFactory.has(key)&&(!["write","writeln"].includes(key)||ts.isVariableDeclaration(node.parent.parent)&&node.parent.parent.initializer?.getText(sf)==="document"))report(node,"dom-factory","Do not alias DOM/React factories");
  }
  if(ts.isPropertyAccessExpression(node)&&["style","classList"].includes(node.name.text))report(node,"visual-override","Direct DOM styling belongs to the library");
  if(ts.isCallExpression(node)){
   const e=node.expression;
   if(e.kind===ts.SyntaxKind.ImportKeyword||ts.isIdentifier(e)&&["require","eval","Function"].includes(e.text))report(node,"dynamic-import","Dynamic UI factories/imports are forbidden");
  }
  if(ts.isPropertyAccessExpression(node)&&forbiddenFactory.has(node.name.text)){
   // 'write' is generic data vocabulary; forbid it only on document.
   if(!["write","writeln"].includes(node.name.text)||node.expression.getText(sf)==="document")report(node,"dom-factory","Direct DOM/React construction is forbidden: "+node.name.text);
  }
  if(ts.isElementAccessExpression(node)&&node.argumentExpression&&ts.isStringLiteral(node.argumentExpression)&&forbiddenFactory.has(node.argumentExpression.text))report(node,"dom-factory","Computed DOM/React construction is forbidden");
  if(ts.isExportDeclaration(node)&&node.moduleSpecifier)report(node,"re-export","Feature modules cannot re-export UI implementations");
  ts.forEachChild(node,visit);
 }
 visit(sf);return errors;
}
export function checkRepository(){
 const errors=[],sources=walk(root);let scanned=0,jsxCount=0;
 const err=(file,rule,message)=>errors.push({file:relative(root,file),line:1,rule,message});
 for(const path of sources){
  if(path.endsWith(".css")&&!styles.has(path)){err(path,"stylesheet","Only registered library stylesheets are allowed");continue;}
  if(!code.test(path))continue;
  if(libraryFiles.has(path)){
   const sf=parse(path,readFileSync(path,"utf8"));
   for(const node of sf.statements)if(ts.isImportDeclaration(node)||ts.isExportDeclaration(node)&&node.moduleSpecifier){
    const spec=node.moduleSpecifier.text,target=resolveModule(path,spec);
    if(target&&!(libraryFiles.has(target)||styles.has(target)))err(path,"library-dependency","Library cannot import feature/gallery/private files: "+spec);
    const dedicatedImport=(spec==="react-dom"&&path===join(root,"ui/PrototypeStudio.tsx"))||
     (spec==="mermaid"&&path===join(root,"ui/mermaid-frame.ts"));
    if(!target&&!dedicatedImport&&!["react","@fortawesome/react-fontawesome","@fortawesome/fontawesome-svg-core","@fortawesome/fontawesome-svg-core/styles.css","@fortawesome/free-regular-svg-icons","@fortawesome/free-solid-svg-icons"].includes(spec))err(path,"library-dependency","Unapproved library dependency: "+spec);
   }
   continue;
  }
  if(isWithin(path,join(root,"ui"))){err(path,"unregistered-library-file","New library implementation must be registered explicitly");continue;}
  scanned++;const source=readFileSync(path,"utf8");const sf=parse(path,source);
  function count(n){if(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n))jsxCount++;ts.forEachChild(n,count);}count(sf);
  errors.push(...checkSource(path,source));
 }
 for(const path of [...libraryFiles,...styles])if(!existsSync(path))err(path,"missing-library-file","Registered library implementation absent");
 const barrel=parse(publicEntry,readFileSync(publicEntry,"utf8")),actual=[];
 for(const n of barrel.statements)if(ts.isExportDeclaration(n)&&!n.isTypeOnly){
  if(!n.exportClause||!ts.isNamedExports(n.exportClause)){err(publicEntry,"catalog","Explicit named exports required");continue;}
  for(const e of n.exportClause.elements)if(!e.isTypeOnly)actual.push(e.name.text);
 }
 if(new Set(actual).size!==actual.length||JSON.stringify(actual.sort())!==JSON.stringify([...values].sort()))err(publicEntry,"catalog","Public value exports differ from reviewed contract");
 const html=readFileSync(join(root,"index.html"),"utf8");
 if(/<style\b|\sstyle\s*=|<link\b[^>]*rel=["']stylesheet/i.test(html)||/<script\b(?![^>]*src=["']\/main\.tsx["'])/i.test(html))err(join(root,"index.html"),"bootstrap","No independent style or UI scripts in bootstrap");
 return {errors,scanned,jsxCount,libraryModules:libraryFiles.size,publicComponents:components.size};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 const r=checkRepository();for(const e of r.errors)console.error(e.file+":"+e.line+" ["+e.rule+"] "+e.message);
 console.log("UI compliance: "+r.scanned+" feature files, "+r.jsxCount+" JSX elements, "+r.libraryModules+" registered implementation modules, "+r.publicComponents+" public components, "+r.errors.length+" violations; no legacy baseline.");
 if(r.errors.length)process.exitCode=1;
}
