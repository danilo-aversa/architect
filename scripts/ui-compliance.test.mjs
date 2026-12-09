import test from "node:test";
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {checkSource,checkRepository} from "./ui-compliance.mjs";
const path=resolve("apps/desktop/renderer/fixture.tsx");
const check=source=>checkSource(path,source);
test("all production renderer sources use the registered shared UI API",()=>{
 const r=checkRepository();assert.ok(r.scanned>=10);assert.ok(r.jsxCount>250);assert.deepEqual(r.errors,[]);
});
test("approved controls, semantics, aliases and composed components",()=>{
 assert.deepEqual(check('import { useState } from "react"; const [write,setWrite]=useState(false);'),[]);
 assert.deepEqual(check('import { Button as Save, Layout, Text, FieldInput } from "./ui/index.js"; function App(){return <Layout className="context-tools"><Text as="p">Text</Text><FieldInput aria-label="Name"/><Save variant="primary">Save</Save></Layout>}'),[]);
});
test("reject direct DOM, raw control, SVG, alias, private import and parallel styles",()=>{
 const bad=[
  ['<button>Save</button>',"element"],['<div><input/></div>',"element"],['<svg><path/></svg>',"element"],
  ['const X="button";<X/>',"element"],
  ['import {Button} from "./ui/Buttons.js";<Button>Save</Button>',"private-import"],
  ['import "./custom.css";',"dependency"],
  ['import {Button} from "other-ui";<Button/>',"dependency"],
  ['import React from "react";React.createElement("button")',"react-factory"],
  ['import {createElement as create} from "react";create("button")',"react-factory"],
  ['import {jsx as render} from "react/jsx-runtime";render("button",{})',"dependency"],
  ['document.createElement("button")',"dom-factory"],
  ['document["createElement"]("input")',"dom-factory"],
  ['const {createElement:make}=document;make("button")',"dom-factory"],
  ['const {write:make}=document;make("<button/>")',"dom-factory"],
  ['document.body.style.color="red"',"visual-override"],
  ['new Function("return 1")',"dynamic-import"],
  ['import {Layout} from "./ui/index.js";<Layout onClick={()=>{}}/>',"interactive-layout"],
  ['import {Layout} from "./ui/index.js";<Layout role="button"/>',"interactive-layout"],
  ['import {Text} from "./ui/index.js";<Text as={"button"}/>',"polymorphic"],
  ['import {Button} from "./ui/index.js";<Button style={{color:"red"}}>Save</Button>',"visual-override"],
  ['import {Layout} from "./ui/index.js";<Layout className="wb-button"/>',"class"],
  ['import {Layout} from "./ui/index.js";<Layout className={"context-tools "+custom}/>',"class"],
  ['import {Button} from "./ui/index.js";<Button {...props}>Save</Button>',"prop-spread"],
  ['import("./ui/Buttons.js")',"dynamic-import"],
  ['export {Button} from "./ui/index.js"',"re-export"],
  ['import {Layout} from "./ui/index.js";<Layout dangerouslySetInnerHTML={{__html:"x"}}/>',"visual-override"]
 ];
 for(const [source,rule] of bad)assert.ok(check(source).some(e=>e.rule===rule),source+" should fail "+rule);
});

test("reject obsolete native disclosure and page-close API",()=>{assert.ok(check('import {Disclosure} from "./ui/index.js";<Disclosure/>').some(e=>e.rule==="legacy-disclosure"));assert.ok(check('import {WorkspacePage} from "./ui/index.js";<WorkspacePage title="Documents" closeLabel="Close documents"/>').some(e=>e.rule==="page-close"));});
