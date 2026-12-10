const gh=require("../apps/desktop/github-client.cjs");
const assert=require("node:assert/strict");

async function readPage(repo,record,view,key,page){
 const result=await gh.fetchDetail(repo,record,view,page);
 assert.equal(result.page,page);assert.equal(result.view,view);
 assert.ok(Array.isArray(result[key])&&result[key].length<=10);
 return {items:result[key].length,hasMore:result.hasMore};
}
(async()=>{const name=process.env.GITHUB_REPOSITORY||"danilo-aversa/architect";const repo=await gh.metadata(name);
 assert.ok(repo.providerId);assert.equal(repo.private,false);
 const issues=await gh.fetchPage(repo,"issues",1);const commits=await gh.fetchPage(repo,"commits",1);
 assert.ok(Array.isArray(issues.records)&&Array.isArray(commits.records));
 const issue=issues.records.find(r=>r.kind==="Issue"),pull=issues.records.find(r=>r.kind==="Pull request");
 const discussion=issues.records.find(r=>r.kind==="Issue"&&r.key==="1")||issue;
 const details=[];
 if(issue){
  const body=await gh.fetchDetail(repo,issue,"body",1);
  assert.equal(body.view,"body");assert.equal(typeof body.body.text,"string");
  details.push("issue body");
  const comments=await readPage(repo,discussion,"comments","comments",1);
  details.push(comments.items+" comments");
 }
 if(pull){
  const first=await readPage(repo,pull,"changes","files",1);
  let count=first.items;
  if(first.hasMore)count+=(await readPage(repo,pull,"changes","files",2)).items;
  details.push(count+" PR files");
 }
 if(commits.records.length){
  const files=await readPage(repo,commits.records[0],"changes","files",1);
  details.push(files.items+" commit files");
 }
 console.log("GitHub live public API PASS: "+repo.fullName+" · "+[issues.records.length+" issues/PRs",commits.records.length+" commits",...details].join(" · "));
})().catch(e=>{console.error("GitHub live public API unavailable: "+e.message);process.exitCode=1;});
