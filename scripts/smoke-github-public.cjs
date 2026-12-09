const gh=require("../apps/desktop/github-client.cjs");
const assert=require("node:assert/strict");
(async()=>{const name=process.env.GITHUB_REPOSITORY||"danilo-aversa/architect";const repo=await gh.metadata(name);
 assert.ok(repo.providerId);assert.equal(repo.private,false);
 const issues=await gh.fetchPage(repo,"issues",1);const commits=await gh.fetchPage(repo,"commits",1);
 assert.ok(Array.isArray(issues.records)&&Array.isArray(commits.records));
 console.log("GitHub live public API PASS: "+repo.fullName+" · "+issues.records.length+" issues/PRs · "+commits.records.length+" commits");
})().catch(e=>{console.error("GitHub live public API unavailable: "+e.message);process.exitCode=1;});
