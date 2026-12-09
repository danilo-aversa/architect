// Read-only GitHub REST transport. No arbitrary URL, body, method or redirect
// origin is accepted from a renderer. Tokens never enter the core/database.
const ORIGIN="https://api.github.com";
const MAX=4*1024*1024;
function repositoryName(input){
 if(typeof input!=="string")throw Error("Repository must be owner/name");
 const n=input.trim().replace(/^https:\/\/github\.com\//i,"").replace(/\/$/,"");
 if(!/^[A-Za-z0-9][A-Za-z0-9-]{0,99}\/[A-Za-z0-9_.-]{1,100}$/.test(n)||[".",".."].includes(n.split("/")[1]))throw Error("Use a GitHub owner/repository name");
 return n;
}
function clip(value,max){
 const s=typeof value==="string"?value.replace(/\0/g,""):"";if(s.length<=max&&Buffer.byteLength(s)<=max)return s;
 let out="",size=0;for(const c of s){const n=Buffer.byteLength(c);if(size+n>max)break;out+=c;size+=n;}return out;
}
function numericId(value){
 if(!Number.isSafeInteger(value)||value<=0)throw Error("Unsupported GitHub record ID");return String(value);
}
async function request(path,{token="",etag=null,fetchImpl=globalThis.fetch,emptyCommitPage=false}={}){
 let url=new URL(path,ORIGIN);const signal=AbortSignal.timeout(15000);
 if(token&&(typeof token!=="string"||token.length>512||!/^[\x21-\x7e]+$/.test(token)))throw Error("Invalid GitHub token");
 const headers={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2026-03-10","User-Agent":"Architect-Desktop"};
 if(token)headers.Authorization="Bearer "+token;
 if(etag){if(typeof etag!=="string"||etag.length>256||/[\r\n]/.test(etag))throw Error("Invalid cached ETag");headers["If-None-Match"]=etag;}
 for(let redirects=0;redirects<=3;redirects++){
  if(url.origin!==ORIGIN||url.username||url.password||!/^\/(?:repos|repositories)\//.test(url.pathname))throw Error("Unexpected GitHub redirect");
  let response;try{response=await fetchImpl(url,{method:"GET",headers,redirect:"manual",signal});}catch{throw Error("GitHub request failed or timed out");}
  if([301,302,307,308].includes(response.status)){
   const location=response.headers.get("location");await response.body?.cancel();if(!location)throw Error("Invalid GitHub redirect");url=new URL(location,url);continue;
  }
  const tag=response.headers.get("etag");const safeTag=tag&&tag.length<=256&&!/[\r\n]/.test(tag)?tag:null;
  if(response.status===304){await response.body?.cancel();return {notModified:true,etag:safeTag||etag};}
  
  const emptyConflict=emptyCommitPage&&response.status===409;
  if(!response.ok&&!emptyConflict){await response.body?.cancel();const reset=response.headers.get("x-ratelimit-reset"),retry=response.headers.get("retry-after");const rate=(response.status===429||response.status===403&&response.headers.get("x-ratelimit-remaining")==="0");
   throw Error(rate?"GitHub rate limit reached"+(retry&&/^\d{1,8}$/.test(retry)?" (retry after "+retry+" seconds)":reset&&/^\d{1,12}$/.test(reset)?" (reset "+new Date(Number(reset)*1000).toISOString()+")":""):"GitHub returned HTTP "+response.status+"; verify repository and access permissions");}
  let bytes=0;const chunks=[];const reader=response.body?.getReader();
  if(!reader)throw Error("GitHub response body missing");
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX)throw Error("GitHub response exceeds 4 MiB");chunks.push(Buffer.from(value));}}
  catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
  let data;try{data=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw Error("Invalid GitHub JSON response");}
  if(emptyConflict){
   if(data?.message!=="Git Repository is empty.")throw Error("GitHub returned HTTP 409; verify repository and access permissions");
   return {data:[],etag:null,hasMore:false};
  }
  const link=response.headers.get("link")||"";return {data,etag:safeTag,hasMore:/;\s*rel="next"/.test(link)};
 }
 throw Error("Too many GitHub redirects");
}
async function metadata(name,options={}){
 const n=repositoryName(name);const result=await request("/repos/"+n,options);const v=result.data;
 if(!v||typeof v.private!=="boolean"||typeof v.default_branch!=="string")throw Error("Invalid repository metadata");
 return {providerId:numericId(v.id),fullName:repositoryName(v.full_name),defaultBranch:clip(v.default_branch,256),private:v.private};
}
async function fetchPage(meta,kind,page,options={}){
 if(!["issues","commits"].includes(kind)||!Number.isInteger(page)||page<1||page>20)throw Error("Invalid GitHub page");
 const base="/repos/"+repositoryName(meta.fullName);
 const query=new URLSearchParams({per_page:"30",page:String(page)});
 if(kind==="issues"){query.set("state","all");query.set("sort","updated");query.set("direction","desc");}else query.set("sha",meta.defaultBranch);
 const r=await request(base+"/"+kind+"?"+query,{...options,emptyCommitPage:kind==="commits"&&page===1});
 if(r.notModified)return r;
 if(!Array.isArray(r.data)||r.data.length>30)throw Error("Unexpected GitHub page");
 const records=r.data.map(v=>{
  if(kind==="issues"){
   if(!Number.isSafeInteger(v.number)||v.number<=0||!["open","closed"].includes(v.state))throw Error("Invalid issue record");
   return {key:String(v.number),externalId:numericId(v.id),kind:v.pull_request?"Pull request":"Issue",title:clip(v.title,512),state:v.state,updatedAt:clip(v.updated_at,64),excerpt:clip(v.body,1024),author:clip(v.user?.login,128)};
  }
  if(typeof v.sha!=="string"||!/^([a-f0-9]{40}|[a-f0-9]{64})$/.test(v.sha))throw Error("Invalid commit identifier");
  const message=clip(v.commit?.message,1024);
  return {key:v.sha,externalId:v.sha,kind:"Commit",title:clip(message.split(/\r?\n/)[0],512),state:"",updatedAt:clip(v.commit?.committer?.date||v.commit?.author?.date,64),excerpt:message,author:clip(v.author?.login||v.commit?.author?.name,128)};
 });
 return {records,etag:r.etag,hasMore:r.hasMore,notModified:false};
}
module.exports={repositoryName,metadata,fetchPage,request};
