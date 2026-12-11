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
// Details are explicitly requested, transient and bounded. No renderer-supplied URL.
function detailRequest(record,view,page){
 if(!["body","comments","changes"].includes(view)||!Number.isInteger(page)||page<1||page>20||view==="body"&&page!==1)throw Error("Invalid GitHub detail request");
 if(record.kind==="Commit"){
  if(view!=="changes"||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(record.key)||record.externalId!==record.key)throw Error("Invalid commit detail request");
 }else{
  if(!["Issue","Pull request"].includes(record.kind)||!/^\d{1,15}$/.test(record.key)||!/^\d{1,16}$/.test(record.externalId)||view==="changes"&&record.kind!=="Pull request")throw Error("Invalid issue detail request");
 }
}
function boundedText(value,max){const text=clip(value,max);return {text,truncated:typeof value==="string"&&Buffer.byteLength(value)>Buffer.byteLength(text)};}
function fileDetail(v){
 if(typeof v.filename!=="string"||!Number.isSafeInteger(v.additions)||v.additions<0||!Number.isSafeInteger(v.deletions)||v.deletions<0)throw Error("Invalid changed file");
 const patch=typeof v.patch==="string"?boundedText(v.patch,16384):null;
 return {path:clip(v.filename,1024),previousPath:clip(v.previous_filename,1024),status:clip(v.status,40),additions:v.additions,deletions:v.deletions,patch:patch?.text??null,truncated:patch?.truncated??false};
}
async function fetchDetail(meta,record,view,page,options={}){
 detailRequest(record,view,page);
 const base="/repos/"+repositoryName(meta.fullName),query="?per_page=10&page="+page;
 const stamp=()=>new Date().toISOString();
 const next=r=>r.hasMore&&page<20;
 if(record.kind==="Commit"){
  const r=await request(base+"/commits/"+record.key+query,options);
  if(r.data?.sha!==record.key||!Array.isArray(r.data.files)||r.data.files.length>10)throw Error("Unexpected commit detail or page");
  return {view,page,hasMore:next(r),pageLimit:r.hasMore&&page===20,checkedAt:stamp(),files:r.data.files.map(fileDetail)};
 }
 const issue=(await request(base+"/issues/"+record.key,options)).data;
 if(!issue||String(issue.number)!==record.key||numericId(issue.id)!==record.externalId||!!issue.pull_request!==(record.kind==="Pull request"))throw Error("GitHub observation identity changed; refresh the cache");
 if(view==="body")return {view,page,hasMore:false,pageLimit:false,checkedAt:stamp(),body:boundedText(issue.body,32768),state:clip(issue.state,40),updatedAt:clip(issue.updated_at,64)};
 const r=await request(base+(view==="comments"?"/issues/"+record.key+"/comments":"/pulls/"+record.key+"/files")+query,options);
 if(!Array.isArray(r.data)||r.data.length>10)throw Error("Unexpected GitHub detail page");
 const info={view,page,hasMore:next(r),pageLimit:r.hasMore&&page===20,checkedAt:stamp()};
 if(view==="changes")return {...info,files:r.data.map(fileDetail)};
 return {...info,comments:r.data.map(v=>({id:numericId(v.id),author:clip(v.user?.login,128),createdAt:clip(v.created_at,64),updatedAt:clip(v.updated_at,64),body:boundedText(v.body,8192)}))};
}
async function readAttachedDetail(core,projectId,input,{getToken=()=>"",fetchImpl=globalThis.fetch}={}){
 if(!input||typeof input!=="object"||!["issues","commits"].includes(input.kind)||typeof input.repositoryId!=="string"||typeof input.externalId!=="string"||typeof input.key!=="string"||input.key.length>64)throw Error("Invalid GitHub observation request");
 const {link}=await core.call("github.status",{projectId});
 if(!link||link.providerId!==input.repositoryId)throw Error("GitHub attachment changed");
 const record=await core.call("github.record.get",{projectId,kind:input.kind,key:input.key,repositoryId:input.repositoryId,externalId:input.externalId,includeEvidence:input.view==="evidence"});
 if(record.repositoryId!==link.providerId||record.externalId!==input.externalId||record.key!==input.key)throw Error("GitHub observation identity changed");
 const evidence=input.view==="evidence";
 if(evidence){if(input.page!==1||!["Pull request","Commit"].includes(record.kind))throw Error("Select a pull request or commit");}
 else detailRequest(record,input.view,input.page);
 const token=getToken(link)||"",options={token,fetchImpl};
 const meta=await metadata(link.fullName,options);
 if(meta.providerId!==link.providerId)throw Error("GitHub repository identity changed; refresh the attachment");
 if(evidence){
  if(meta.private!==link.private)throw Error("Repository visibility changed; refresh the attachment");
  const observation=await require("./github-evidence.cjs").collectEvidence(meta,record,{request,clip,...options});
  const saved=await core.call("github.evidence.save",{projectId,kind:input.kind,key:record.key,externalId:record.externalId,repositoryId:meta.providerId,expectedScope:link.scopeId,expectedRevision:link.revision,expectedEvidenceRevision:record.evidenceRevision??null,...observation});
  return {view:"evidence",page:1,hasMore:false,checkedAt:saved.checkedAt,evidence:observation.evidence};
 }
 const result=await fetchDetail(meta,record,input.view,input.page,options);
 const current=(await core.call("github.status",{projectId})).link;
 if(!current||current.providerId!==link.providerId||current.scopeId!==link.scopeId||current.revision!==link.revision)throw Error("GitHub attachment changed during detail read");
 return result;
}
module.exports={repositoryName,metadata,fetchPage,request,fetchDetail,readAttachedDetail};
