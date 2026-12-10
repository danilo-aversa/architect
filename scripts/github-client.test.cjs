const test=require("node:test");const assert=require("node:assert/strict");const gh=require("../apps/desktop/github-client.cjs");
test("metadata, conditional pages and same-origin redirects",async()=>{
 const requests=[];
 const meta=await gh.metadata("https://github.com/owner/repo",{token:"secret-test-token",fetchImpl:async(url,options)=>{
  requests.push({url:String(url),options});if(requests.length===1)return new Response(null,{status:301,headers:{location:"https://api.github.com/repositories/123"}});
  return Response.json({id:123,full_name:"owner/renamed",private:true,default_branch:"main"});
 }});
 assert.equal(meta.providerId,"123");assert.equal(meta.fullName,"owner/renamed");
 assert.ok(requests.every(r=>r.options.method==="GET"&&r.options.headers.Authorization==="Bearer secret-test-token"&&!r.url.includes("secret-test-token")));
 const unchanged=await gh.fetchPage(meta,"issues",1,{etag:"tag",fetchImpl:async(url,options)=>{assert.equal(options.headers["If-None-Match"],"tag");return new Response(null,{status:304});}});
 assert.equal(unchanged.notModified,true);
 const page=await gh.fetchPage(meta,"issues",2,{fetchImpl:async()=>Response.json([{id:1,number:2,state:"open",title:"Example",body:"Body",updated_at:"2026-01-01",pull_request:{},user:{login:"user"}}],{headers:{link:'<https://api.github.com/x>; rel="next"',etag:"next"}})});
 assert.equal(page.records[0].kind,"Pull request");assert.equal(page.hasMore,true);
});
test("reject external redirects, malformed repository and rate limit",async()=>{
 let calls=0;await assert.rejects(gh.metadata("owner/repo",{token:"secret-test-token",fetchImpl:async()=>{calls++;return new Response(null,{status:302,headers:{location:"https://example.com/steal"}});}}),/Unexpected GitHub redirect/);assert.equal(calls,1);
 for(const name of ["https://example.com/x/y","owner/..","owner/repo?x=y"])assert.throws(()=>gh.repositoryName(name));
 await assert.rejects(gh.metadata("owner/repo",{fetchImpl:async()=>new Response(null,{status:429,headers:{"retry-after":"60"}})}),/rate limit reached/);
});
test("an empty Git repository has a terminal first commits page",async()=>{
 const meta={fullName:"owner/repo",defaultBranch:"main"};
 const empty=async()=>Response.json({message:"Git Repository is empty."},{status:409});
 const conflict=async()=>Response.json({message:"Another conflict"},{status:409});
 assert.deepEqual(await gh.fetchPage(meta,"commits",1,{fetchImpl:empty}),{records:[],etag:null,hasMore:false,notModified:false});
 await assert.rejects(gh.fetchPage(meta,"commits",1,{fetchImpl:conflict}),/HTTP 409/);
 await assert.rejects(gh.fetchPage(meta,"issues",1,{fetchImpl:empty}),/HTTP 409/);
 await assert.rejects(gh.fetchPage(meta,"commits",2,{fetchImpl:empty}),/HTTP 409/);
});

test("live detail is bounded, paginated and validates identity before fetching comments or patches",async()=>{
 const meta={fullName:"owner/repo",providerId:"123"},issue={kind:"Issue",key:"42",externalId:"456"},calls=[];
 const fetchImpl=async(url,options)=>{calls.push(String(url));assert.equal(options.method,"GET");if(String(url).includes("/comments?"))return Response.json([{id:7,user:{login:"dev"},body:"🌊".repeat(3000)}],{headers:{link:'<https://api.github.com/x>; rel="next"'}});return Response.json({id:456,number:42,body:"Full text",state:"open"});};
 const body=await gh.fetchDetail(meta,issue,"body",1,{fetchImpl});assert.equal(body.body.text,"Full text");
 const comments=await gh.fetchDetail(meta,issue,"comments",1,{fetchImpl});assert.equal(comments.hasMore,true);assert.equal(comments.comments[0].body.truncated,true);assert.ok(Buffer.byteLength(comments.comments[0].body.text)<=8192);assert.ok(calls.at(-1).endsWith("/issues/42/comments?per_page=10&page=1"));
 await assert.rejects(gh.fetchDetail(meta,{...issue,externalId:"999"},"comments",1,{fetchImpl}),/identity changed/);
 await assert.rejects(gh.fetchDetail(meta,issue,"changes",1,{fetchImpl}),/Invalid issue/);
 await assert.rejects(gh.fetchDetail(meta,{...issue,key:"../private"},"comments",1,{fetchImpl}),/Invalid issue/);
 const commit={kind:"Commit",key:"a".repeat(40),externalId:"a".repeat(40)};
 const changes=await gh.fetchDetail(meta,commit,"changes",2,{fetchImpl:async(url)=>{assert.ok(String(url).endsWith("?per_page=10&page=2"));return Response.json({sha:commit.key,files:[{filename:"src/a.ts",additions:2,deletions:1,status:"modified",patch:"+line"},{filename:"image.png",additions:0,deletions:0,status:"modified"}]});}});
 assert.equal(changes.files[0].patch,"+line");assert.equal(changes.files[1].patch,null);
 const pr={...issue,kind:"Pull request"};const patches=await gh.fetchDetail(meta,pr,"changes",1,{fetchImpl:async url=>String(url).includes("/files?")?Response.json([{filename:"src/a",additions:1,deletions:0,status:"added",patch:"x".repeat(20000)}]):Response.json({id:456,number:42,pull_request:{}})});
 assert.equal(patches.files[0].truncated,true);assert.equal(Buffer.byteLength(patches.files[0].patch),16384);
});
test("attached detail never fetches a different cached identity or a replacement repository",async()=>{
 const link={providerId:"123",fullName:"owner/repo",scopeId:"scope",revision:"1"},record={kind:"Issue",key:"42",externalId:"456",repositoryId:"123"};
 const core={async call(method){return method==="github.status"?{link}:record;}};
 const args={kind:"issues",key:"42",externalId:"456",repositoryId:"123",view:"body",page:1};let calls=0;
 const options={getToken:()=>"read-token",fetchImpl:async(url,o)=>{calls++;assert.equal(o.headers.Authorization,"Bearer read-token");return Response.json(String(url).endsWith("/owner/repo")?{id:123,full_name:"owner/repo",default_branch:"main",private:true}:{id:456,number:42,body:"Live"});}};
 assert.equal((await gh.readAttachedDetail(core,"project",args,options)).body.text,"Live");
 await assert.rejects(gh.readAttachedDetail(core,"project",{...args,repositoryId:"999"},options),/attachment changed/);
 await assert.rejects(gh.readAttachedDetail(core,"project",{...args,externalId:"999"},options),/identity changed/);
 assert.equal(calls,2);
 await assert.rejects(gh.readAttachedDetail(core,"project",args,{fetchImpl:async()=>Response.json({id:999,full_name:"owner/repo",default_branch:"main",private:false})}),/repository identity changed/);
});
