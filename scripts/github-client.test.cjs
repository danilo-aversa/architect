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
