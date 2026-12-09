import {_electron as electron} from "playwright";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve,join} from "node:path";
import assert from "node:assert/strict";
const data=await mkdtemp(join(tmpdir(),"architect-smoke-"));let app;
try{
 const launch=()=>electron.launch({executablePath:resolve("dist/win-unpacked/Architect.exe"),env:{...process.env,ARCHITECT_DATA_DIR:data}});
 app=await launch();let page=await app.firstWindow();await page.getByText("Local core",{exact:true}).waitFor({timeout:30000});
 await page.getByRole("button",{name:"New project",exact:true}).first().click();await page.getByRole("textbox",{name:"Project name",exact:true}).fill("Smoke project");await page.getByRole("button",{name:"Create project",exact:true}).click();
 await page.getByRole("button",{name:"New record",exact:true}).click();await page.getByRole("textbox",{name:"Record title",exact:true}).fill("Repository decision");
 await page.getByRole("textbox",{name:"Summary",exact:true}).fill("Use incremental scanning");await page.getByText("Visibility",{exact:true}).locator("select").selectOption("AI");await page.getByRole("textbox",{name:"Content",exact:true}).fill("A persistent delta and UTF-8 🌊");
 await page.getByRole("button",{name:"Save",exact:true}).click();await page.getByText("Saved locally",{exact:true}).waitFor();
 await page.getByRole("textbox",{name:"Search knowledge",exact:true}).fill("delta");await page.getByRole("button",{name:/Repository decision/}).waitFor();
 await app.close();app=undefined;app=await launch();page=await app.firstWindow();await page.getByRole("button",{name:/Repository decision/}).click();
 assert.equal(await page.getByRole("textbox",{name:"Content",exact:true}).inputValue(),"A persistent delta and UTF-8 🌊");
 await page.getByRole("button",{name:"History",exact:true}).click();await page.getByRole("button",{name:/Revision 1/}).waitFor();
 await page.getByRole("button",{name:"AI context",exact:true}).click();await page.getByRole("textbox",{name:"Context query",exact:true}).fill("delta");await page.getByRole("button",{name:"Search",exact:true}).click();await page.getByRole("button",{name:"Details",exact:true}).click();await page.getByRole("button",{name:"Read content",exact:true}).click();await page.locator(".context-output").filter({hasText:"persistent delta"}).waitFor();
 console.log("Packaged desktop: create, save, search, restart, history, bounded AI context PASS");
}finally{if(app)await app.close();await rm(data,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
