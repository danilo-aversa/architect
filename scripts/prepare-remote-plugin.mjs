import {readFile,mkdir,cp,writeFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const out=resolve(process.argv[2]||'artifacts/architect-remote-setup');
const source=resolve('plugins/architect');
const manifest=JSON.parse(await readFile(join(source,'plugin.json'),'utf8'));
manifest.name='architect-remote';
manifest.extensions['com.openai'].interface={displayName:'Architect Remote',shortDescription:'Project knowledge and software collaboration',longDescription:'Private project memory, targeted software design context, consistent work coordination and engineering guidance.',category:'Productivity',capabilities:['Read','Write'],defaultPrompt:['Identify the current Architect project and summarize its relevant context.','Retrieve the assigned work and applicable standing rules.','Find the declared architecture and related source evidence.']};
delete manifest.extensions['com.openai'].requires_local_executor;
delete manifest.extensions['com.openai'].apps;
await mkdir(out,{recursive:false});
const plugin=join(out,'plugin');await mkdir(plugin);
await cp(join(source,'skills'),join(plugin,'skills'),{recursive:true,errorOnExist:true,force:false});
await writeFile(join(plugin,'plugin.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
for(const name of ['README.md','Bind-ArchitectRemote.ps1'])await cp(join('plugins/remote-setup',name),join(out,name),{errorOnExist:true,force:false});
const skills=await readdir(join(plugin,'skills'));
const expected=['architect-communication','architect-context','architect-coordination','architect-engineering-delivery','architect-knowledge','architect-naming','architect-software-design','architect-ui-ux'];
if(JSON.stringify(skills.sort())!==JSON.stringify(expected))throw Error('Canonical skill inventory mismatch');
for(const name of skills){const skill=await readFile(join(plugin,'skills',name,'SKILL.md'),'utf8');if(!skill.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').startsWith('---\nname: '+name+'\n'))throw Error('Invalid skill '+name);}
console.log('Cloud setup bundle prepared. No registered app, credentials or endpoint included.');
